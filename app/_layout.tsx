import { DesktopLayout } from '@/components/layout/DesktopLayout';
import { AlertProvider } from '@/components/AppAlert';
import { WebInputReset } from '@/components/WebInputReset';
import { LibraryProvider } from '@/contexts/LibraryContext';
import { SettingsProvider } from '@/contexts/SettingsContext';
import { UpdateProvider } from '@/contexts/UpdateContext';
import { DarkTheme, ThemeProvider } from 'expo-router/react-navigation';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import 'react-native-gesture-handler';
import 'react-native-reanimated';

SplashScreen.preventAutoHideAsync();

export const unstable_settings = {
  anchor: '(tabs)',
};

export default function RootLayout() {
  const [loaded, error] = useFonts({
    'GeistMono-Regular': require('../assets/fonts/GeistMono-Regular.ttf'),
    'GeistMono-Medium': require('../assets/fonts/GeistMono-Medium.ttf'),
    'GeistMono-SemiBold': require('../assets/fonts/GeistMono-SemiBold.ttf'),
    'GeistMono-Bold': require('../assets/fonts/GeistMono-Bold.ttf'),
  });

  useEffect(() => {
    if (loaded || error) {
      SplashScreen.hideAsync();
    }
  }, [loaded, error]);

  if (!loaded && !error) {
    return null;
  }

  return (
    <SettingsProvider>
      <LibraryProvider>
      <UpdateProvider>
      <AlertProvider>
        <ThemeProvider value={DarkTheme}>
          <WebInputReset />
          <DesktopLayout>
          <Stack>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="details" options={{ headerShown: false }} />
            <Stack.Screen name="player" options={{ headerShown: false }} />
            <Stack.Screen name="iptv-player" options={{ headerShown: false }} />
            <Stack.Screen name="person" options={{ headerShown: false }} />
            <Stack.Screen name="manga-details" options={{ headerShown: false }} />
            <Stack.Screen name="manga-reader" options={{ headerShown: false }} />
            <Stack.Screen name="more" options={{ headerShown: false }} />
            <Stack.Screen name="my-list" options={{ headerShown: false }} />
            <Stack.Screen name="watch-history" options={{ headerShown: false }} />
            <Stack.Screen name="settings" options={{ headerShown: false }} />
            <Stack.Screen name="downloads" options={{ headerShown: false }} />
            <Stack.Screen name="download-player" options={{ headerShown: false }} />
          </Stack>
          </DesktopLayout>
          <StatusBar style="light" />
        </ThemeProvider>
      </AlertProvider>
      </UpdateProvider>
      </LibraryProvider>
    </SettingsProvider>
  );
}
