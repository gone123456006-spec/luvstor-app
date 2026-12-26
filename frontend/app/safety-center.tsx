import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import {
  Alert,
  Linking,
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
  SettingsSwitch,
} from "../components/SettingsGroupedUI";
import { useResponsive } from "../hooks/useResponsive";
import { PRODUCTION_API_URL } from "../utils/api";
import { statusBarStyle, tc, themedStyles } from "../utils/theme";

const SAFETY_RULES = [
  {
    icon: "chatbubbles" as const,
    title: "Keep Chats on Luvstor",
    desc: "Do not share phone numbers, social handles, or personal addresses early on. Keep chats inside Luvstor.",
    color: "#FF4B6E",
  },
  {
    icon: "location" as const,
    title: "Private Boundaries",
    desc: "Never share your exact home or work location with new matches.",
    color: "#FF9500",
  },
  {
    icon: "cafe" as const,
    title: "Meet in Public & Tell a Friend",
    desc: "For first dates, choose busy public places and tell a friend your plans.",
    color: "#34C759",
  },
  {
    icon: "cash" as const,
    title: "Zero Financial Requests",
    desc: "Never send money to matches. Report anyone asking for money immediately.",
    color: "#0A84FF",
  },
  {
    icon: "shield" as const,
    title: "Block and Report Anytime",
    desc: "If someone makes you uncomfortable, block them and report their profile for review.",
    color: "#FF3B30",
  },
];

const CHECKLIST = [
  { key: "public", text: "Meet in a crowded public space (like a cafe)" },
  { key: "friend", text: "Let a friend know where you are going" },
  { key: "transport", text: "Have your own transport arranged" },
  { key: "privacy", text: "Keep personal details (address, handles) private" },
  { key: "instinct", text: "Trust your gut — leave if uncomfortable" },
];

export default function SafetyCenterScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const [tab, setTab] = useState<"rules" | "checklist">("rules");
  const [checked, setChecked] = useState<string[]>([]);

  const toggle = (key: string) => {
    setChecked((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader title="Safety Center" onBack={() => router.back()} />

      <View style={settingsLayout.contentWrap}>
        <View style={styles.segmentTrack}>
          <TouchableOpacity
            style={[styles.segment, tab === "rules" && styles.segmentActive]}
            onPress={() => setTab("rules")}
            activeOpacity={0.8}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === "rules" }}
          >
            <Text
              style={[
                styles.segmentText,
                tab === "rules" && styles.segmentTextActive,
              ]}
            >
              Safety Rules
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.segment,
              tab === "checklist" && styles.segmentActive,
            ]}
            onPress={() => setTab("checklist")}
            activeOpacity={0.8}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === "checklist" }}
          >
            <Text
              style={[
                styles.segmentText,
                tab === "checklist" && styles.segmentTextActive,
              ]}
            >
              Date Checklist
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomInset + 28 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          {tab === "rules" ? (
            <>
              <SettingsSectionHeader title="Emergency" first />
              <SettingsCard>
                <SettingsRow
                  icon="alert"
                  iconBg="#FF3B30"
                  label="SOS Helpline"
                  subtitle="Need immediate help?"
                  destructive
                  showChevron
                  onPress={() => {
                    Alert.alert(
                      "Emergency Contact",
                      "If you are in immediate danger, contact your local police (911/112). You can also reach Luvstor safety support.",
                      [
                        { text: "Dismiss" },
                        {
                          text: "Call Helpline",
                          onPress: () =>
                            Alert.alert(
                              "Dialing support...",
                              "Connecting you with safety specialists...",
                            ),
                        },
                      ],
                    );
                  }}
                />
              </SettingsCard>
              <SettingsFootnote>
                If you are in immediate danger, contact your local emergency
                services (911 / 112).
              </SettingsFootnote>

              <SettingsSectionHeader title="Dating safety rules" />
              <SettingsCard>
                {SAFETY_RULES.map((rule, i) => (
                  <React.Fragment key={rule.title}>
                    {i > 0 ? <SettingsDivider inset="icon" /> : null}
                    <SettingsRow
                      icon={rule.icon}
                      iconBg={rule.color}
                      label={rule.title}
                      subtitle={rule.desc}
                    />
                  </React.Fragment>
                ))}
              </SettingsCard>

              <SettingsSectionHeader title="Standards" />
              <SettingsCard>
                <SettingsRow
                  icon="document-text"
                  iconBg={tc("#6750A4", "bg")}
                  label="Child Safety Standards"
                  subtitle="Luvstor’s standards and reporting process"
                  right={
                    <Ionicons
                      name="open-outline"
                      size={18}
                      color={SETTINGS_UI.chevron}
                    />
                  }
                  onPress={() =>
                    void Linking.openURL(`${PRODUCTION_API_URL}/child-safety`)
                  }
                />
              </SettingsCard>
            </>
          ) : (
            <>
              <SettingsSectionHeader title="First date checklist" first />
              <SettingsCard>
                {CHECKLIST.map((item, i) => {
                  const on = checked.includes(item.key);
                  return (
                    <React.Fragment key={item.key}>
                      {i > 0 ? <SettingsDivider /> : null}
                      <SettingsRow
                        label={item.text}
                        onPress={() => toggle(item.key)}
                        right={
                          <SettingsSwitch
                            value={on}
                            onValueChange={() => toggle(item.key)}
                            accessibilityLabel={item.text}
                          />
                        }
                      />
                    </React.Fragment>
                  );
                })}
              </SettingsCard>
              <SettingsFootnote>
                Tap each toggle to prepare safely for your first date (
                {checked.length} of {CHECKLIST.length} completed).
              </SettingsFootnote>
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    segmentTrack: {
      flexDirection: "row",
      marginHorizontal: 16,
      marginTop: 6,
      marginBottom: 8,
      borderRadius: 16,
      padding: 3,
      backgroundColor: SETTINGS_UI.trackOff,
    },
    segment: {
      flex: 1,
      minHeight: 38,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 8,
    },
    segmentActive: {
      backgroundColor: SETTINGS_UI.card,
      shadowColor: "#000000",
      shadowOpacity: 0.08,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 1 },
      elevation: 1,
    },
    segmentText: {
      fontSize: 14,
      fontWeight: "600",
      color: SETTINGS_UI.secondary,
    },
    segmentTextActive: {
      color: SETTINGS_UI.text,
    },
    scroll: {
      paddingTop: 4,
    },
  }),
);
