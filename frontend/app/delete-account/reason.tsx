import { useRouter } from "expo-router";
import React, { useState } from "react";
import {
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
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
import { useResponsive } from "../../hooks/useResponsive";
import FooterTransparentFade from "../../components/FooterTransparentFade";
import { statusBarStyle, tc, themedStyles } from "../../utils/theme";

const REASONS = [
  {
    id: "found_someone",
    label: "Found someone",
    icon: "heart" as const,
    color: "#FF4B6E",
  },
  {
    id: "privacy",
    label: "Privacy concerns",
    icon: "eye-off" as const,
    color: "#0A84FF",
  },
  {
    id: "notifications",
    label: "Too many notifications",
    icon: "notifications-off" as const,
    color: "#FF9500",
  },
  {
    id: "no_matches",
    label: "Didn't get matches",
    icon: "sad-outline" as const,
    color: "#9C27B0",
  },
  {
    id: "break",
    label: "Taking a break",
    icon: "pause" as const,
    color: "#34C759",
  },
  {
    id: "other",
    label: "Other",
    icon: "ellipsis-horizontal" as const,
    color: "#8E8E93",
  },
];

export default function DeleteReasonScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const [selectedReason, setSelectedReason] = useState<string | null>(null);
  const [otherReason, setOtherReason] = useState("");

  const isOtherSelected = selectedReason === "other";
  const canContinue =
    !!selectedReason && (!isOtherSelected || otherReason.trim().length > 0);

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader
        title="Why are you leaving?"
        onBack={() => router.back()}
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomInset + 100 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          <SettingsSectionHeader title="Choose one reason" first />
          <SettingsCard>
            {REASONS.map((reason, index) => {
              const selected = selectedReason === reason.id;
              return (
                <React.Fragment key={reason.id}>
                  {index > 0 ? <SettingsDivider inset="icon" /> : null}
                  <SettingsRow
                    icon={reason.icon}
                    iconBg={reason.color}
                    label={reason.label}
                    onPress={() => setSelectedReason(reason.id)}
                    right={
                      <View
                        style={[styles.radio, selected && styles.radioOn]}
                      >
                        {selected ? <View style={styles.radioDot} /> : null}
                      </View>
                    }
                  />
                </React.Fragment>
              );
            })}
          </SettingsCard>
          <SettingsFootnote>
            Your feedback helps us improve Luvstor.
          </SettingsFootnote>

          {isOtherSelected ? (
            <SettingsCard style={styles.otherCard}>
              <TextInput
                style={styles.otherInput}
                placeholder="Tell us more..."
                placeholderTextColor={SETTINGS_UI.secondary}
                value={otherReason}
                onChangeText={setOtherReason}
                multiline
                textAlignVertical="top"
                maxLength={300}
              />
              <Text style={styles.charCount}>{otherReason.length}/300</Text>
            </SettingsCard>
          ) : null}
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
            style={[styles.continueBtn, !canContinue && styles.btnDisabled]}
            activeOpacity={0.8}
            onPress={() =>
              canContinue && router.push("/delete-account/reflection" as any)
            }
            disabled={!canContinue}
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
    radio: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 2,
      borderColor: SETTINGS_UI.secondary,
      justifyContent: "center",
      alignItems: "center",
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
    otherCard: {
      marginTop: 12,
      paddingHorizontal: 18,
      paddingVertical: 14,
    },
    otherInput: {
      minHeight: 90,
      fontSize: 16,
      color: SETTINGS_UI.text,
      padding: 0,
    },
    charCount: {
      alignSelf: "flex-end",
      fontSize: 12,
      color: SETTINGS_UI.secondary,
      marginTop: 8,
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
