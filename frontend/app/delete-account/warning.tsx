import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import {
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
  SettingsDivider,
  SettingsFootnote,
  SettingsHeader,
  settingsLayout,
  SettingsRow,
  SettingsSectionHeader,
} from "../../components/SettingsGroupedUI";
import FooterTransparentFade from "../../components/FooterTransparentFade";
import { useResponsive } from "../../hooks/useResponsive";
import { statusBarStyle, tc, themedStyles } from "../../utils/theme";

const WARNING_ITEMS = [
  { icon: "heart-dislike" as const, label: "All Matches", color: "#FF4B6E" },
  {
    icon: "chatbubbles" as const,
    label: "All Chats & Messages",
    color: "#0A84FF",
  },
  { icon: "images" as const, label: "All Photos", color: "#9C27B0" },
  { icon: "card" as const, label: "Active Subscription", color: "#FF9500" },
  { icon: "person" as const, label: "Your Profile", color: "#34C759" },
];

export default function DeleteWarningScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const [agreed, setAgreed] = useState(false);

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader title="Delete account" onBack={() => router.back()} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomInset + 100 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          <SettingsSectionHeader
            title="You will permanently lose"
            first
          />
          <SettingsCard>
            {WARNING_ITEMS.map((item, index) => (
              <React.Fragment key={item.label}>
                {index > 0 ? <SettingsDivider inset="icon" /> : null}
                <SettingsRow
                  icon={item.icon}
                  iconBg={item.color}
                  label={item.label}
                />
              </React.Fragment>
            ))}
          </SettingsCard>

          <SettingsFootnote>
            After a 7-day grace period, there is no going back. Please be
            certain.
          </SettingsFootnote>

          <SettingsCard style={styles.agreeCard}>
            <SettingsRow
              iconNode={
                <View style={[styles.checkbox, agreed && styles.checkboxOn]}>
                  {agreed ? (
                    <Ionicons name="checkmark" size={16} color="#FFFFFF" />
                  ) : null}
                </View>
              }
              label="I understand this action is permanent"
              onPress={() => setAgreed(!agreed)}
            />
          </SettingsCard>
        </View>
      </ScrollView>

      <View
        pointerEvents="box-none"
        style={[styles.footer, { paddingBottom: Math.max(bottomInset, 12) }]}
      >
        <FooterTransparentFade topExtend={22} />
        <View style={[settingsLayout.contentWrap, styles.footerRow]}>
          <TouchableOpacity
            style={styles.cancelBtn}
            activeOpacity={0.8}
            onPress={() => router.back()}
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.continueBtn, !agreed && styles.btnDisabled]}
            activeOpacity={0.8}
            onPress={() =>
              agreed && router.push("/delete-account/reason" as any)
            }
            disabled={!agreed}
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
      paddingTop: 4,
    },
    agreeCard: {
      marginTop: 14,
    },
    checkbox: {
      width: 24,
      height: 24,
      borderRadius: 7,
      borderWidth: 2,
      borderColor: SETTINGS_UI.secondary,
      justifyContent: "center",
      alignItems: "center",
    },
    checkboxOn: {
      backgroundColor: tc("#6750A4", "bg"),
      borderColor: tc("#6750A4", "line"),
    },
    footer: {
      position: "absolute",
      bottom: 0,
      left: 0,
      right: 0,
      paddingHorizontal: 16,
      paddingTop: 12,
      backgroundColor: "transparent",
    },
    footerRow: {
      flexDirection: "row",
      gap: 10,
    },
    cancelBtn: {
      flex: 1,
      minHeight: 50,
      borderRadius: 24,
      backgroundColor: SETTINGS_UI.card,
      justifyContent: "center",
      alignItems: "center",
    },
    cancelText: {
      fontSize: 16,
      fontWeight: "600",
      color: SETTINGS_UI.text,
    },
    continueBtn: {
      flex: 1,
      minHeight: 50,
      borderRadius: 24,
      backgroundColor: SETTINGS_UI.danger,
      justifyContent: "center",
      alignItems: "center",
    },
    btnDisabled: {
      opacity: 0.4,
    },
    continueText: {
      fontSize: 16,
      fontWeight: "600",
      color: "#FFFFFF",
    },
  }),
);
