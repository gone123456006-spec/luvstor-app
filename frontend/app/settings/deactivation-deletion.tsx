import { useRouter } from "expo-router";
import React, { useState } from "react";
import {
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsHeader,
  settingsLayout,
  SettingsRow,
} from "../../components/SettingsGroupedUI";
import FooterTransparentFade from "../../components/FooterTransparentFade";
import { useResponsive } from "../../hooks/useResponsive";
import { btnBg, btnFg, statusBarStyle, tc, themedStyles } from "../../utils/theme";

export default function DeactivationDeletionScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const [selected, setSelected] = useState(false);

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader
        title="Deactivation or deletion"
        onBack={() => router.back()}
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: Math.max(bottomInset, 14) + 88 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          <View style={styles.introBlock}>
            <Text style={styles.title}>Delete your Luvstor account?</Text>
            <Text style={styles.intro}>
              If you just need a break, you can log out instead — your matches
              and chats will be waiting when you come back.
            </Text>
          </View>

          <SettingsCard
            style={[styles.optionCard, selected && styles.optionCardSelected]}
          >
            <Pressable
              onPress={() => setSelected((v) => !v)}
              style={styles.option}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
            >
              <View style={styles.optionText}>
                <Text style={styles.optionTitle}>Delete account</Text>
                <Text style={styles.optionSub}>
                  Deleting is permanent. Your profile, photos, posts, chats,
                  likes and tokens will be removed and cannot be recovered.
                </Text>
              </View>
              <View style={[styles.radio, selected && styles.radioOn]}>
                {selected ? <View style={styles.radioDot} /> : null}
              </View>
            </Pressable>
          </SettingsCard>

          <SettingsCard style={styles.policyCard}>
            <SettingsRow
              label="What gets deleted and when"
              onPress={() => router.push("/settings/account-deletion" as any)}
              showChevron
            />
          </SettingsCard>
        </View>
      </ScrollView>

      <View
        pointerEvents="box-none"
        style={[styles.footer, { paddingBottom: Math.max(bottomInset, 14) }]}
      >
        <FooterTransparentFade topExtend={22} />
        <View style={settingsLayout.contentWrap}>
          <TouchableOpacity
            disabled={!selected}
            onPress={() => router.push("/delete-account/warning" as any)}
            activeOpacity={0.85}
            style={[styles.continueBtn, !selected && styles.continueDisabled]}
            accessibilityRole="button"
            accessibilityState={{ disabled: !selected }}
          >
            <Text style={styles.continueText}>Continue</Text>
          </TouchableOpacity>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    scroll: {
      paddingTop: 12,
    },
    introBlock: {
      paddingHorizontal: 24,
      marginBottom: 18,
    },
    title: {
      fontSize: 22,
      fontWeight: "700",
      color: SETTINGS_UI.text,
    },
    intro: {
      fontSize: 14,
      lineHeight: 20,
      color: SETTINGS_UI.secondary,
      marginTop: 8,
    },
    optionCard: {
      borderWidth: 1.5,
      borderColor: "transparent",
    },
    optionCardSelected: {
      borderColor: tc("#6750A4", "line"),
    },
    option: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingVertical: 16,
      paddingHorizontal: 18,
    },
    optionText: {
      flex: 1,
    },
    optionTitle: {
      fontSize: 16.5,
      fontWeight: "600",
      color: SETTINGS_UI.text,
    },
    optionSub: {
      fontSize: 13.5,
      lineHeight: 19,
      color: SETTINGS_UI.secondary,
      marginTop: 4,
    },
    radio: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 2,
      borderColor: SETTINGS_UI.secondary,
      alignItems: "center",
      justifyContent: "center",
    },
    radioOn: {
      borderColor: SETTINGS_UI.primary,
    },
    radioDot: {
      width: 11,
      height: 11,
      borderRadius: 6,
      backgroundColor: tc("#6750A4", "bg"),
    },
    policyCard: {
      marginTop: 14,
    },
    footer: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      paddingHorizontal: 16,
      paddingTop: 10,
      backgroundColor: "transparent",
    },
    continueBtn: {
      minHeight: 50,
      borderRadius: 24,
      backgroundColor: btnBg(),
      alignItems: "center",
      justifyContent: "center",
    },
    continueDisabled: {
      opacity: 0.4,
    },
    continueText: {
      fontSize: 16.5,
      fontWeight: "600",
      color: btnFg(),
    },
  }),
);
