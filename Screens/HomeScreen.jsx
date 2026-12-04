import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { zipSync } from 'fflate';
import { APP_VERSION } from '../version';
import {
  GlassContainer,
  GlassView,
  isLiquidGlassAvailable,
} from 'expo-glass-effect';

const HAS_GLASS = isLiquidGlassAvailable();
// Liquid Glass on iOS 26+, frosted translucent fallback everywhere else.
function Glass({ style, radius = 28, tint, interactive, children, ...rest }) {
  return (
    <GlassView
      glassEffectStyle="regular"
      colorScheme="dark"
      tintColor={tint}
      isInteractive={interactive}
      style={[
        { borderRadius: radius, overflow: 'hidden' },
        !HAS_GLASS && {
          backgroundColor: tint ?? 'rgba(255,255,255,0.10)',
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: 'rgba(255,255,255,0.25)',
        },
        style,
      ]}
      {...rest}
    >
      {children}
    </GlassView>
  );
}

function GlassButton({ onPress, disabled, tint, radius = 22, children }) {
  return (
    <Pressable onPress={onPress} disabled={disabled}>
      {({ pressed }) => (
        <Glass
          interactive
          tint={tint}
          radius={radius}
          style={{
            paddingVertical: 16,
            alignItems: 'center',
            opacity: !HAS_GLASS && pressed ? 0.7 : 1,
          }}
        >
          {children}
        </Glass>
      )}
    </Pressable>
  );
}

// Flatten the picker's EXIF (iOS nests it as {"{GPS}": {...}, "{TIFF}": {...}})
// and pull out the fields people care about.
function summarizeExif(exif) {
  if (!exif) return { count: 0, rows: [] };
  const flat = {};
  const walk = (obj) => {
    for (const [key, value] of Object.entries(obj)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) walk(value);
      else flat[key] = value;
    }
  };
  walk(exif);

  const has = (re) => Object.keys(flat).some((k) => re.test(k));
  const camera = [flat.Make, flat.Model].filter(Boolean).join(' ');
  const date = flat.DateTimeOriginal ?? flat.DateTime;

  const rows = [];
  if (has(/GPS|Latitude|Longitude/i)) rows.push(['location-outline', 'Location', 'GPS coordinates']);
  if (camera) rows.push(['camera-outline', 'Camera', String(camera)]);
  if (date) rows.push(['calendar-outline', 'Date taken', String(date)]);
  if (flat.Software) rows.push(['code-slash-outline', 'Software', String(flat.Software)]);

  return { count: Object.keys(flat).length, rows };
}

const FADE_MS = 900;

function Backdrop({ image }) {
  // Keep the last photo mounted while it fades out, so it doesn't vanish instantly.
  const [shown, setShown] = useState(image);
  const opacity = useRef(new Animated.Value(image ? 1 : 0)).current;

  useEffect(() => {
    opacity.stopAnimation();
    if (image) {
      setShown(image);
      Animated.timing(opacity, {
        toValue: 1,
        duration: FADE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    } else {
      Animated.timing(opacity, {
        toValue: 0,
        duration: FADE_MS,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) setShown(null);
      });
    }
  }, [image, opacity]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient
        colors={['#0d1b45', '#0a1536', '#060d24']}
        locations={[0, 0.5, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={[styles.blob, { top: -120, right: -100, backgroundColor: '#1e3a8a' }]} />
      {/* Default: blue gradient. Picked photo: its own blur, faded in/out over the blue. */}
      {shown && (
        <Animated.View style={[StyleSheet.absoluteFill, { opacity }]}>
          <Image
            source={{ uri: shown }}
            blurRadius={40}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
          />
          {/* Slight darkening so white text stays readable on bright photos */}
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.25)' }]} />
        </Animated.View>
      )}
    </View>
  );
}

const MAX_PHOTOS = 20;

export default function HomeScreen() {
  // Each picked photo: { uri, found (see summarizeExif), cleaned (uri or null) }.
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(0);
  const [loading, setLoading] = useState(false);
  // While cleaning a batch: { done, total }.
  const [progress, setProgress] = useState(null);

  const current = items[selected] ?? null;
  const original = current?.uri ?? null;
  const cleaned = current?.cleaned ?? null;
  const found = current?.found ?? null;
  const isBatch = items.length > 1;
  const allCleaned = items.length > 0 && items.every((i) => i.cleaned);
  const remaining = items.filter((i) => !i.cleaned).length;

  // The system photo picker runs out-of-process, so no photo-library permission
  // prompt is needed (Apple prefers apps not to ask for access they don't need).
  // append = true adds to the current set instead of replacing it.
  const pickImage = async (append = false) => {
    const keep = append ? items : [];
    const room = MAX_PHOTOS - keep.length;
    if (room <= 0) {
      Alert.alert('Limit reached', `You can clean up to ${MAX_PHOTOS} photos at a time.`);
      return;
    }

    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        allowsMultipleSelection: true,
        selectionLimit: room,
        orderedSelection: true,
        quality: 1,
        exif: true,
      });

      if (!result.canceled && result.assets?.length) {
        const existing = new Set(keep.map((i) => i.uri));
        const picked = result.assets
          .filter((a) => !existing.has(a.uri))
          .slice(0, room)
          .map((a) => ({ uri: a.uri, found: summarizeExif(a.exif), cleaned: null }));

        if (picked.length === 0) return;
        setItems([...keep, ...picked]);
        setSelected(keep.length);
      }
    } catch {
      Alert.alert('Error', 'Could not open your photos.');
    }
  };

  const cleanImages = async () => {
    const todo = items.map((item, index) => ({ item, index })).filter(({ item }) => !item.cleaned);
    if (todo.length === 0) return;

    setLoading(true);
    setProgress({ done: 0, total: todo.length });
    let failed = 0;

    for (const [n, { item, index }] of todo.entries()) {
      try {
        // Re-encoding to a new PNG writes only pixel data; the original's
        // embedded metadata is not carried over.
        const result = await ImageManipulator.manipulateAsync(item.uri, [], {
          compress: 1,
          format: ImageManipulator.SaveFormat.PNG,
        });
        setItems((prev) =>
          prev.map((p, i) => (i === index && p.uri === item.uri ? { ...p, cleaned: result.uri } : p))
        );
      } catch {
        failed += 1;
      }
      setProgress({ done: n + 1, total: todo.length });
    }

    setLoading(false);
    setProgress(null);

    if (failed > 0) {
      Alert.alert(
        'Error',
        failed === todo.length
          ? `Could not process ${failed === 1 ? 'this image' : 'these images'}.`
          : `${failed} of ${todo.length} images could not be processed.`
      );
    }
  };

  const shareImage = async () => {
    if (!cleaned) return;

    try {
      const available = await Sharing.isAvailableAsync();
      if (available) {
        await Sharing.shareAsync(cleaned);
      } else {
        Alert.alert('Sharing unavailable');
      }
    } catch {
      Alert.alert('Error', 'Could not share the image.');
    }
  };

  // The share sheet only takes one file, so a batch is packed into a single
  // .zip and shared once (Save to Files, AirDrop, Mail, etc.).
  const [saving, setSaving] = useState(false);
  const saveAll = async () => {
    const uris = items.map((i) => i.cleaned).filter(Boolean);
    if (uris.length === 0) return;

    try {
      setSaving(true);

      const available = await Sharing.isAvailableAsync();
      if (!available) {
        Alert.alert('Sharing unavailable');
        return;
      }

      const entries = {};
      for (const [n, uri] of uris.entries()) {
        const name = `EraseMeta-${String(n + 1).padStart(2, '0')}.png`;
        entries[name] = await new File(uri).bytes();
      }

      // level 0 = store only: PNGs are already compressed, so this is fast.
      const zipped = zipSync(entries, { level: 0 });

      const zipFile = new File(Paths.cache, `EraseMeta-${Date.now()}.zip`);
      await zipFile.write(zipped);

      await Sharing.shareAsync(zipFile.uri, {
        mimeType: 'application/zip',
        UTI: 'public.zip-archive',
        dialogTitle: 'Save cleaned images',
      });
    } catch {
      Alert.alert('Error', 'Could not create the zip file.');
    } finally {
      setSaving(false);
    }
  };

  // Remove the photo being viewed; the backdrop fades out when none are left.
  const removeCurrent = () => {
    setItems((prev) => prev.filter((_, i) => i !== selected));
    setSelected((s) => Math.max(0, Math.min(s, items.length - 2)));
  };

  const reset = () => {
    setItems([]);
    setSelected(0);
  };

  const hero = (
    <View className="px-6">
      <Glass radius={26} tint="rgba(59,130,246,0.2)" style={{ padding: 18 }}>
        <Text className="text-white text-2xl font-extrabold">
          Clean your images.
        </Text>

        <Text className="text-white/75 mt-2 text-sm leading-5">
          Remove common embedded image metadata by re-exporting your
          photos. Keep your images clean and private.
        </Text>

        <GlassContainer spacing={10} style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
          {[
            ['camera-outline', 'EXIF'],
            ['document-text-outline', 'Metadata'],
            ['refresh-outline', 'Re-export'],
          ].map(([icon, label]) => (
            <Glass
              key={label}
              radius={14}
              style={{ paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 6 }}
            >
              <Ionicons name={icon} size={13} color="#fff" />
              <Text className="text-white text-xs font-semibold">{label}</Text>
            </Glass>
          ))}
        </GlassContainer>
      </Glass>
    </View>
  );

  return (
    <View className="flex-1">
      <StatusBar style="light" />
      <Backdrop image={original} />

      <SafeAreaView className="flex-1" edges={['top']}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 60 }}
        >
          {/* Header */}
          <View className="px-6 pt-4 pb-6 flex-row items-center justify-between">
            <View className="flex-row items-center gap-3">
              <View>
                <Text className="text-xl font-extrabold text-white">
                  Erase Meta
                </Text>
                <Text className="text-xs text-white/60">
                  Image metadata cleaner
                </Text>
              </View>
            </View>
          </View>

          {/* Hero at the top only until an image is picked */}
          {!original && <View className="mb-6">{hero}</View>}

          {/* Upload section */}
          <View className="px-6">
            <View className="flex-row justify-between items-center mb-3">
              <Text className="text-lg font-bold text-white">
                {isBatch ? `Your images (${items.length})` : 'Your image'}
              </Text>

              {original && (
                <View className="flex-row gap-2">
                  {isBatch && (
                    <Pressable onPress={reset} disabled={loading}>
                      <Glass radius={999} interactive style={{ paddingHorizontal: 14, paddingVertical: 6 }}>
                        <Text className="text-white font-semibold text-xs">Clear all</Text>
                      </Glass>
                    </Pressable>
                  )}
                  <Pressable onPress={isBatch ? removeCurrent : reset} disabled={loading}>
                    <Glass radius={999} interactive style={{ paddingHorizontal: 14, paddingVertical: 6 }}>
                      <Text className="text-white font-semibold text-xs">Remove</Text>
                    </Glass>
                  </Pressable>
                </View>
              )}
            </View>

            <Pressable onPress={() => pickImage()} disabled={loading}>
              <Glass radius={32} interactive={!original}>
                {original ? (
                  <Image
                    source={{ uri: original }}
                    className="w-full h-[420px]"
                    resizeMode="contain"
                  />
                ) : (
                  <View className="h-64 items-center justify-center p-6">
                    <Glass
                      radius={22}
                      style={{ height: 64, width: 64, alignItems: 'center', justifyContent: 'center', marginBottom: 16 }}
                    >
                      <Ionicons name="images-outline" size={30} color="#fff" />
                    </Glass>

                    <Text className="text-white text-lg font-bold">
                      Select images
                    </Text>

                    <Text className="text-white/60 text-sm mt-2 text-center">
                      Tap anywhere to choose one or more photos from your gallery
                    </Text>
                  </View>
                )}
              </Glass>
            </Pressable>

            {/* Thumbnails: switch between picked photos, or add more */}
            {original && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginTop: 12 }}
                contentContainerStyle={{ gap: 10, paddingVertical: 2 }}
              >
                {items.map((item, index) => (
                  <Pressable key={item.uri} onPress={() => setSelected(index)}>
                    <View
                      style={{
                        width: 64,
                        height: 64,
                        borderRadius: 16,
                        overflow: 'hidden',
                        borderWidth: 2,
                        borderColor: index === selected ? '#fff' : 'transparent',
                      }}
                    >
                      <Image source={{ uri: item.uri }} style={{ width: '100%', height: '100%' }} />
                      {item.cleaned && (
                        <View style={{ position: 'absolute', right: 3, bottom: 3 }}>
                          <Ionicons name="checkmark-circle" size={18} color="#6ee7b7" />
                        </View>
                      )}
                    </View>
                  </Pressable>
                ))}

                {items.length < MAX_PHOTOS && (
                  <Pressable onPress={() => pickImage(true)} disabled={loading}>
                    <Glass
                      radius={16}
                      interactive
                      style={{ width: 64, height: 64, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Ionicons name="add" size={26} color="#fff" />
                    </Glass>
                  </Pressable>
                )}
              </ScrollView>
            )}

            {/* Metadata found in the picked photo */}
            {original && found && (
              <Glass radius={24} style={{ padding: 16, marginTop: 16 }}>
                <View className="flex-row items-center justify-between">
                  <Text className="text-white font-bold">
                    {cleaned ? 'Metadata removed' : 'Metadata found'}
                    {isBatch && (
                      <Text className="text-white/60 font-normal text-xs">
                        {`  ·  Photo ${selected + 1} of ${items.length}`}
                      </Text>
                    )}
                  </Text>
                  <Text className="text-white/60 text-xs">
                    {found.count} {found.count === 1 ? 'field' : 'fields'}
                  </Text>
                </View>

                {found.rows.length === 0 ? (
                  <Text className="text-white/60 text-xs mt-2">
                    {found.count === 0
                      ? 'No embedded metadata was detected in this photo.'
                      : 'No location, camera or date details detected.'}
                  </Text>
                ) : (
                  found.rows.map(([icon, label, value]) => (
                    <View key={label} className="flex-row items-center mt-3">
                      <Ionicons
                        name={cleaned ? 'checkmark-circle' : icon}
                        size={18}
                        color={cleaned ? '#6ee7b7' : '#fff'}
                      />
                      <Text className="text-white/80 text-xs ml-2 w-20">{label}</Text>
                      <Text
                        className={`text-xs flex-1 ${cleaned ? 'text-white/40 line-through' : 'text-white'}`}
                        numberOfLines={1}
                      >
                        {value}
                      </Text>
                    </View>
                  ))
                )}
              </Glass>
            )}

            {/* Clean button */}
            {original && !allCleaned && (
              <View className="mt-5">
                <GlassButton
                  onPress={cleanImages}
                  disabled={loading}
                  tint="rgba(37,99,235,0.75)"
                >
                  {loading ? (
                    <View className="flex-row items-center gap-2">
                      <ActivityIndicator color="white" />
                      {progress && progress.total > 1 && (
                        <Text className="text-white font-semibold">
                          Cleaning {Math.min(progress.done + 1, progress.total)} of {progress.total}
                        </Text>
                      )}
                    </View>
                  ) : (
                    <View className="flex-row items-center gap-2">
                      <Ionicons name="sparkles" size={18} color="#fff" />
                      <Text className="text-white font-bold text-base">
                        {remaining > 1 ? `Clean ${remaining} Images` : 'Clean Image'}
                      </Text>
                    </View>
                  )}
                </GlassButton>
              </View>
            )}

            {/* Result */}
            {cleaned && (
              <View className="mt-6">
                <View className="flex-row items-center justify-between mb-3">
                  <Text className="text-lg font-bold text-white">
                    Cleaned image
                  </Text>

                  <Glass radius={999} tint="rgba(16,185,129,0.35)" style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
                    <Text className="text-emerald-200 text-xs font-bold">
                      Processed
                    </Text>
                  </Glass>
                </View>

                <Glass radius={32}>
                  <Image
                    source={{ uri: cleaned }}
                    className="w-full h-[420px]"
                    resizeMode="contain"
                  />

                  <View className="p-4">
                    <Text className="text-white font-bold">
                      Image re-exported
                    </Text>
                    <Text className="text-white/60 text-xs mt-1">
                      Common embedded metadata was excluded during export.
                    </Text>
                  </View>
                </Glass>

                <View className="mt-4 gap-3">
                  <GlassButton onPress={shareImage} tint="rgba(37,99,235,0.75)">
                    <View className="flex-row items-center gap-2">
                      <Ionicons name="share-outline" size={18} color="#fff" />
                      <Text className="text-white font-bold">
                        {isBatch ? 'Share This Image' : 'Share Cleaned Image'}
                      </Text>
                    </View>
                  </GlassButton>

                  {isBatch && allCleaned && (
                    <GlassButton onPress={saveAll} disabled={saving} tint="rgba(37,99,235,0.5)">
                      {saving ? (
                        <ActivityIndicator color="white" />
                      ) : (
                        <View className="flex-row items-center gap-2">
                          <Ionicons name="archive-outline" size={18} color="#fff" />
                          <Text className="text-white font-bold">
                            Save All {items.length} as Zip
                          </Text>
                        </View>
                      )}
                    </GlassButton>
                  )}

                  <GlassButton onPress={() => pickImage()} disabled={loading}>
                    <View className="flex-row items-center gap-2">
                      <Ionicons name="images-outline" size={18} color="#fff" />
                      <Text className="text-white font-bold">
                        Choose Other Images
                      </Text>
                    </View>
                  </GlassButton>
                </View>
              </View>
            )}
          </View>

          {/* Hero moves down here once an image is picked */}
          {original && <View className="mt-8">{hero}</View>}

          {/* Features */}
          <View className="px-6 mt-8">
            <Text className="text-lg font-bold text-white mb-4">
              What this app does
            </Text>

            {[
              ['lock-closed-outline', 'Privacy focused', 'Process images locally on your device.'],
              ['location-outline', 'EXIF metadata', 'Exclude common camera and location metadata.'],
              ['image-outline', 'Image re-export', 'Create a fresh PNG image file.'],
            ].map(([icon, title, description]) => (
              <Glass
                key={title}
                radius={24}
                style={{ padding: 16, marginBottom: 12, flexDirection: 'row', alignItems: 'center' }}
              >
                <Glass
                  radius={16}
                  style={{ height: 48, width: 48, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Ionicons name={icon} size={22} color="#fff" />
                </Glass>

                <View className="ml-4 flex-1">
                  <Text className="text-white font-bold">{title}</Text>
                  <Text className="text-white/60 text-xs mt-1">
                    {description}
                  </Text>
                </View>
              </Glass>
            ))}
          </View>

          {/* Disclaimer */}
          <View className="px-6 mt-4">
            <Glass radius={24} tint="rgba(245,158,11,0.25)" style={{ padding: 16 }}>
              <View className="flex-row items-center gap-2">
                <Ionicons name="information-circle-outline" size={18} color="#fde68a" />
                <Text className="text-amber-200 font-bold text-sm">
                  Important information
                </Text>
              </View>
              <Text className="text-amber-100/80 text-xs leading-5 mt-2">
                Re-exporting can remove common metadata, but does not guarantee
                removal of C2PA Content Credentials, invisible watermarks, or
                platform AI detection signals.
              </Text>
            </Glass>
          </View>

          <Text className="text-center text-white/40 text-xs mt-8">
            Erase Meta • Your images stay on your device
          </Text>
          <Text className="text-center text-white/30 text-xs mt-1">
            Version {APP_VERSION}
          </Text>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  blob: {
    position: 'absolute',
    width: 380,
    height: 380,
    borderRadius: 190,
    opacity: 0.35,
  },
});
