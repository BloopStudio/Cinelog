import "@/global.css";

import * as SplashScreen from "expo-splash-screen";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useCallback, useEffect, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { BloopStudioSplash } from "@/components/BloopStudioSplash";
import { OverlayBackButton } from "@/components/OverlayBackButton";
import { ToastProvider } from "@/context/ToastContext";
import { WatchlistProvider } from "@/context/WatchlistContext";

// Garde le splash natif statique (image fixe, voir app.config.js) affiché
// jusqu'à ce que notre propre écran de chargement animé (contour puis
// remplissage du texte) soit prêt à prendre le relais ci-dessous — sinon
// Expo Router le masquerait de lui-même dès que ce layout a fini de monter,
// avant même le premier rendu de BloopStudioSplash.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [showSplash, setShowSplash] = useState(true);

  const onRootViewReady = useCallback(() => {
    SplashScreen.hideAsync();
  }, []);

  useEffect(() => {
    // The Android nav bar is configured transparent (Expo's default), so
    // any screen area we don't explicitly paint dark shows this native
    // window background straight through — white by default. Setting it
    // once here means a layout gap is always dark, never a white flash.
    SystemUI.setBackgroundColorAsync("#0B0F14");
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }} onLayout={onRootViewReady}>
      <SafeAreaProvider>
        <WatchlistProvider>
          <ToastProvider>
            <StatusBar style="light" />
            <Stack screenOptions={{ headerShown: false }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen
                name="details/[mediaType]/[id]"
                options={{
                  headerShown: true,
                  headerTitle: "",
                  headerTransparent: true,
                  // La flèche native (sombre, sans fond) se perd sur les affiches :
                  // on la remplace par un bouton lisible sur n'importe quelle image.
                  headerBackVisible: false,
                  headerLeft: ({ canGoBack }) =>
                    canGoBack ? <OverlayBackButton /> : null,
                }}
              />
              <Stack.Screen
                name="actor/[id]"
                options={{
                  headerShown: true,
                  headerTitle: "",
                  headerStyle: { backgroundColor: "#0B0F14" },
                  headerTintColor: "#F5F7FA",
                }}
              />
              <Stack.Screen
                name="import"
                options={{
                  headerShown: true,
                  headerTitle: "",
                  headerStyle: { backgroundColor: "#0B0F14" },
                  headerTintColor: "#F5F7FA",
                }}
              />
              <Stack.Screen
                name="share"
                options={{
                  headerShown: true,
                  headerTitle: "",
                  headerStyle: { backgroundColor: "#0B0F14" },
                  headerTintColor: "#F5F7FA",
                }}
              />
            </Stack>
            {showSplash ? (
              <BloopStudioSplash onFinish={() => setShowSplash(false)} />
            ) : null}
          </ToastProvider>
        </WatchlistProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
