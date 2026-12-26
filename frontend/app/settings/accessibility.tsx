import { useRouter } from "expo-router";
import React from "react";
import {
  Linking,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import ListRowTouchable from "../../components/ListRowTouchable";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsDivider,
  SettingsFootnote,
  SettingsHeader,
  settingsLayout,
  SettingsRow,
  SettingsSectionHeader,
  SettingsSwitch,
} from "../../components/SettingsGroupedUI";
import {
  CHAT_TEXT_SIZES,
  type ChatTextSize,
  useAccessibility,
  wallpaperColor,
} from "../../contexts/AccessibilityContext";
import { useResponsive } from "../../hooks/useResponsive";
import * as Haptics from "../../utils/haptics";
import { btnBg, btnFg, statusBarStyle, tc, themedStyles } from "../../utils/theme";

const SIZE_ORDER: ChatTextSize[] = ["small", "default", "large", "xlarge"];

function openDeviceAccessibility() {
  if (Platform.OS === "android") {
    Linking.sendIntent("android.settings.ACCESSIBILITY_SETTINGS").catch(() => {
      void Linking.openSettings();
    });
  } else {
    void Linking.openSettings();
  }
}

export default function AccessibilityScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const { prefs, reduceMotion, systemReduceMotion, setPref, reset, remountApp } =
    useAccessibility();
  const size = CHAT_TEXT_SIZES[prefs.chatTextSize];
  const brandBg = tc("#6750A4", "bg");

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader title="Accessibility" onBack={() => router.back()} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomInset + 28 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          {/* ── Chat text ── */}
          <SettingsSectionHeader title="Chat text size" first />
          <SettingsCard>
            <View
              style={[
                styles.preview,
                { backgroundColor: wallpaperColor(prefs) },
              ]}
              accessible
              accessibilityLabel="Preview"
            >
              <View style={[styles.bubble, styles.bubbleOther]}>
                <Text
                  style={[
                    styles.bubbleText,
                    { fontSize: size.fontSize, lineHeight: size.lineHeight },
                    prefs.boldChatText && styles.bold,
                  ]}
                >
                  Hey! How was your day? 😊
                </Text>
              </View>
              <View style={[styles.bubble, styles.bubbleMe]}>
                <Text
                  style={[
                    styles.bubbleText,
                    styles.bubbleTextMe,
                    { fontSize: size.fontSize, lineHeight: size.lineHeight },
                    prefs.boldChatText && styles.bold,
                  ]}
                >
                  Pretty good, just got back from a walk
                </Text>
              </View>
            </View>

            <View style={styles.sizeRow} accessibilityRole="radiogroup">
              {SIZE_ORDER.map((key, i) => {
                const on = prefs.chatTextSize === key;
                return (
                  <TouchableOpacity
                    key={key}
                    activeOpacity={0.75}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setPref("chatTextSize", key);
                    }}
                    style={[styles.sizeChip, on && styles.sizeChipOn]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={CHAT_TEXT_SIZES[key].label}
                  >
                    <Text
                      style={[
                        styles.sizeGlyph,
                        { fontSize: 13 + i * 3 },
                        on && styles.sizeTextOn,
                      ]}
                    >
                      A
                    </Text>
                    <Text style={[styles.sizeLabel, on && styles.sizeTextOn]}>
                      {CHAT_TEXT_SIZES[key].label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </SettingsCard>

          <SettingsCard style={styles.groupSpaced}>
            <SettingsRow
              icon="text"
              iconBg={brandBg}
              label="Bold chat text"
              subtitle="Thicker letters in message bubbles"
              right={
                <SettingsSwitch
                  value={prefs.boldChatText}
                  onValueChange={(v) => setPref("boldChatText", v)}
                  accessibilityLabel="Bold chat text"
                />
              }
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="reader"
              iconBg="#AF52DE"
              label="Bold text everywhere"
              subtitle="Thicker letters on every screen of the app"
              right={
                <SettingsSwitch
                  value={prefs.boldAll}
                  onValueChange={(v) => {
                    setPref("boldAll", v);
                    remountApp("/settings/accessibility");
                  }}
                  accessibilityLabel="Bold text everywhere"
                />
              }
            />
          </SettingsCard>
          <SettingsFootnote>
            Makes text thicker in message bubbles or across every screen in the
            app.
          </SettingsFootnote>

          {/* ── Motion & feedback ── */}
          <SettingsSectionHeader title="Motion & feedback" />
          <SettingsCard>
            <SettingsRow
              icon="sparkles"
              iconBg="#0A84FF"
              label="Reduce motion"
              subtitle={
                prefs.reduceMotion === null
                  ? `Following your phone (${systemReduceMotion ? "on" : "off"})`
                  : "Turns off screen transitions and animations"
              }
              right={
                <SettingsSwitch
                  value={reduceMotion}
                  onValueChange={(v) => setPref("reduceMotion", v)}
                  accessibilityLabel="Reduce motion"
                />
              }
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="phone-portrait"
              iconBg="#FF9500"
              label="Haptic feedback"
              subtitle="Gentle vibration on taps, swipes and sends"
              right={
                <SettingsSwitch
                  value={prefs.haptics}
                  onValueChange={(v) => {
                    setPref("haptics", v);
                    if (v) {
                      void Haptics.impactAsync(
                        Haptics.ImpactFeedbackStyle.Light,
                      );
                    }
                  }}
                  accessibilityLabel="Haptic feedback"
                />
              }
            />
          </SettingsCard>
          <SettingsFootnote>
            Reduce motion follows your phone setting until you override it.
            Haptics provide subtle feedback when tapping controls.
          </SettingsFootnote>

          {/* ── Device ── */}
          <SettingsSectionHeader title="Device" />
          <SettingsCard>
            <SettingsRow
              icon="accessibility"
              iconBg="#34C759"
              label={
                Platform.OS === "android"
                  ? "Phone accessibility settings"
                  : "Open iPhone Settings"
              }
              onPress={openDeviceAccessibility}
              showChevron
            />
          </SettingsCard>
          <SettingsFootnote>
            App text follows your phone&apos;s font size, screen reader and
            display settings.
          </SettingsFootnote>

          <SettingsCard style={styles.resetCard}>
            <ListRowTouchable
              onPress={reset}
              style={styles.resetRow}
              accessibilityRole="button"
              accessibilityLabel="Reset to default"
            >
              <Text style={styles.resetText}>Reset to default</Text>
            </ListRowTouchable>
          </SettingsCard>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    scroll: {
      paddingTop: 4,
    },
    preview: {
      backgroundColor: "#ECE5DD",
      paddingHorizontal: 14,
      paddingVertical: 14,
      gap: 8,
    },
    bubble: {
      maxWidth: "80%",
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 14,
    },
    bubbleOther: {
      alignSelf: "flex-start",
      backgroundColor: SETTINGS_UI.card,
      borderTopLeftRadius: 4,
    },
    bubbleMe: {
      alignSelf: "flex-end",
      backgroundColor: tc("#6750A4", "bg"),
      borderTopRightRadius: 4,
    },
    bubbleText: {
      color: "#333333",
    },
    bubbleTextMe: {
      color: "#FFFFFF",
    },
    bold: {
      fontWeight: "600",
    },
    sizeRow: {
      flexDirection: "row",
      gap: 8,
      padding: 12,
    },
    sizeChip: {
      flex: 1,
      minWidth: 0,
      minHeight: 54,
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 2,
      paddingVertical: 10,
      borderRadius: 14,
      backgroundColor: SETTINGS_UI.bg,
    },
    sizeChipOn: {
      backgroundColor: btnBg(),
    },
    sizeGlyph: {
      fontWeight: "700",
      color: SETTINGS_UI.text,
    },
    sizeLabel: {
      fontSize: 12,
      fontWeight: "600",
      color: SETTINGS_UI.secondary,
    },
    sizeTextOn: {
      color: btnFg(),
    },
    groupSpaced: {
      marginTop: 16,
    },
    resetCard: {
      marginTop: 22,
    },
    resetRow: {
      minHeight: 52,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 18,
    },
    resetText: {
      fontSize: 16.5,
      fontWeight: "500",
      color: SETTINGS_UI.danger,
    },
  }),
);
