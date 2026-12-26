import { useRouter } from "expo-router";
import React from "react";
import { ScrollView, StatusBar, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsHeader,
  settingsLayout,
} from "../components/SettingsGroupedUI";
import { useResponsive } from "../hooks/useResponsive";
import { SUBSCRIPTION_TERMS } from "../utils/subscriptionTerms";
import { statusBarStyle, themedStyles } from "../utils/theme";

function renderBody(body: string) {
  const lines = body.split("\n");
  return lines.map((raw, index) => {
    const line = raw.trim();
    if (!line) {
      return <View key={`sp-${index}`} style={styles.lineSpacer} />;
    }

    if (line.startsWith("•")) {
      const text = line.replace(/^•\s*/, "").trim();
      return (
        <View key={`b-${index}`} style={styles.bulletRow}>
          <Text style={styles.bulletDot}>•</Text>
          <Text style={styles.bulletText}>{text}</Text>
        </View>
      );
    }

    return (
      <Text key={`t-${index}`} style={styles.sectionBody}>
        {line}
      </Text>
    );
  });
}

export default function SubscriptionTermsScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader
        title="Terms & Conditions"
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
          <SettingsCard style={styles.card}>
            <Text style={styles.title}>{SUBSCRIPTION_TERMS.title}</Text>
            <Text style={styles.effective}>
              Effective Date: {SUBSCRIPTION_TERMS.effectiveDate}
            </Text>
            <Text style={styles.intro}>{SUBSCRIPTION_TERMS.intro}</Text>

            {SUBSCRIPTION_TERMS.sections.map((section) => (
              <View key={section.title} style={styles.section}>
                <Text style={styles.sectionTitle}>{section.title}</Text>
                <View style={styles.sectionBodyWrap}>
                  {renderBody(section.body)}
                </View>
              </View>
            ))}

            <Text style={styles.closing}>{SUBSCRIPTION_TERMS.closing}</Text>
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
    card: {
      marginTop: 12,
      paddingHorizontal: 20,
      paddingVertical: 22,
    },
    title: {
      fontSize: 21,
      fontWeight: "700",
      color: SETTINGS_UI.text,
      lineHeight: 28,
      marginBottom: 8,
    },
    effective: {
      fontSize: 12,
      color: SETTINGS_UI.primary,
      fontWeight: "600",
      letterSpacing: 0.3,
      marginBottom: 16,
      textTransform: "uppercase",
    },
    intro: {
      fontSize: 15,
      color: SETTINGS_UI.secondary,
      lineHeight: 22,
      marginBottom: 22,
    },
    section: {
      marginBottom: 20,
    },
    sectionTitle: {
      fontSize: 16,
      fontWeight: "700",
      color: SETTINGS_UI.text,
      marginBottom: 8,
    },
    sectionBodyWrap: {
      gap: 6,
    },
    sectionBody: {
      fontSize: 15,
      color: SETTINGS_UI.secondary,
      lineHeight: 22,
    },
    lineSpacer: {
      height: 6,
    },
    bulletRow: {
      flexDirection: "row",
      alignItems: "flex-start",
    },
    bulletDot: {
      width: 16,
      fontSize: 15,
      lineHeight: 22,
      color: SETTINGS_UI.primary,
      fontWeight: "700",
    },
    bulletText: {
      flex: 1,
      fontSize: 15,
      color: SETTINGS_UI.secondary,
      lineHeight: 22,
    },
    closing: {
      fontSize: 15,
      color: SETTINGS_UI.text,
      lineHeight: 22,
      fontWeight: "500",
      marginTop: 8,
      paddingTop: 16,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: SETTINGS_UI.divider,
    },
  }),
);
