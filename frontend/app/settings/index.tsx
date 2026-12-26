import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Alert, ScrollView, StatusBar, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { sharePublicProfile } from "../../components/CopyablePublicId";
import {
  SettingsCard,
  SettingsDivider,
  SettingsFootnote,
  SettingsHeader,
  settingsLayout,
  SettingsRow,
} from "../../components/SettingsGroupedUI";
import ThemePickerDialog, {
  THEME_LABELS,
} from "../../components/ThemePickerDialog";
import { getDisplayName } from "../../components/WhatsAppAvatar";
import { useAccessibility } from "../../contexts/AccessibilityContext";
import { useResponsive } from "../../hooks/useResponsive";
import { NAV_ICON } from "../../utils/platformIcons";
import { getCachedProfile, preloadProfile } from "../../utils/profileCache";
import { statusBarStyle, tc, themedStyles } from "../../utils/theme";

export default function SettingsScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const [publicId, setPublicId] = useState("");
  const [name, setName] = useState("");
  const [themeOpen, setThemeOpen] = useState(false);
  const { prefs } = useAccessibility();

  useFocusEffect(
    useCallback(() => {
      const cached = getCachedProfile();
      if (cached?.profile) {
        setPublicId(String(cached.profile.publicId || ""));
        setName(String(cached.profile.name || ""));
      }
      void preloadProfile({ force: false }).then((snap) => {
        if (snap?.profile) {
          setPublicId(String(snap.profile.publicId || ""));
          setName(String(snap.profile.name || ""));
        }
      });
    }, []),
  );

  const onShareProfile = () => {
    void sharePublicProfile({
      publicId,
      name: getDisplayName(name, publicId),
    }).then((ok) => {
      if (!ok) {
        Alert.alert(
          "Could not share",
          "Your profile ID is not ready yet. Try again in a moment.",
        );
      }
    });
  };

  const brandBg = tc("#6750A4", "bg");

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader title="Settings" onBack={() => router.back()} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomInset + 28 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          <SettingsCard style={styles.firstCard}>
            <SettingsRow
              icon="person"
              iconBg={brandBg}
              label="Account"
              subtitle="Login details, privacy, logout"
              onPress={() => router.push("/settings/account" as any)}
              showChevron
            />
          </SettingsCard>

          <SettingsCard style={styles.groupSpaced}>
            <SettingsRow
              icon="key"
              iconBg={brandBg}
              label="Permissions"
              subtitle="Microphone, camera, photos, music & calls"
              onPress={() => router.push("/settings/permissions" as any)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="notifications"
              iconBg="#34C759"
              label="Notifications"
              subtitle="Messages, matches, calls and more"
              onPress={() => router.push("/settings/notifications" as any)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="accessibility"
              iconBg="#0A84FF"
              label="Accessibility"
              subtitle="Text size, bold text, reduce motion, haptics"
              onPress={() => router.push("/settings/accessibility" as any)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="moon"
              iconBg="#5856D6"
              label="Theme"
              value={THEME_LABELS[prefs.themeMode]}
              onPress={() => setThemeOpen(true)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="image"
              iconBg="#FF2D55"
              label="Chat wallpaper"
              subtitle="Colour or photo behind your chats"
              onPress={() => router.push("/settings/chat-wallpaper" as any)}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="call"
              iconBg="#128C7E"
              label="Calls"
              subtitle="Voice and video call history"
              onPress={() => router.push("/calls" as any)}
              showChevron
            />
          </SettingsCard>

          <SettingsCard style={styles.groupSpaced}>
            <SettingsRow
              icon={NAV_ICON.share}
              iconBg={brandBg}
              label="Share profile"
              value={publicId || undefined}
              subtitle={publicId ? undefined : "Share your Luvstor profile link"}
              onPress={onShareProfile}
              showChevron
            />
            <SettingsDivider inset="icon" />
            <SettingsRow
              icon="ban"
              iconBg="#FF3B30"
              label="Blocked"
              subtitle="People you've blocked"
              onPress={() => router.push("/blocked" as any)}
              showChevron
            />
          </SettingsCard>

          <SettingsFootnote>
            Manage your account, privacy, notifications, and app appearance in
            one place.
          </SettingsFootnote>
        </View>
      </ScrollView>

      <ThemePickerDialog
        visible={themeOpen}
        onClose={() => setThemeOpen(false)}
        returnTo="/settings"
      />
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    scroll: {
      paddingTop: 10,
    },
    firstCard: {
      marginTop: 4,
    },
    groupSpaced: {
      marginTop: 18,
    },
  }),
);
