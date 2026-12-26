import Constants from "expo-constants";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import React from "react";
import { Platform, ScrollView, StatusBar, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsDivider,
  SettingsHeader,
  settingsLayout,
  SettingsRow,
} from "../../components/SettingsGroupedUI";
import { useResponsive } from "../../hooks/useResponsive";
import { btnBg, statusBarStyle, themedStyles } from "../../utils/theme";

const LOGO = require("../../assets/images/luvstoer logo.png");

export default function AppVersionScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();

  const appVersion =
    Constants.expoConfig?.version || Constants.nativeAppVersion || "1.0.0";

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader title="App version" onBack={() => router.back()} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomInset + 28 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          <SettingsCard style={styles.heroCard}>
            <Image
              source={LOGO}
              style={[styles.logo, { tintColor: btnBg() }]}
              contentFit="contain"
            />
            <Text style={styles.caption}>Luvstor</Text>
          </SettingsCard>

          <SettingsCard style={styles.infoCard}>
            <SettingsRow label="Version" value={appVersion} />
            <SettingsDivider />
            <SettingsRow
              label="Platform"
              value={Platform.OS === "ios" ? "iOS" : "Android"}
            />
          </SettingsCard>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    scroll: {
      paddingTop: 8,
    },
    heroCard: {
      marginTop: 16,
      paddingVertical: 32,
      paddingHorizontal: 24,
      alignItems: "center",
      justifyContent: "center",
    },
    logo: {
      width: 180,
      height: 60,
      marginBottom: 10,
    },
    caption: {
      fontSize: 15,
      fontWeight: "500",
      color: SETTINGS_UI.secondary,
    },
    infoCard: {
      marginTop: 16,
    },
  }),
);
