import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef } from "react";
import {
  Animated,
  Platform,
  Pressable,
  type StyleProp,
  StyleSheet,
  Switch,
  Text,
  type TextStyle,
  TouchableOpacity,
  View,
  type ViewStyle,
} from "react-native";
import { useAccessibility } from "../contexts/AccessibilityContext";
import * as Haptics from "../utils/haptics";
import { NAV_ICON } from "../utils/platformIcons";
import { tc, themedPalette, themedStyles } from "../utils/theme";
import ListRowTouchable from "./ListRowTouchable";

export const SETTINGS_UI = themedPalette({
  bg: "#F2F2F7",
  card: "#FFFFFF",
  text: "#000000",
  secondary: "#8E8E93",
  chevron: "#C7C7CC",
  divider: "#E5E5EA",
  trackOff: "#E5E5EA",
  primary: "#6750A4",
  primarySoft: "#EFE8F8",
  danger: "#FF3B30",
  ok: "#34C759",
  warn: "#FF9500",
});

export function SettingsHeader({
  title,
  onBack,
  right,
}: {
  title: string;
  onBack: () => void;
  right?: React.ReactNode;
}) {
  return (
    <View style={styles.header}>
      <TouchableOpacity
        onPress={onBack}
        style={styles.backBtn}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel="Back"
      >
        <Ionicons name={NAV_ICON.back} size={22} color={SETTINGS_UI.text} />
      </TouchableOpacity>
      <Text
        style={styles.headerTitle}
        numberOfLines={1}
        accessibilityRole="header"
      >
        {title}
      </Text>
      {right ? <View style={styles.headerRight}>{right}</View> : null}
    </View>
  );
}

export function SettingsCard({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SettingsDivider({
  inset = "text",
}: {
  inset?: "none" | "text" | "icon";
}) {
  const marginLeft = inset === "none" ? 0 : inset === "icon" ? 58 : 18;
  return <View style={[styles.divider, { marginLeft }]} />;
}

export function SettingsSectionHeader({
  title,
  first = false,
}: {
  title: string;
  first?: boolean;
}) {
  return (
    <Text style={[styles.sectionHeader, first && styles.sectionHeaderFirst]}>
      {title}
    </Text>
  );
}

export function SettingsFootnote({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<TextStyle>;
}) {
  return <Text style={[styles.footnote, style]}>{children}</Text>;
}

export function SettingsSwitch({
  value,
  onValueChange,
  disabled = false,
  accessibilityLabel,
}: {
  value: boolean;
  onValueChange: (v: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const { reduceMotion } = useAccessibility();
  const anim = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: value ? 1 : 0,
      duration: reduceMotion ? 0 : 160,
      useNativeDriver: true,
    }).start();
  }, [anim, reduceMotion, value]);

  if (Platform.OS === "ios") {
    const activeTrack = tc("#6750A4", "bg");
    return (
      <Switch
        value={value}
        onValueChange={(next) => {
          void Haptics.selectionAsync();
          onValueChange(next);
        }}
        disabled={disabled}
        trackColor={{ false: SETTINGS_UI.trackOff, true: activeTrack }}
        thumbColor="#FFFFFF"
        ios_backgroundColor={SETTINGS_UI.trackOff}
        accessibilityLabel={accessibilityLabel}
      />
    );
  }

  const translateX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 20],
  });

  const activeTrack = tc("#6750A4", "bg");

  return (
    <Pressable
      onPress={() => {
        if (disabled) return;
        void Haptics.selectionAsync();
        onValueChange(!value);
      }}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled: !!disabled }}
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.switchTrack,
        {
          backgroundColor: value ? activeTrack : SETTINGS_UI.trackOff,
          opacity: disabled ? 0.55 : 1,
        },
      ]}
    >
      <Animated.View
        style={[
          styles.switchThumb,
          fixedSwitchStyles.thumbWhite,
          { transform: [{ translateX }] },
        ]}
      />
    </Pressable>
  );
}

export type SettingsRowProps = {
  label: string;
  subtitle?: string;
  value?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  iconBg?: string;
  iconNode?: React.ReactNode;
  right?: React.ReactNode;
  showChevron?: boolean;
  destructive?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
};

function toOutlineIcon(
  name: keyof typeof Ionicons.glyphMap,
): keyof typeof Ionicons.glyphMap {
  const s = String(name);
  if (s.endsWith("-outline") || s.endsWith("-sharp")) return name;
  const candidate = `${s}-outline` as keyof typeof Ionicons.glyphMap;
  return candidate in Ionicons.glyphMap ? candidate : name;
}

export function SettingsRow({
  label,
  subtitle,
  value,
  icon,
  iconBg: _iconBg,
  iconNode,
  right,
  showChevron = false,
  destructive = false,
  onPress,
  disabled = false,
  accessibilityLabel,
}: SettingsRowProps) {
  const resolvedIcon = icon ? toOutlineIcon(icon) : undefined;
  const inner = (
    <>
      {iconNode ? (
        <View style={styles.iconNodeWrap}>{iconNode}</View>
      ) : resolvedIcon ? (
        <View style={styles.iconTile}>
          <Ionicons
            name={resolvedIcon}
            size={24}
            color={destructive ? SETTINGS_UI.danger : SETTINGS_UI.text}
            style={[
              styles.boldIcon,
              {
                textShadowColor: destructive
                  ? SETTINGS_UI.danger
                  : SETTINGS_UI.text,
              },
            ]}
          />
        </View>
      ) : null}

      <View style={styles.rowContent}>
        <Text
          maxFontSizeMultiplier={1.3}
          style={[
            styles.rowLabel,
            destructive && styles.rowLabelDestructive,
          ]}
        >
          {label}
        </Text>
        {subtitle ? (
          <Text maxFontSizeMultiplier={1.3} style={styles.rowSubtitle}>
            {subtitle}
          </Text>
        ) : null}
      </View>

      {value !== undefined || right || showChevron ? (
        <View style={styles.rowRight}>
          {value !== undefined ? (
            <Text
              maxFontSizeMultiplier={1.25}
              style={styles.rowValue}
              numberOfLines={1}
            >
              {value}
            </Text>
          ) : null}
          {right}
          {showChevron ? (
            <Ionicons
              name="chevron-forward"
              size={17}
              color={SETTINGS_UI.chevron}
            />
          ) : null}
        </View>
      ) : null}
    </>
  );

  if (onPress) {
    return (
      <ListRowTouchable
        style={[styles.row, disabled && styles.rowDisabled]}
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel || label}
      >
        {inner}
      </ListRowTouchable>
    );
  }

  return (
    <View
      style={[styles.row, disabled && styles.rowDisabled]}
      accessibilityLabel={accessibilityLabel}
    >
      {inner}
    </View>
  );
}

export const settingsLayout = themedStyles(() =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: SETTINGS_UI.bg,
    },
    contentWrap: {
      width: "100%",
      maxWidth: 680,
      alignSelf: "center",
    },
  }),
);

const styles = themedStyles(() =>
  StyleSheet.create({
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 10,
      backgroundColor: SETTINGS_UI.bg,
    },
    backBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: SETTINGS_UI.card,
      justifyContent: "center",
      alignItems: "center",
      shadowColor: "#000000",
      shadowOpacity: 0.06,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 1,
    },
    headerTitle: {
      flex: 1,
      fontSize: 21,
      fontWeight: "700",
      color: SETTINGS_UI.text,
    },
    headerRight: {
      flexShrink: 0,
    },
    card: {
      backgroundColor: SETTINGS_UI.card,
      marginHorizontal: 16,
      borderRadius: 24,
      overflow: "hidden",
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: SETTINGS_UI.divider,
    },
    sectionHeader: {
      fontSize: 13.5,
      fontWeight: "500",
      letterSpacing: 0.4,
      textTransform: "uppercase",
      color: SETTINGS_UI.secondary,
      paddingHorizontal: 30,
      marginTop: 22,
      marginBottom: 8,
    },
    sectionHeaderFirst: {
      marginTop: 12,
    },
    footnote: {
      fontSize: 13.5,
      lineHeight: 19,
      color: SETTINGS_UI.secondary,
      paddingHorizontal: 30,
      marginTop: 8,
      marginBottom: 6,
    },
    row: {
      minHeight: 56,
      paddingVertical: 13,
      paddingHorizontal: 18,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
    },
    rowDisabled: {
      opacity: 0.6,
    },
    iconTile: {
      width: 28,
      height: 28,
      justifyContent: "center",
      alignItems: "center",
    },
    boldIcon: {
      textShadowOffset: { width: 0.35, height: 0.35 },
      textShadowRadius: 0.45,
    },
    iconNodeWrap: {
      width: 28,
      height: 28,
      justifyContent: "center",
      alignItems: "center",
    },
    rowContent: {
      flex: 1,
    },
    rowLabel: {
      fontSize: 17,
      fontWeight: "400",
      color: SETTINGS_UI.text,
    },
    rowLabelDestructive: {
      color: SETTINGS_UI.danger,
    },
    rowSubtitle: {
      fontSize: 14,
      lineHeight: 19,
      color: SETTINGS_UI.secondary,
      marginTop: 2,
    },
    rowRight: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flexShrink: 0,
    },
    rowValue: {
      fontSize: 16,
      color: SETTINGS_UI.secondary,
      maxWidth: 160,
    },
    switchTrack: {
      width: 52,
      height: 30,
      borderRadius: 15,
      padding: 2,
      justifyContent: "center",
    },
    switchThumb: {
      width: 28,
      height: 26,
      borderRadius: 13,
      backgroundColor: "#FFFFFF",
      shadowColor: "#000000",
      shadowOpacity: 0.16,
      shadowRadius: 3,
      shadowOffset: { width: 0, height: 1 },
      elevation: 2,
    },
  }),
);

/** Keeps Android toggle switch thumbs crisp white in dark mode (outside themedStyles). */
const fixedSwitchStyles = StyleSheet.create({
  thumbWhite: {
    backgroundColor: "#FFFFFF",
  },
});
