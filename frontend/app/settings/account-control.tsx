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
import { useResponsive } from "../../hooks/useResponsive";
import { statusBarStyle, themedStyles } from "../../utils/theme";

export default function AccountControlScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader
        title="Account ownership and control"
        onBack={() => router.back()}
      />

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
              label="Deactivation or deletion"
              subtitle="Temporarily step away or permanently delete"
              onPress={() =>
                router.push("/settings/deactivation-deletion" as any)
              }
              showChevron
            />
            <SettingsDivider />
            <SettingsRow
              label="Account deletion policy"
              subtitle="What gets deleted and when"
              onPress={() => router.push("/settings/account-deletion" as any)}
              showChevron
            />
          </SettingsCard>
          <SettingsFootnote>
            Manage your data and choose what happens to your Luvstor account.
          </SettingsFootnote>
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
  }),
);
