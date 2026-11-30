<p align="center">
  <img src="assets/icon.png" alt="Erase Meta logo" width="128" height="128" style="border-radius: 28px;" />
</p>

<h1 align="center">Erase Meta</h1>

<p align="center">
  Remove hidden metadata from your photos — location, camera details and more — right on your iPhone.
</p>

<p align="center">
  <img alt="Platform" src="https://img.shields.io/badge/platform-iOS%20(iPhone)-0a1a8f" />
  <img alt="Expo SDK" src="https://img.shields.io/badge/Expo%20SDK-58-1d4ed8" />
  <img alt="React Native" src="https://img.shields.io/badge/React%20Native-0.88-3b82f6" />
  <img alt="Version" src="https://img.shields.io/badge/version-1.0.0-60a5fa" />
</p>

---

## What it does

Every photo you take carries hidden data: where it was taken, which phone took it, when, and what software edited it. Erase Meta shows you what's inside a photo and gives you a clean copy without it.

1. **Pick a photo** from your library.
2. **See what's embedded**: location (GPS), camera make and model, date taken, software.
3. **Clean it**: the photo is re-exported as a fresh PNG that contains only the image pixels.
4. **Share or save** the cleaned copy.

Everything runs on the device. No photos are uploaded, and the app collects no data.

> **Note:** Re-exporting removes embedded metadata such as EXIF and GPS. It does not remove invisible watermarks or other signals stored in the pixels themselves.

## Features

- Metadata summary before cleaning, with removed fields crossed out afterwards
- On-device processing; no account, no network uploads
- iOS 26 Liquid Glass interface, with a frosted fallback on older iOS versions
- Blurred photo backdrop that fades back to the default gradient
- Over-the-air updates through EAS Update

## Tech stack

| Area | Library |
|---|---|
| Framework | [Expo](https://expo.dev) SDK 58, React Native 0.88, React 19 |
| Styling | [NativeWind](https://www.nativewind.dev) (Tailwind CSS) |
| Glass UI | `expo-glass-effect` |
| Photo picking and EXIF | `expo-image-picker` |
| Re-export | `expo-image-manipulator` |
| Sharing | `expo-sharing` |
| Icons | `@expo/vector-icons` (Ionicons) |
| Updates | `expo-updates` (EAS Update) |

## Project structure

```
EraseMeta/
├── App.jsx               # Root component, OTA update check
├── index.js              # Entry point
├── Screens/
│   └── HomeScreen.jsx    # The whole UI: picker, metadata card, clean/share
├── assets/               # App icon, Android adaptive icon, splash icon
├── version.js            # Version shown in the footer
├── app.json              # Expo config (name, bundle ID, permissions, updates)
└── eas.json              # EAS build profiles and update channels
```

## Getting started

**Prerequisites:** Node.js 20+, an iPhone with [Expo Go](https://expo.dev/go) or a development build.

```bash
npm install
npx expo start
```

Scan the QR code with the iPhone camera to open the app.

> Liquid Glass only renders on iOS 26 or later. Older versions show the frosted fallback.

## Building and releasing

Builds and updates use [EAS](https://docs.expo.dev/eas/).

```bash
npm install -g eas-cli
eas login
```

**App Store build:**

```bash
eas build -p ios --profile production
eas submit -p ios
```

**OTA update** (JavaScript and asset changes only):

```bash
eas update --channel production -m "Describe the change"
```

Updates reach installs whose `runtimeVersion` matches. When you add or upgrade a native package, bump `version` and `runtimeVersion` in `app.json` (and `APP_VERSION` in `version.js`), then ship a new store build.

## Permissions

| Permission | Why |
|---|---|
| Photo library (add) | Saving a cleaned photo from the share sheet's **Save Image** |
| Photo library (read) | Declared for the photo picker; the system picker itself needs no prompt |

The camera, microphone and location are not used.

## Privacy

Erase Meta does not collect, store or transmit personal data. Photos are processed entirely on the device. The only network request is the check for app updates.
