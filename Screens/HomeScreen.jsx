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

export default function HomeScreen() {
  const [original, setOriginal] = useState(null);
  const [cleaned, setCleaned] = useState(null);
  const [loading, setLoading] = useState(false);
  // Image shown blurred in the background; cleared on Remove (fades back to blue).
  const [backdrop, setBackdrop] = useState(null);
  // Summary of metadata found in the picked photo (see summarizeExif).
  const [found, setFound] = useState(null);

  // The system photo picker runs out-of-process, so no photo-library permission
  // prompt is needed (Apple prefers apps not to ask for access they don't need).
  const pickImage = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 1,
        exif: true,
      });

      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        setOriginal(asset.uri);
        setBackdrop(asset.uri);
        setFound(summarizeExif(asset.exif));
        setCleaned(null);
      }
    } catch {
      Alert.alert('Error', 'Could not open your photos.');
    }
  };

  const cleanImage = async () => {
    if (!original) return;

    try {
      setLoading(true);

      // Re-encoding to a new PNG writes only pixel data; the original's
      // embedded metadata is not carried over.
      const result = await ImageManipulator.manipulateAsync(original, [], {
        compress: 1,
        format: ImageManipulator.SaveFormat.PNG,
      });

      setCleaned(result.uri);
    } catch (error) {
      Alert.alert('Error', 'Could not process this image.');
    } finally {
      setLoading(false);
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

  const reset = () => {
    setOriginal(null);
    setCleaned(null);
    setBackdrop(null);
    setFound(null);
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
      <Backdrop image={backdrop} />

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
              <Text className="text-lg font-bold text-white">Your image</Text>

              {original && (
                <Pressable onPress={reset}>
                  <Glass radius={999} interactive style={{ paddingHorizontal: 14, paddingVertical: 6 }}>
                    <Text className="text-white font-semibold text-xs">Remove</Text>
                  </Glass>
                </Pressable>
              )}
            </View>

            <Pressable onPress={pickImage}>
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
                      Select an image
                    </Text>

                    <Text className="text-white/60 text-sm mt-2 text-center">
                      Tap anywhere to choose a photo from your gallery
                    </Text>
                  </View>
                )}
              </Glass>
            </Pressable>

            {/* Metadata found in the picked photo */}
            {original && found && (
              <Glass radius={24} style={{ padding: 16, marginTop: 16 }}>
                <View className="flex-row items-center justify-between">
                  <Text className="text-white font-bold">
                    {cleaned ? 'Metadata removed' : 'Metadata found'}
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
            {original && !cleaned && (
              <View className="mt-5">
                <GlassButton
                  onPress={cleanImage}
                  disabled={loading}
                  tint="rgba(37,99,235,0.75)"
                >
                  {loading ? (
                    <ActivityIndicator color="white" />
                  ) : (
                    <View className="flex-row items-center gap-2">
                      <Ionicons name="sparkles" size={18} color="#fff" />
                      <Text className="text-white font-bold text-base">
                        Clean Image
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
                        Share Cleaned Image
                      </Text>
                    </View>
                  </GlassButton>

                  <GlassButton onPress={pickImage}>
                    <View className="flex-row items-center gap-2">
                      <Ionicons name="image-outline" size={18} color="#fff" />
                      <Text className="text-white font-bold">
                        Choose Another Image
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
