import './global.css';
import { useEffect } from 'react';
import { Alert, LogBox } from 'react-native';
import * as Updates from 'expo-updates';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import HomeScreen from './Screens/HomeScreen';

// NativeWind (react-native-css-interop) touches ImageBackground when it sets up className support,
// which trips React Native's deprecation warning. The app itself doesn't use ImageBackground.
LogBox.ignoreLogs(['ImageBackground is deprecated']);

// OTA updates: on launch, download any new JS update published with `eas update`
// and offer to restart into it. Otherwise it's applied on the next cold start.
function useOtaUpdates() {
  useEffect(() => {
    if (__DEV__ || !Updates.isEnabled) return;

    (async () => {
      try {
        const check = await Updates.checkForUpdateAsync();
        if (!check.isAvailable) return;

        await Updates.fetchUpdateAsync();
        Alert.alert(
          'Update available',
          'A new version of Erase Meta is ready.',
          [
            { text: 'Later', style: 'cancel' },
            { text: 'Restart', onPress: () => Updates.reloadAsync() },
          ]
        );
      } catch {
        // Offline or update server unreachable: keep running the current version.
      }
    })();
  }, []);
}

// Single-page app: just the Home screen for now.
export default function App() {
  useOtaUpdates();

  return (
    <SafeAreaProvider>
      {/* HomeScreen sets a light status bar for its dark background */}
      <HomeScreen />
    </SafeAreaProvider>
  );
}
