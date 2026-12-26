import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsDivider,
  SettingsHeader,
  settingsLayout,
  SettingsRow,
  SettingsSectionHeader,
} from "../../components/SettingsGroupedUI";
import { useAuth } from "../../contexts/AuthContext";
import { useResponsive } from "../../hooks/useResponsive";
import { apiRequest } from "../../utils/api";
import { getAuthToken } from "../../utils/auth";
import { getCachedProfile, preloadProfile } from "../../utils/profileCache";
import { btnBg, btnFg, statusBarStyle, tc, themedStyles } from "../../utils/theme";

function GoogleG({ size = 18 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <Path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <Path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <Path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </Svg>
  );
}

type LoginInfo = {
  email: string;
  name: string;
  authProvider: "google" | "email" | string;
};

export default function AccountSettingsScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const { user, signOut } = useAuth();
  const [info, setInfo] = useState<LoginInfo>({
    email: user?.email || "",
    name: user?.name || "",
    authProvider: "email",
  });
  const [loading, setLoading] = useState(true);
  const [logoutVisible, setLogoutVisible] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;

      (async () => {
        setLoading(true);
        const cached = getCachedProfile();
        const base: LoginInfo = {
          email: String(user?.email || "").trim(),
          name: String(user?.name || cached?.profile?.name || "").trim(),
          authProvider: "email",
        };
        if (!cancelled) setInfo(base);

        try {
          const token = await getAuthToken();
          if (!token) {
            if (!cancelled) setLoading(false);
            return;
          }
          const me: any = await apiRequest("/api/users/me", token);
          if (cancelled) return;
          setInfo({
            email: String(me?.email || base.email || "").trim(),
            name: String(me?.name || base.name || "").trim(),
            authProvider: me?.authProvider === "google" ? "google" : "email",
          });
          void preloadProfile({ force: false });
        } catch {
          /* keep cached / auth values */
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();

      return () => {
        cancelled = true;
      };
    }, [user?.email, user?.name]),
  );

  const isGoogle = info.authProvider === "google";
  const displayName = info.name || "—";
  const displayEmail = info.email || "—";
  const brandBg = tc("#6750A4", "bg");

  const onLogout = () => setLogoutVisible(true);

  const confirmLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await signOut();
      setLogoutVisible(false);
      router.replace("/login" as any);
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <Modal
        visible={logoutVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!loggingOut) setLogoutVisible(false);
        }}
      >
        <View style={styles.logoutOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => !loggingOut && setLogoutVisible(false)}
          />
          <View style={styles.logoutCard}>
            <Text style={styles.logoutTitle}>Log out?</Text>
            <Text style={styles.logoutMessage}>
              Are you sure you want to log out?
            </Text>
            <View style={styles.logoutActions}>
              <TouchableOpacity
                style={[styles.logoutBtn, styles.logoutCancelBtn]}
                activeOpacity={0.8}
                disabled={loggingOut}
                onPress={() => setLogoutVisible(false)}
              >
                <Text style={styles.logoutCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.logoutBtn, styles.logoutConfirmBtn]}
                activeOpacity={0.8}
                disabled={loggingOut}
                onPress={confirmLogout}
              >
                {loggingOut ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.logoutConfirmText}>Logout</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <SettingsHeader title="Account" onBack={() => router.back()} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomInset + 28 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          <SettingsSectionHeader title="Signed in with" first />
          <SettingsCard>
            {loading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator color={SETTINGS_UI.primary} />
              </View>
            ) : (
              <>
                <SettingsRow
                  icon={isGoogle ? undefined : "mail"}
                  iconBg={brandBg}
                  iconNode={
                    isGoogle ? (
                      <View style={styles.googleBadge}>
                        <GoogleG size={17} />
                      </View>
                    ) : undefined
                  }
                  label={isGoogle ? "Google account" : "Email login"}
                  subtitle={
                    isGoogle
                      ? "You signed in with Google"
                      : "You signed in with email OTP"
                  }
                  value={isGoogle ? "Google" : "Email OTP"}
                />
                <SettingsDivider inset="icon" />
                <SettingsRow
                  icon="person"
                  iconBg={brandBg}
                  label="Name"
                  value={displayName}
                />
                <SettingsDivider inset="icon" />
                <SettingsRow
                  icon="mail-outline"
                  iconBg="#0A84FF"
                  label={isGoogle ? "Google email" : "Login email"}
                  subtitle={displayEmail}
                />
              </>
            )}
          </SettingsCard>

          <SettingsSectionHeader title="Legal & privacy" />
          <SettingsCard>
            <SettingsRow
              icon="shield-checkmark"
              iconBg="#0A84FF"
              label="Privacy Policy"
              onPress={() => router.push("/settings/privacy-policy" as any)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="document-text"
              iconBg="#34C759"
              label="Terms & Conditions"
              onPress={() => router.push("/settings/terms-conditions" as any)}
              showChevron
            />
          </SettingsCard>

          <SettingsSectionHeader title="About" />
          <SettingsCard>
            <SettingsRow
              icon="key-outline"
              iconBg="#128C7E"
              label="Permissions"
              subtitle="Microphone, camera, photos, music & calls"
              onPress={() => router.push("/settings/permissions" as any)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="phone-portrait-outline"
              iconBg={brandBg}
              label="App version"
              subtitle="Version, build & platform info"
              onPress={() => router.push("/settings/app-version" as any)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="person-circle-outline"
              iconBg="#8E8E93"
              label="Personal details"
              subtitle="Contact info, name"
              onPress={() => router.push("/settings/personal-details" as any)}
              showChevron
            />
          </SettingsCard>

          <SettingsSectionHeader title="Session" />
          <SettingsCard>
            <SettingsRow
              icon="log-out"
              iconBg="#FF3B30"
              label="Logout"
              destructive
              onPress={onLogout}
              showChevron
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
      paddingTop: 4,
    },
    loadingRow: {
      paddingVertical: 28,
      alignItems: "center",
      justifyContent: "center",
    },
    googleBadge: {
      width: 30,
      height: 30,
      borderRadius: 8,
      backgroundColor: SETTINGS_UI.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: SETTINGS_UI.divider,
      alignItems: "center",
      justifyContent: "center",
    },
    logoutOverlay: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.45)",
      justifyContent: "center",
      alignItems: "center",
      paddingHorizontal: 28,
    },
    logoutCard: {
      width: "100%",
      maxWidth: 340,
      backgroundColor: SETTINGS_UI.card,
      borderRadius: 24,
      paddingTop: 24,
      paddingBottom: 18,
      paddingHorizontal: 20,
    },
    logoutTitle: {
      fontSize: 19,
      fontWeight: "700",
      color: SETTINGS_UI.text,
      textAlign: "center",
    },
    logoutMessage: {
      marginTop: 8,
      fontSize: 15,
      lineHeight: 22,
      color: SETTINGS_UI.secondary,
      textAlign: "center",
    },
    logoutActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginTop: 22,
    },
    logoutBtn: {
      flex: 1,
      minHeight: 46,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
    },
    logoutCancelBtn: {
      backgroundColor: SETTINGS_UI.primarySoft,
    },
    logoutConfirmBtn: {
      backgroundColor: btnBg(),
    },
    logoutCancelText: {
      fontSize: 16.5,
      fontWeight: "600",
      color: SETTINGS_UI.primary,
    },
    logoutConfirmText: {
      fontSize: 16.5,
      fontWeight: "700",
      color: btnFg(),
    },
  }),
);
