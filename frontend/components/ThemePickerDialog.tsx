import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import {
  resolveDark,
  type ThemeMode,
  useAccessibility,
} from "../contexts/AccessibilityContext";
import * as Haptics from "../utils/haptics";
import { btnBg, btnFg, tc, themeState, themedStyles } from "../utils/theme";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsDivider,
  SettingsFootnote,
} from "./SettingsGroupedUI";
import { SmoothCenterDialog } from "./SmoothPopup";

export const THEME_LABELS: Record<ThemeMode, string> = {
  system: "System default",
  light: "Light",
  dark: "Dark",
};

const ORDER: ThemeMode[] = ["system", "light", "dark"];

/** iOS grouped-card "Choose theme" dialog; the app restyles and returns to `returnTo` */
export default function ThemePickerDialog({
  visible,
  onClose,
  returnTo,
}: {
  visible: boolean;
  onClose: () => void;
  returnTo: string;
}) {
  const { prefs, setPref, remountApp } = useAccessibility();
  const [choice, setChoice] = useState<ThemeMode>(prefs.themeMode);

  useEffect(() => {
    if (visible) setChoice(prefs.themeMode);
  }, [visible, prefs.themeMode]);

  const apply = () => {
    onClose();
    if (choice === prefs.themeMode) return;
    void Haptics.selectionAsync();
    const toDark = resolveDark(choice);
    if (toDark === themeState.dark) {
      setPref("themeMode", choice);
      return;
    }
    remountApp(returnTo, {
      apply: () => setPref("themeMode", choice),
      coverDark: toDark,
    });
  };

  return (
    <SmoothCenterDialog visible={visible} onClose={onClose}>
      <View style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">
            Choose theme
          </Text>

          <SettingsCard style={styles.optionsCard}>
            <View accessibilityRole="radiogroup">
              {ORDER.map((mode, idx) => {
                const on = choice === mode;
                return (
                  <React.Fragment key={mode}>
                    {idx > 0 ? <SettingsDivider /> : null}
                    <TouchableOpacity
                      style={styles.option}
                      activeOpacity={0.6}
                      onPress={() => setChoice(mode)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={THEME_LABELS[mode]}
                    >
                      <Text style={styles.optionText}>
                        {THEME_LABELS[mode]}
                      </Text>
                      {on ? (
                        <Ionicons
                          name="checkmark"
                          size={21}
                          color={SETTINGS_UI.primary}
                        />
                      ) : null}
                    </TouchableOpacity>
                  </React.Fragment>
                );
              })}
            </View>
          </SettingsCard>

          <SettingsFootnote style={styles.footnote}>
            Applies immediately across all screens.
          </SettingsFootnote>

          <View style={styles.actions}>
            <TouchableOpacity
              onPress={onClose}
              style={[styles.actionBtn, styles.cancelBtn]}
              activeOpacity={0.75}
              accessibilityRole="button"
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={apply}
              style={[styles.actionBtn, styles.okBtn]}
              activeOpacity={0.85}
              accessibilityRole="button"
            >
              <Text style={styles.okText}>OK</Text>
            </TouchableOpacity>
          </View>
      </View>
    </SmoothCenterDialog>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.45)",
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    card: {
      width: "100%",
      maxWidth: 400,
      alignSelf: "center",
      backgroundColor: SETTINGS_UI.bg,
      borderRadius: 28,
      padding: 16,
    },
    title: {
      fontSize: 18,
      fontWeight: "700",
      color: SETTINGS_UI.text,
      textAlign: "center",
      marginBottom: 14,
      marginTop: 4,
    },
    optionsCard: {
      marginHorizontal: 0,
      borderRadius: 24,
    },
    option: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      minHeight: 54,
      paddingHorizontal: 18,
      paddingVertical: 14,
    },
    optionText: {
      fontSize: 16.5,
      color: SETTINGS_UI.text,
    },
    footnote: {
      paddingHorizontal: 14,
      marginTop: 8,
      marginBottom: 14,
    },
    actions: {
      flexDirection: "row",
      gap: 10,
    },
    actionBtn: {
      flex: 1,
      minHeight: 48,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
    },
    cancelBtn: {
      backgroundColor: SETTINGS_UI.card,
    },
    okBtn: {
      backgroundColor: btnBg(),
    },
    cancelText: {
      fontSize: 16.5,
      fontWeight: "600",
      color: SETTINGS_UI.text,
    },
    okText: {
      fontSize: 16.5,
      fontWeight: "700",
      color: btnFg(),
    },
  }),
);
