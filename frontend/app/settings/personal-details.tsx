import { useRouter } from "expo-router";
import React from "react";
import { ScrollView, StatusBar, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  SettingsCard,
  SettingsDivider,
  SettingsFootnote,
  SettingsHeader,
  settingsLayout,
  SettingsRow,
} from "../../components/SettingsGroupedUI";
import { useAuth } from "../../contexts/AuthContext";
import { useResponsive } from "../../hooks/useResponsive";
import { getLocalProfile, type StoredProfile } from "../../utils/auth";
import { getCachedProfile } from "../../utils/profileCache";
import { statusBarStyle, themedStyles } from "../../utils/theme";

export default function PersonalDetailsScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const { user } = useAuth();
  const cached = getCachedProfile();
  const [localProfile, setLocalProfile] = React.useState<StoredProfile | null>(
    () => (cached?.profile as StoredProfile | null) ?? null,
  );

  React.useEffect(() => {
    let active = true;
    void getLocalProfile(user?.email).then((p) => {
      if (active && p) setLocalProfile(p);
    });
    return () => {
      active = false;
    };
  }, [user?.email]);

  const profileData = localProfile ?? (cached?.profile as StoredProfile | null);
  const name = String(user?.name || profileData?.name || "").trim() || "—";
  const email = String(user?.email || "").trim() || "—";
  const religion = String(profileData?.religion || "").trim() || "—";
  const maritalStatus = String(profileData?.maritalStatus || "").trim() || "—";
  const languagesText =
    Array.isArray(profileData?.languages) && profileData.languages.length > 0
      ? profileData.languages.join(", ")
      : "—";
  const education = String(profileData?.education || "").trim() || "—";
  const profession = String(profileData?.profession || "").trim() || "—";

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader title="Personal details" onBack={() => router.back()} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomInset + 28 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          <SettingsCard style={styles.firstCard}>
            <SettingsRow label="Contact info" subtitle={email} />
            <SettingsDivider />
            <SettingsRow label="Name" value={name} />
          </SettingsCard>
          <SettingsFootnote>
            Luvstor uses this information to verify your identity and to keep
            our community safe.
          </SettingsFootnote>

          <SettingsCard style={styles.groupSpaced}>
            <SettingsRow label="Religion" value={religion} />
            <SettingsDivider />
            <SettingsRow label="Relationship status" value={maritalStatus} />
            <SettingsDivider />
            <SettingsRow label="Languages" value={languagesText} />
            <SettingsDivider />
            <SettingsRow label="Education" value={education} />
            <SettingsDivider />
            <SettingsRow label="Profession" value={profession} />
          </SettingsCard>

          <SettingsCard style={styles.groupSpaced}>
            <SettingsRow
              label="Account ownership and control"
              subtitle="Manage your data, deactivate or delete your account"
              onPress={() => router.push("/settings/account-control" as any)}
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
    firstCard: {
      marginTop: 12,
    },
    groupSpaced: {
      marginTop: 16,
    },
  }),
);
