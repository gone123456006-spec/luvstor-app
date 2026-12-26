import { useRouter } from "expo-router";
import React, { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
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
import FooterTransparentFade from "../../components/FooterTransparentFade";
import { useResponsive } from "../../hooks/useResponsive";
import { statusBarStyle, themedStyles } from "../../utils/theme";

const REQUIRED_TEXT = "DELETE MY ACCOUNT";

export default function ConfirmationScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const [confirmText, setConfirmText] = useState("");
  const isValid = confirmText === REQUIRED_TEXT;

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <SettingsHeader title="Type to confirm" onBack={() => router.back()} />

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scroll,
            { paddingBottom: bottomInset + 100 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={settingsLayout.contentWrap}>
            <SettingsSectionHeader title="Required phrase" first />
            <SettingsCard>
              <SettingsRow
                icon="key"
                iconBg="#FF9500"
                label={REQUIRED_TEXT}
              />
            </SettingsCard>

            <SettingsSectionHeader title="Type here" />
            <SettingsCard>
              <TextInput
                style={styles.input}
                value={confirmText}
                onChangeText={setConfirmText}
                placeholder="DELETE MY ACCOUNT"
                placeholderTextColor={SETTINGS_UI.secondary}
                autoCapitalize="characters"
                autoCorrect={false}
              />
              {confirmText.length > 0 ? (
                <>
                  <SettingsDivider inset="icon" />
                  <SettingsRow
                    icon={isValid ? "checkmark" : "close"}
                    iconBg={isValid ? "#34C759" : "#FF3B30"}
                    label={isValid ? "Match confirmed" : "Text doesn't match"}
                    destructive={!isValid}
                  />
                </>
              ) : null}
            </SettingsCard>

            <SettingsFootnote>
              This security step ensures only you can delete your account.
            </SettingsFootnote>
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
              style={[styles.continueBtn, !isValid && styles.btnDisabled]}
              activeOpacity={0.8}
              onPress={() =>
                isValid && router.push("/delete-account/final" as any)
              }
              disabled={!isValid}
            >
              <Text style={styles.continueText}>Continue</Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    flex: {
      flex: 1,
    },
    scroll: {
      paddingTop: 4,
    },
    input: {
      fontSize: 16.5,
      color: SETTINGS_UI.text,
      fontWeight: "600",
      letterSpacing: 0.8,
      paddingHorizontal: 18,
      paddingVertical: 16,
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
