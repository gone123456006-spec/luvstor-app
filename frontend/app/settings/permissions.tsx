import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import OemBatteryCard from "../../components/OemBatteryCard";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsDivider,
  SettingsFootnote,
  SettingsHeader,
  settingsLayout,
  SettingsRow,
  SettingsSectionHeader,
} from "../../components/SettingsGroupedUI";
import { useResponsive } from "../../hooks/useResponsive";
import {
  AppPermissionId,
  getAllPermissionStatuses,
  PermStatus,
  requestEssentialPermissions,
  requestPermissionById,
} from "../../utils/appPermissions";
import { btnBg, btnFg, statusBarStyle, tc, themedStyles } from "../../utils/theme";

type RowDef = {
  id: AppPermissionId;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  label: string;
  sub: string;
  /** Hide on platforms where it does not apply */
  androidOnly?: boolean;
};

const ROWS: RowDef[] = [
  {
    id: "calls",
    icon: "call",
    color: "#128C7E",
    label: "Calls",
    sub: "Microphone + camera for voice & video calls",
  },
  {
    id: "microphone",
    icon: "mic",
    color: "#FF3B30",
    label: "Microphone",
    sub: "Voice messages and calls",
  },
  {
    id: "photos",
    icon: "images",
    color: "#0A84FF",
    label: "Photos and videos",
    sub:
      Platform.OS === "android"
        ? "Uses Android System Photo Picker (no full gallery access)"
        : "Photos and videos for chat & profile",
  },
  {
    id: "camera",
    icon: "camera",
    color: "#34C759",
    label: "Camera",
    sub: "Photos, verification and video calls",
  },
  {
    id: "notifications",
    icon: "notifications",
    color: "#34C759",
    label: "Notifications",
    sub: "Messages, matches and incoming calls",
  },
];

function statusLabel(s: PermStatus): string {
  if (s === "granted") return "Allowed";
  if (s === "unavailable") return "Not needed";
  if (s === "undetermined") return "Not set";
  return "Denied";
}

export default function PermissionsScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<AppPermissionId | "all" | null>(null);
  const [statuses, setStatuses] = useState<
    Partial<Record<AppPermissionId, PermStatus>>
  >({});

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await getAllPermissionStatuses();
      setStatuses(snap);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const onAllow = async (id: AppPermissionId) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await requestPermissionById(id);
      const snap = await getAllPermissionStatuses();
      setStatuses(snap);
    } finally {
      setBusyId(null);
    }
  };

  const onAllowAll = async () => {
    if (busyId) return;
    setBusyId("all");
    try {
      await requestEssentialPermissions();
      const snap = await getAllPermissionStatuses();
      setStatuses(snap);
    } finally {
      setBusyId(null);
    }
  };

  const visibleRows = ROWS.filter(
    (r) => !(r.androidOnly && Platform.OS !== "android"),
  );

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader title="Permissions" onBack={() => router.back()} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomInset + 28 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          <Pressable
            style={({ pressed }) => [
              styles.allowAllBtn,
              pressed && styles.btnPressed,
            ]}
            android_ripple={{ color: "rgba(255,255,255,0.22)" }}
            disabled={!!busyId}
            onPress={onAllowAll}
            accessibilityRole="button"
            accessibilityLabel="Allow all permissions"
          >
            {busyId === "all" ? (
              <ActivityIndicator color={btnFg()} />
            ) : (
              <>
                <Ionicons name="checkmark-circle" size={20} color={btnFg()} />
                <Text style={styles.allowAllText}>Allow all</Text>
              </>
            )}
          </Pressable>

          <SettingsFootnote>
            Allow access here — the system will ask inside the app. You do not
            need to open phone Settings unless you previously blocked a
            permission.
          </SettingsFootnote>

          <SettingsSectionHeader title="App permissions" />
          <SettingsCard>
            {loading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator color={SETTINGS_UI.primary} />
              </View>
            ) : (
              visibleRows.map((row, i) => {
                const st = statuses[row.id] || "undetermined";
                const isAndroidSystemPicker =
                  row.id === "photos" && Platform.OS === "android";
                const granted =
                  isAndroidSystemPicker ||
                  st === "granted" ||
                  st === "unavailable";
                return (
                  <React.Fragment key={row.id}>
                    {i > 0 ? <SettingsDivider inset="icon" /> : null}
                    <SettingsRow
                      icon={row.icon}
                      iconBg={row.color}
                      label={row.label}
                      subtitle={row.sub}
                      value={
                        isAndroidSystemPicker
                          ? "System picker"
                          : granted
                            ? statusLabel(st)
                            : undefined
                      }
                      right={
                        !granted ? (
                          <Pressable
                            style={({ pressed }) => [
                              styles.allowBtn,
                              pressed && styles.btnPressed,
                            ]}
                            hitSlop={6}
                            android_ripple={{ color: "rgba(255,255,255,0.22)" }}
                            disabled={!!busyId}
                            onPress={() => void onAllow(row.id)}
                            accessibilityRole="button"
                            accessibilityLabel={`Allow ${row.label}`}
                          >
                            {busyId === row.id ? (
                              <ActivityIndicator color={btnFg()} size="small" />
                            ) : (
                              <Text style={styles.allowBtnText}>Allow</Text>
                            )}
                          </Pressable>
                        ) : (
                          <Ionicons
                            name="checkmark-circle"
                            size={20}
                            color={
                              st === "granted"
                                ? SETTINGS_UI.ok
                                : SETTINGS_UI.secondary
                            }
                          />
                        )
                      }
                    />
                  </React.Fragment>
                );
              })
            )}
          </SettingsCard>

          <SettingsCard style={styles.callLogsCard}>
            <SettingsRow
              icon="call-outline"
              iconBg="#54656F"
              label="Call logs"
              value="Not used"
            />
          </SettingsCard>
          <SettingsFootnote>
            Phone dialer logs are not used. Luvstor only stores its own
            voice/video call history.
          </SettingsFootnote>

          <OemBatteryCard />

          <SettingsFootnote style={styles.bottomNote}>
            Tap Allow to show the system permission popup inside the app. Only
            if you previously chose “Don’t ask again” will you need phone
            Settings.
          </SettingsFootnote>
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
    allowAllBtn: {
      marginHorizontal: 16,
      marginTop: 12,
      minHeight: 50,
      paddingVertical: 12,
      paddingHorizontal: 18,
      borderRadius: 24,
      backgroundColor: btnBg(),
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      overflow: "hidden",
    },
    btnPressed: {
      opacity: 0.86,
    },
    allowAllText: {
      color: btnFg(),
      fontSize: 17,
      fontWeight: "700",
    },
    loadingRow: {
      paddingVertical: 28,
      alignItems: "center",
      justifyContent: "center",
    },
    allowBtn: {
      minWidth: 72,
      minHeight: 36,
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 18,
      backgroundColor: btnBg(),
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    allowBtnText: {
      color: btnFg(),
      fontSize: 14,
      fontWeight: "700",
    },
    callLogsCard: {
      marginTop: 18,
    },
    bottomNote: {
      marginTop: 12,
    },
  }),
);
