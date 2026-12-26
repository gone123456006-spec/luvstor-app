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
import { getCachedProfile } from "../../utils/profileCache";
import { statusBarStyle, themedStyles } from "../../utils/theme";

export default function PersonalDetailsScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const { user } = useAuth();
  const cached = getCachedProfile();
  const name = String(user?.name || cached?.profile?.name || "").trim() || "—";
  const email = String(user?.email || "").trim() || "—";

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
