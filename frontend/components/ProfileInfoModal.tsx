import { Ionicons } from "@expo/vector-icons";
import React from "react";
import {
  Dimensions,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAccessibility } from "../contexts/AccessibilityContext";
import { isValidPublicId } from "../utils/auth";
import { NAV_ICON } from "../utils/platformIcons";
import { btnBg, btnFg, tc, themedStyles } from "../utils/theme";
import CopyablePublicId from "./CopyablePublicId";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsDivider,
  SettingsFootnote,
  settingsLayout,
  SettingsRow,
} from "./SettingsGroupedUI";
import { SmoothBottomSheet } from "./SmoothPopup";
import FooterTransparentFade from "./FooterTransparentFade";
import WhatsAppAvatar, {
  getDisplayName,
  PhotoVerifiedBadge,
} from "./WhatsAppAvatar";

const { height: SCREEN_HEIGHT } = Dimensions.get("window");
const SHEET_HEIGHT = Math.round(SCREEN_HEIGHT * 0.92);

const INTEREST_EMOJIS: Record<string, string> = {
  Travel: "✈️",
  Music: "🎵",
  Fitness: "🏋️",
  Cooking: "🍳",
  Art: "🎨",
  Gaming: "🎮",
  Movies: "🎬",
  Photography: "📷",
  Reading: "📖",
  Dancing: "💃",
  Nature: "🍃",
  Coffee: "☕",
  Yoga: "🧘",
  Sports: "⚽",
  Pets: "🐾",
  Food: "🍕",
};

const GOAL_EMOJIS: Record<string, string> = {
  "Long-term relationship": "👩‍❤️‍👨",
  "Casual dating": "🥂",
  Friendship: "🤝",
  "Just vibes": "🤙",
  "See where it goes": "🧭",
  "Meaningful connection": "💖",
  "Chat & chill": "💬",
  "Friends first": "👫",
  Exploring: "🎒",
  "Open to possibilities": "🌟",
};

export type ProfileInfoData = {
  name?: string;
  publicId?: string;
  age?: number;
  photo?: string;
  gender?: string;
  height?: number | null;
  relationshipGoal?: string;
  showMeLabel?: string;
  distanceLabel?: string;
  interests?: string[];
  subscriptionBadge?: string | null;
  subscriptionExpiresAt?: string | null;
  photoVerified?: boolean;
};

type Props = {
  visible: boolean;
  onClose: () => void;
  info: ProfileInfoData;
  onEditPress?: () => void;
  /** Show Share next to ID (own profile). Off when viewing someone else. */
  showShareId?: boolean;
};

export default function ProfileInfoModal({
  visible,
  onClose,
  info,
  onEditPress,
  showShareId = true,
}: Props) {
  const insets = useSafeAreaInsets();
  const { isDark } = useAccessibility();
  const displayName = getDisplayName(info.name, info.publicId);
  const hasPhotoVerified = !!info.photoVerified;
  const interests = info.interests?.filter(Boolean) ?? [];
  const brandBg = tc("#6750A4", "bg");
  const dm = {
    sheetBg: isDark ? "#0F0F0F" : SETTINGS_UI.bg,
    cardBg: isDark ? "#1C1C1E" : SETTINGS_UI.card,
    cardBorder: isDark ? "rgba(255,255,255,0.06)" : "transparent",
    text: isDark ? "#F1F1F1" : SETTINGS_UI.text,
    secondary: isDark ? "#AAAAAA" : SETTINGS_UI.secondary,
    handle: isDark ? "#48484A" : SETTINGS_UI.chevron,
    chipBg: isDark ? "#2C2C2E" : SETTINGS_UI.bg,
    backBg: isDark ? "#212121" : SETTINGS_UI.card,
  };

  const rows = [
    {
      icon: "person" as const,
      color: "#9C27B0",
      title: "Gender",
      value: info.gender,
    },
    {
      icon: "resize" as const,
      color: "#FF9500",
      title: "Height",
      value: info.height ? `${info.height} cm` : undefined,
    },
    {
      icon: "heart" as const,
      color: "#FF4B6E",
      title: "Looking for",
      value: info.relationshipGoal
        ? `${GOAL_EMOJIS[info.relationshipGoal] || ""} ${info.relationshipGoal}`.trim()
        : undefined,
    },
    {
      icon: "people" as const,
      color: "#0A84FF",
      title: "Show me",
      value: info.showMeLabel,
    },
    {
      icon: "locate" as const,
      color: brandBg,
      title: "Discovery distance",
      value: info.distanceLabel,
    },
  ];

  const visibleRows = onEditPress
    ? rows
    : rows.filter((row) => row.value?.trim());

  return (
    <SmoothBottomSheet visible={visible} onClose={onClose}>
      <View style={[styles.sheet, { backgroundColor: dm.sheetBg }]}>
          <View style={styles.sheetHandleWrap}>
            <View
              style={[styles.sheetHandle, { backgroundColor: dm.handle }]}
            />
          </View>

          <View style={styles.header}>
            <TouchableOpacity
              style={[styles.backBtn, { backgroundColor: dm.backBg }]}
              onPress={onClose}
              hitSlop={8}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel="Close profile info"
            >
              <Ionicons name={NAV_ICON.back} size={22} color={dm.text} />
            </TouchableOpacity>
            <Text
              style={[styles.headerTitle, { color: dm.text }]}
              accessibilityRole="header"
            >
              Profile info
            </Text>
            <View style={styles.headerSpacer} />
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.scrollContent}
            bounces={false}
          >
            <View style={settingsLayout.contentWrap}>
              <View style={styles.hero}>
                <WhatsAppAvatar
                  photo={info.photo}
                  name={info.name}
                  publicId={info.publicId}
                  size={88}
                  badge={info.subscriptionBadge}
                  badgeExpiresAt={info.subscriptionExpiresAt}
                  photoVerified={hasPhotoVerified}
                />
                <View style={styles.nameRow}>
                  <Text style={[styles.heroName, { color: dm.text }]}>
                    {displayName}
                    {info.age ? `, ${info.age}` : ""}
                  </Text>
                  {hasPhotoVerified ? (
                    <PhotoVerifiedBadge avatarSize={52} inline />
                  ) : null}
                </View>
                {isValidPublicId(info.publicId) ? (
                  <CopyablePublicId
                    publicId={info.publicId}
                    name={displayName}
                    textStyle={{ ...styles.heroId, color: dm.secondary }}
                    showShare={showShareId}
                  />
                ) : null}
                <SettingsFootnote
                  style={[styles.heroHint, isDark && { color: dm.secondary }]}
                >
                  Profile details help others learn more about you on Luvstor.
                </SettingsFootnote>
              </View>

              {visibleRows.length > 0 ? (
                <SettingsCard
                  style={
                    isDark
                      ? {
                          backgroundColor: dm.cardBg,
                          borderWidth: StyleSheet.hairlineWidth,
                          borderColor: dm.cardBorder,
                        }
                      : undefined
                  }
                >
                  {visibleRows.map((row, index) => (
                    <React.Fragment key={row.title}>
                      {index > 0 ? <SettingsDivider inset="icon" /> : null}
                      <SettingsRow
                        icon={row.icon}
                        iconBg={row.color}
                        label={row.title}
                        value={row.value?.trim() || "Not set"}
                      />
                    </React.Fragment>
                  ))}
                </SettingsCard>
              ) : null}

              {interests.length > 0 ? (
                <SettingsCard
                  style={[
                    styles.interestsCard,
                    isDark && {
                      backgroundColor: dm.cardBg,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: dm.cardBorder,
                    },
                  ]}
                >
                  <View style={styles.interestsHeader}>
                    <View style={styles.interestsIcon}>
                      <Ionicons
                        name="sparkles-outline"
                        size={23}
                        color={dm.text}
                        style={{
                          textShadowColor: dm.text,
                          textShadowOffset: { width: 0.35, height: 0.35 },
                          textShadowRadius: 0.45,
                        }}
                      />
                    </View>
                    <Text style={[styles.interestsTitle, { color: dm.text }]}>
                      Interests
                    </Text>
                  </View>
                  <View style={styles.interestsWrap}>
                    {interests.map((interest) => (
                      <View
                        key={interest}
                        style={[
                          styles.interestChip,
                          { backgroundColor: dm.chipBg },
                        ]}
                      >
                        <Text style={[styles.interestText, { color: dm.text }]}>
                          {INTEREST_EMOJIS[interest] || "✨"} {interest}
                        </Text>
                      </View>
                    ))}
                  </View>
                </SettingsCard>
              ) : onEditPress ? (
                <SettingsCard
                  style={[
                    styles.interestsCard,
                    isDark && {
                      backgroundColor: dm.cardBg,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: dm.cardBorder,
                    },
                  ]}
                >
                  <View style={styles.interestsHeader}>
                    <View style={styles.interestsIcon}>
                      <Ionicons
                        name="sparkles-outline"
                        size={23}
                        color={dm.text}
                        style={{
                          textShadowColor: dm.text,
                          textShadowOffset: { width: 0.35, height: 0.35 },
                          textShadowRadius: 0.45,
                        }}
                      />
                    </View>
                    <Text style={[styles.interestsTitle, { color: dm.text }]}>
                      Interests
                    </Text>
                  </View>
                  <Text style={[styles.emptyValue, { color: dm.secondary }]}>
                    Not set
                  </Text>
                </SettingsCard>
              ) : null}
            </View>
          </ScrollView>

          {onEditPress ? (
            <View
              pointerEvents="box-none"
              style={[
                styles.footer,
                { paddingBottom: Math.max(insets.bottom, 16) },
              ]}
            >
              <FooterTransparentFade
                lightRgb="242, 242, 247"
                darkRgb="15, 15, 15"
                topExtend={24}
              />
              <View style={settingsLayout.contentWrap}>
                <TouchableOpacity
                  style={[
                    styles.editBtn,
                    isDark && { backgroundColor: "#FFFFFF" },
                  ]}
                  activeOpacity={0.85}
                  onPress={() => {
                    onClose();
                    onEditPress();
                  }}
                  accessibilityRole="button"
                >
                  <Text
                    style={[
                      styles.editBtnText,
                      isDark && { color: "#0F0F0F" },
                    ]}
                  >
                    Edit profile info
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <View style={{ height: Math.max(insets.bottom, 12) }} />
          )}
      </View>
    </SmoothBottomSheet>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0, 0, 0, 0.45)",
    },
    backdrop: {
      ...StyleSheet.absoluteFill,
    },
    sheet: {
      height: SHEET_HEIGHT,
      backgroundColor: SETTINGS_UI.bg,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      overflow: "hidden",
    },
    sheetHandleWrap: {
      alignItems: "center",
      paddingTop: 10,
      paddingBottom: 4,
    },
    sheetHandle: {
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: SETTINGS_UI.chevron,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    backBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: SETTINGS_UI.card,
      alignItems: "center",
      justifyContent: "center",
      shadowColor: "#000000",
      shadowOpacity: 0.06,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 1,
    },
    headerSpacer: {
      width: 40,
      height: 40,
    },
    headerTitle: {
      fontSize: 18,
      fontWeight: "700",
      color: SETTINGS_UI.text,
    },
    scrollContent: {
      paddingBottom: 24,
    },
    hero: {
      alignItems: "center",
      paddingHorizontal: 24,
      paddingTop: 18,
      paddingBottom: 16,
    },
    nameRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: 14,
    },
    heroName: {
      fontSize: 21,
      fontWeight: "700",
      color: SETTINGS_UI.text,
    },
    heroId: {
      marginTop: 4,
      fontSize: 13,
      color: SETTINGS_UI.secondary,
      fontWeight: "500",
    },
    heroHint: {
      marginTop: 10,
      marginBottom: 0,
      paddingHorizontal: 12,
      textAlign: "center",
    },
    interestsCard: {
      marginTop: 16,
      padding: 16,
    },
    interestsHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      marginBottom: 12,
    },
    interestsIcon: {
      width: 30,
      height: 30,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    interestsTitle: {
      fontSize: 16.5,
      fontWeight: "500",
      color: SETTINGS_UI.text,
    },
    interestsWrap: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    interestChip: {
      backgroundColor: SETTINGS_UI.bg,
      borderRadius: 16,
      borderWidth: 0,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    interestText: {
      fontSize: 13,
      color: SETTINGS_UI.text,
      fontWeight: "500",
    },
    emptyValue: {
      fontSize: 14,
      color: SETTINGS_UI.secondary,
    },
    footer: {
      position: "relative",
      paddingHorizontal: 16,
      paddingTop: 12,
      backgroundColor: "transparent",
    },
    editBtn: {
      minHeight: 50,
      borderRadius: 24,
      backgroundColor: btnBg(),
      alignItems: "center",
      justifyContent: "center",
    },
    editBtnText: {
      color: btnFg(),
      fontSize: 16,
      fontWeight: "600",
    },
  }),
);
