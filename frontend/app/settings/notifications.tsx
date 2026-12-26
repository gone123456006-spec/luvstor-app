import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useState } from "react";
import {
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAppAlert } from "../../components/AppAlert";
import OemBatteryCard from "../../components/OemBatteryCard";
import { ListRowSkeleton } from "../../components/ScreenSkeleton";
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
import { usePush } from "../../contexts/PushContext";
import { useResponsive } from "../../hooks/useResponsive";
import { getAuthToken } from "../../utils/auth";
import {
  fetchNotificationPreferences,
  NotificationPreferences,
  updateNotificationPreferences,
} from "../../utils/notifications";
import { isExpoGo } from "../../utils/push";
import { btnBg, btnFg, statusBarStyle, tc, themedStyles } from "../../utils/theme";

const DEFAULT_PREFS: NotificationPreferences = {
  chat: true,
  social: true,
  calls: true,
  wallet: true,
  system: true,
  promotions: true,
  showMessagePreview: true,
};

type ToggleRow = {
  key: keyof NotificationPreferences;
  label: string;
  sub: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
};

const MESSAGE_ROWS: ToggleRow[] = [
  {
    key: "chat",
    label: "Messages",
    sub: "New chat messages",
    icon: "chatbubbles",
    color: "#34C759",
  },
  {
    key: "showMessagePreview",
    label: "Message preview",
    sub: "Show message text in notifications",
    icon: "eye",
    color: "#128C7E",
  },
];

const ACTIVITY_ROWS: ToggleRow[] = [
  {
    key: "social",
    label: "Matches & likes",
    sub: "Matches, likes and friend updates",
    icon: "heart",
    color: "#FF4B6E",
  },
  {
    key: "calls",
    label: "Calls",
    sub: "Incoming voice and video calls",
    icon: "call",
    color: "#34B7F1",
  },
  {
    key: "wallet",
    label: "Tokens & wallet",
    sub: "Purchases, rewards and balance alerts",
    icon: "wallet",
    color: "#FF9500",
  },
  {
    key: "system",
    label: "Updates",
    sub: "App announcements and reminders",
    icon: "information-circle",
    color: "#6750A4",
  },
  {
    key: "promotions",
    label: "Offers & daily summary",
    sub: "Promotions, plus one daily recap of who liked and viewed you",
    icon: "pricetag",
    color: "#9C27B0",
  },
];

export default function NotificationSettingsScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const { showAlert } = useAppAlert();
  const { permissionGranted, register, pushEnabled } = usePush();
  const [prefs, setPrefs] = useState<NotificationPreferences>(DEFAULT_PREFS);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const token = await getAuthToken();
      if (!token) return;
      const next = await fetchNotificationPreferences(token);
      setPrefs({ ...DEFAULT_PREFS, ...next });
    } catch (e: any) {
      showAlert({
        title: "Could not load preferences",
        message: e?.message || "Please try again.",
      });
    } finally {
      setLoading(false);
    }
  }, [showAlert]);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      load();
    }, [load]),
  );

  const toggle = async (key: keyof NotificationPreferences, value: boolean) => {
    const prev = prefs;
    setPrefs((p) => ({ ...p, [key]: value }));
    setSavingKey(key);
    try {
      const token = await getAuthToken();
      if (!token) throw new Error("Not signed in");
      const next = await updateNotificationPreferences(token, { [key]: value });
      setPrefs({ ...DEFAULT_PREFS, ...next });
    } catch (e: any) {
      setPrefs(prev);
      showAlert({
        title: "Could not save",
        message: e?.message || "Please try again.",
      });
    } finally {
      setSavingKey(null);
    }
  };

  const enableDevicePush = async () => {
    if (isExpoGo) {
      showAlert({
        title: "Dev build required",
        message:
          "Remote push needs a native Android build (not Expo Go). Run: npx expo run:android",
        icon: "phone-portrait",
      });
      return;
    }
    const ok = await register();
    showAlert({
      title: ok ? "Notifications enabled" : "Permission needed",
      message: ok
        ? "You will get alerts like WhatsApp when the app is in the background."
        : "Allow notifications in system settings to receive pushes.",
      icon: ok ? "notifications" : "notifications-off",
    });
  };

  const brandBg = tc("#6750A4", "bg");

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader title="Notifications" onBack={() => router.back()} />

      {loading ? (
        <ListRowSkeleton count={4} />
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scroll,
            { paddingBottom: bottomInset + 28 },
          ]}
        >
          <View style={settingsLayout.contentWrap}>
            <SettingsSectionHeader title="Device" first />
            <SettingsCard>
              <SettingsRow
                icon="notifications"
                iconBg={brandBg}
                label="Push notifications"
                right={
                  !permissionGranted || isExpoGo ? (
                    <Pressable
                      onPress={enableDevicePush}
                      hitSlop={6}
                      style={({ pressed }) => [
                        styles.enableBtn,
                        pressed && styles.enableBtnPressed,
                      ]}
                      android_ripple={{ color: "rgba(255,255,255,0.22)" }}
                      accessibilityRole="button"
                      accessibilityLabel="Enable push notifications"
                    >
                      <Text style={styles.enableText}>Enable</Text>
                    </Pressable>
                  ) : (
                    <Ionicons
                      name="checkmark-circle"
                      size={22}
                      color={SETTINGS_UI.ok}
                    />
                  )
                }
              />
            </SettingsCard>
            <SettingsFootnote>
              {isExpoGo
                ? "Requires a native build (Expo Go blocked)."
                : permissionGranted
                  ? "Push notifications are allowed on this device."
                  : "Not allowed yet — tap Enable to receive alerts."}
            </SettingsFootnote>

            <OemBatteryCard />

            <SettingsSectionHeader title="Messages" />
            <SettingsCard>
              {MESSAGE_ROWS.map((row, idx) => (
                <React.Fragment key={row.key}>
                  {idx > 0 ? <SettingsDivider inset="icon" /> : null}
                  <SettingsRow
                    icon={row.icon}
                    iconBg={row.color}
                    label={row.label}
                    subtitle={row.sub}
                    right={
                      <SettingsSwitch
                        value={!!prefs[row.key]}
                        onValueChange={(v) => toggle(row.key, v)}
                        disabled={savingKey === row.key}
                        accessibilityLabel={row.label}
                      />
                    }
                  />
                </React.Fragment>
              ))}
            </SettingsCard>
            <SettingsFootnote>
              Control new message alerts and whether message text appears in
              notifications.
            </SettingsFootnote>

            <SettingsSectionHeader title="Activity & alerts" />
            <SettingsCard>
              {ACTIVITY_ROWS.map((row, idx) => (
                <React.Fragment key={row.key}>
                  {idx > 0 ? <SettingsDivider inset="icon" /> : null}
                  <SettingsRow
                    icon={row.icon}
                    iconBg={row.key === "system" ? brandBg : row.color}
                    label={row.label}
                    subtitle={row.sub}
                    right={
                      <SettingsSwitch
                        value={!!prefs[row.key]}
                        onValueChange={(v) => toggle(row.key, v)}
                        disabled={savingKey === row.key}
                        accessibilityLabel={row.label}
                      />
                    }
                  />
                </React.Fragment>
              ))}
            </SettingsCard>
            <SettingsFootnote>
              Security alerts (new device login) always notify you and cannot be
              turned off.
              {!pushEnabled
                ? " System tray push also needs google-services.json in a native build."
                : ""}
            </SettingsFootnote>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    scroll: {
      paddingTop: 4,
    },
    enableBtn: {
      minWidth: 74,
      minHeight: 36,
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 18,
      backgroundColor: btnBg(),
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    enableBtnPressed: {
      opacity: 0.85,
    },
    enableText: {
      color: btnFg(),
      fontWeight: "700",
      fontSize: 14,
    },
  }),
);
