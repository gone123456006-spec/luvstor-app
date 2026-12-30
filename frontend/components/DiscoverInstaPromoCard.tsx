import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useResponsive } from "../hooks/useResponsive";
import * as Haptics from "../utils/haptics";
import { tc, themedStyles } from "../utils/theme";

export type InstaFeedPromo = {
  id: string;
  kind: "premium" | "ad";
  brand: string;
  subtitle: string;
  badge: string;
  headline: string;
  caption: string;
  ctaLabel: string;
  footerTag: string;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  gradient: [string, string, string];
  accent: string;
  ctaBarBgLight: string;
  ctaBarBgDark: string;
  perks: string[];
  chips: string[];
  route?: string;
  externalUrl?: string;
};

/**
 * Rotating catalog of native-style Unlock Premium Feature & Sponsored Ad cards.
 * Shown exclusively between profiles inside Insta Feed mode.
 */
export const INSTA_FEED_PROMOS: InstaFeedPromo[] = [
  {
    id: "premium-gold",
    kind: "premium",
    brand: "Luvstor Gold",
    subtitle: "Premium Feature",
    badge: "MOST POPULAR",
    headline: "Unlock Unlimited Likes\n& Profile Views",
    caption:
      "See who viewed your profile, send unlimited daily likes, and unlock all 50 extra Discover profiles.",
    ctaLabel: "Unlock Gold",
    footerTag: "No auto-debit",
    icon: "diamond",
    gradient: ["#3D2A00", "#8B6914", "#1A1200"],
    accent: "#F5D76E",
    ctaBarBgLight: "#FBF3D5",
    ctaBarBgDark: "#2A2310",
    perks: [
      "Unlimited daily likes & 12h chat sessions",
      "See everyone who viewed your profile",
      "50 extra Discover profiles included free",
    ],
    chips: ["Unlimited Likes", "Profile Views", "No Auto-Debit"],
    route: "/subscription?reason=likes_limit&focus=gold",
  },
  {
    id: "ad-discover-plus",
    kind: "ad",
    brand: "Discover Plus",
    subtitle: "Ad · Sponsored",
    badge: "₹49 / WEEK",
    headline: "Unlock 50 Extra\nProfiles Nearby",
    caption:
      "Get instant access to 50 extra Discover profiles and chat freely both ways for 7 full days.",
    ctaLabel: "Unlock for ₹49 / Week",
    footerTag: "Ad",
    icon: "people",
    gradient: ["#2A0E4F", "#5C2D91", "#140726"],
    accent: "#D8B4FE",
    ctaBarBgLight: "#EFE8F8",
    ctaBarBgDark: "#241933",
    perks: [
      "Browse & message all 50 extra profiles",
      "Included free with Gold, Platinum & Black",
      "Instant activation via Razorpay UPI",
    ],
    chips: ["50 Profiles", "7 Days Access", "₹49 / Week"],
    route: "/subscription?reason=discover_extra&focus=gold",
  },
  {
    id: "premium-platinum",
    kind: "premium",
    brand: "Luvstor Platinum",
    subtitle: "Premium Feature",
    badge: "UNLIMITED CHAT",
    headline: "Chat Freely Without\nTokens or Timers",
    caption:
      "Remove chat timers, enjoy priority Discover visibility, and get +25% bonus tokens on every pack.",
    ctaLabel: "Get Platinum",
    footerTag: "No auto-debit",
    icon: "sparkles",
    gradient: ["#1A242C", "#4A5A68", "#0A0F14"],
    accent: "#E2E8F0",
    ctaBarBgLight: "#EDF1F5",
    ctaBarBgDark: "#1E252C",
    perks: [
      "Unlimited chat — 0 tokens, no timers",
      "Priority boost in Discover feed",
      "350 monthly tokens & 4 daily spins",
    ],
    chips: ["0-Token Chat", "Discover Boost", "+25% Bonus"],
    route: "/subscription?reason=unlimited_chat&focus=platinum",
  },
  {
    id: "ad-rewards",
    kind: "ad",
    brand: "Luvstor Rewards",
    subtitle: "Ad · Sponsored",
    badge: "FREE TOKENS",
    headline: "Spin Daily & Win\nUp to 50 Free Tokens",
    caption:
      "Collect free tokens every day with Lucky Spin, Photo Verification (+30), and Refer & Earn (+50).",
    ctaLabel: "Claim Free Tokens",
    footerTag: "Ad",
    icon: "gift",
    gradient: ["#0B3B2E", "#128C7E", "#062018"],
    accent: "#81F4C8",
    ctaBarBgLight: "#E5F5EF",
    ctaBarBgDark: "#112922",
    perks: [
      "Daily Lucky Spin up to 50 tokens",
      "Photo Verification gives +30 tokens",
      "Invite friends for +50 bonus tokens",
    ],
    chips: ["Lucky Spin", "+30 Verify", "+50 Refer"],
    route: "/(tabs)/token",
  },
  {
    id: "ad-verified",
    kind: "ad",
    brand: "Photo Verification",
    subtitle: "Ad · Sponsored",
    badge: "TRUST BADGE",
    headline: "Get Verified &\nEarn 30 Free Tokens",
    caption:
      "Verified profiles get the blue trust tick, rank higher in Discover, and match faster.",
    ctaLabel: "Verify Now",
    footerTag: "Ad",
    icon: "shield-checkmark",
    gradient: ["#0C2C52", "#1D4ED8", "#07172B"],
    accent: "#93C5FD",
    ctaBarBgLight: "#E8F1FD",
    ctaBarBgDark: "#132238",
    perks: [
      "Blue verified tick next to your name",
      "Instant +30 free tokens on approval",
      "Boosted trust in Discover & Explore",
    ],
    chips: ["Blue Tick", "+30 Tokens", "Fast Review"],
    route: "/photo-verify",
  },
];

type Props = {
  promo: InstaFeedPromo;
  cardWidth: number;
  photoHeight: number;
  isWide: boolean;
  isDark: boolean;
  onAction: (promo: InstaFeedPromo) => void;
  onDismiss: (promoId: string) => void;
};

/**
 * Instagram-style Sponsored Ad & Unlock Premium Feature card interleaved
 * between user profiles in Insta Feed mode only.
 */
function DiscoverInstaPromoCard({
  promo,
  cardWidth,
  photoHeight,
  isWide,
  isDark,
  onAction,
  onDismiss,
}: Props) {
  const { rf } = useResponsive();

  const handlePress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onAction(promo);
  }, [onAction, promo]);

  const handleDismiss = useCallback(() => {
    void Haptics.selectionAsync();
    onDismiss(promo.id);
  }, [onDismiss, promo.id]);

  const ctaBarBg = isDark ? promo.ctaBarBgDark : promo.ctaBarBgLight;
  const ctaTextColor = isDark ? promo.accent : tc("#111111", "fg");

  return (
    <View style={[styles.card, isWide && styles.cardWide]}>
      <Pressable
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityLabel={`${promo.brand}: ${promo.ctaLabel}`}
        style={[
          styles.mediaFrame,
          { width: cardWidth, height: photoHeight },
          isWide && styles.mediaFrameWide,
        ]}
      >
        <LinearGradient
          colors={promo.gradient}
          locations={[0, 0.55, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />

        {/* Decorative subtle glow circles */}
        <View
          pointerEvents="none"
          style={[
            styles.glowOrbTop,
            { backgroundColor: promo.accent },
          ]}
        />
        <View
          pointerEvents="none"
          style={[
            styles.glowOrbBottom,
            { backgroundColor: promo.accent },
          ]}
        />

        {/* Top header bar matching DiscoverInstaCard */}
        <View style={styles.topOverlay}>
          <View style={styles.topLeft}>
            <View
              style={[
                styles.brandAvatar,
                { borderColor: promo.accent },
              ]}
            >
              <Ionicons name={promo.icon} size={18} color={promo.accent} />
            </View>
            <View style={styles.topTextWrap}>
              <View style={styles.topNameRow}>
                <Text
                  maxFontSizeMultiplier={1.2}
                  style={[styles.topName, { fontSize: rf(14.5) }]}
                  numberOfLines={1}
                >
                  {promo.brand}
                </Text>
                {promo.kind === "premium" ? (
                  <Ionicons
                    name="checkmark-circle"
                    size={15}
                    color={promo.accent}
                  />
                ) : null}
              </View>
              <Text
                maxFontSizeMultiplier={1.2}
                style={[styles.topSubtitle, { fontSize: rf(12) }]}
                numberOfLines={1}
              >
                {promo.subtitle}
              </Text>
            </View>
          </View>

          <View style={styles.topRight}>
            <Pressable
              onPress={handlePress}
              hitSlop={6}
              style={({ pressed }) => [
                styles.topPill,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.topPillText} numberOfLines={1}>
                {promo.kind === "premium" ? "Upgrade" : "Learn More"}
              </Text>
            </Pressable>
            <Pressable
              onPress={handleDismiss}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={`Hide ${promo.brand}`}
              style={({ pressed }) => [
                styles.dismissBtn,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="close" size={18} color="rgba(255,255,255,0.86)" />
            </Pressable>
          </View>
        </View>

        {/* Center hero copy + perks */}
        <View style={styles.heroBody} pointerEvents="none">
          <View
            style={[
              styles.heroBadge,
              { borderColor: promo.accent },
            ]}
          >
            <Ionicons name={promo.icon} size={12} color={promo.accent} />
            <Text style={[styles.heroBadgeText, { color: promo.accent }]}>
              {promo.badge}
            </Text>
          </View>

          <Text
            maxFontSizeMultiplier={1.2}
            style={[styles.heroHeadline, { fontSize: rf(27) }]}
          >
            {promo.headline}
          </Text>

          <View style={styles.perksList}>
            {promo.perks.map((perk) => (
              <View key={perk} style={styles.perkRow}>
                <Ionicons
                  name="checkmark-circle"
                  size={17}
                  color={promo.accent}
                />
                <Text
                  maxFontSizeMultiplier={1.2}
                  style={[styles.perkText, { fontSize: rf(14) }]}
                  numberOfLines={1}
                >
                  {perk}
                </Text>
              </View>
            ))}
          </View>
        </View>

        {/* Bottom-right translucent tag */}
        <View style={styles.footerTagPill} pointerEvents="none">
          <Text style={styles.footerTagText}>{promo.footerTag}</Text>
        </View>
      </Pressable>

      {/* Instagram Sponsored-style full-width CTA bar directly under visual */}
      <Pressable
        onPress={handlePress}
        accessibilityRole="button"
        style={({ pressed }) => [
          styles.ctaBar,
          { backgroundColor: ctaBarBg },
          isWide && styles.contentWide,
          pressed && styles.pressed,
        ]}
      >
        <Text
          maxFontSizeMultiplier={1.2}
          style={[styles.ctaBarText, { color: ctaTextColor, fontSize: rf(14.5) }]}
          numberOfLines={1}
        >
          {promo.ctaLabel}
        </Text>
        <Ionicons name="chevron-forward" size={18} color={ctaTextColor} />
      </Pressable>

      {/* Caption & 3 perk bubbles matching DiscoverInstaCard */}
      <Pressable
        onPress={handlePress}
        style={[styles.captionWrap, isWide && styles.contentWide]}
      >
        <Text
          maxFontSizeMultiplier={1.25}
          style={[styles.captionText, { fontSize: rf(14) }]}
          numberOfLines={2}
        >
          <Text style={styles.captionName}>{promo.brand}</Text>
          {`  ${promo.caption}`}
        </Text>

        <View style={styles.chipsRow}>
          {promo.chips.slice(0, 3).map((chip) => (
            <View key={chip} style={styles.perkChip}>
              <Text
                maxFontSizeMultiplier={1.2}
                style={[styles.perkChipText, { fontSize: rf(12) }]}
                numberOfLines={1}
              >
                {chip}
              </Text>
            </View>
          ))}
        </View>
      </Pressable>

      <View style={styles.cardDivider} />
    </View>
  );
}

export default React.memo(DiscoverInstaPromoCard);

const styles = themedStyles(() =>
  StyleSheet.create({
    card: {
      width: "100%",
      backgroundColor: tc("#FFFFFF", "bg"),
    },
    cardWide: {
      alignItems: "center",
      paddingTop: 12,
    },
    mediaFrame: {
      position: "relative",
      overflow: "hidden",
      justifyContent: "space-between",
    },
    mediaFrameWide: {
      borderRadius: 16,
    },
    glowOrbTop: {
      position: "absolute",
      top: -60,
      right: -50,
      width: 210,
      height: 210,
      borderRadius: 105,
      opacity: 0.14,
    },
    glowOrbBottom: {
      position: "absolute",
      bottom: -70,
      left: -60,
      width: 230,
      height: 230,
      borderRadius: 115,
      opacity: 0.12,
    },
    topOverlay: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingTop: 12,
      gap: 10,
    },
    topLeft: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minWidth: 0,
    },
    brandAvatar: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: "rgba(0,0,0,0.34)",
      borderWidth: 1.5,
      alignItems: "center",
      justifyContent: "center",
    },
    topTextWrap: {
      flex: 1,
      minWidth: 0,
    },
    topNameRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    topName: {
      color: "#FFFFFF",
      fontWeight: "700",
      flexShrink: 1,
    },
    topSubtitle: {
      color: "rgba(255,255,255,0.84)",
      fontWeight: "500",
      marginTop: 1,
    },
    topRight: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    topPill: {
      height: 30,
      paddingHorizontal: 12,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.82)",
      backgroundColor: "rgba(0,0,0,0.22)",
      alignItems: "center",
      justifyContent: "center",
    },
    topPillText: {
      color: "#FFFFFF",
      fontSize: 12.5,
      fontWeight: "700",
    },
    dismissBtn: {
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: "rgba(0,0,0,0.28)",
      alignItems: "center",
      justifyContent: "center",
    },
    heroBody: {
      paddingHorizontal: 22,
      paddingBottom: 28,
      justifyContent: "flex-end",
      flex: 1,
    },
    heroBadge: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      borderWidth: 1,
      backgroundColor: "rgba(0,0,0,0.28)",
      marginBottom: 14,
    },
    heroBadgeText: {
      fontSize: 11,
      fontWeight: "800",
      letterSpacing: 0.7,
    },
    heroHeadline: {
      color: "#FFFFFF",
      fontWeight: "800",
      lineHeight: 33,
      letterSpacing: -0.4,
      marginBottom: 16,
    },
    perksList: {
      gap: 9,
    },
    perkRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    perkText: {
      color: "rgba(255,255,255,0.92)",
      fontWeight: "600",
      flexShrink: 1,
    },
    footerTagPill: {
      position: "absolute",
      right: 12,
      bottom: 12,
      backgroundColor: "rgba(0,0,0,0.52)",
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
    },
    footerTagText: {
      color: "#FFFFFF",
      fontSize: 11,
      fontWeight: "600",
    },
    ctaBar: {
      width: "100%",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    ctaBarText: {
      fontWeight: "700",
      letterSpacing: 0.1,
    },
    contentWide: {
      maxWidth: 520,
      paddingHorizontal: 12,
    },
    captionWrap: {
      width: "100%",
      paddingHorizontal: 14,
      paddingTop: 10,
      paddingBottom: 14,
      gap: 5,
    },
    captionText: {
      color: tc("#000000", "fg"),
      lineHeight: 19,
    },
    captionName: {
      fontWeight: "700",
      color: tc("#000000", "fg"),
    },
    chipsRow: {
      flexDirection: "row",
      flexWrap: "nowrap",
      alignItems: "center",
      gap: 6,
      marginTop: 3,
    },
    perkChip: {
      flexShrink: 1,
      backgroundColor: tc("#F2F2F7", "bg"),
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tc("#E5E5EA", "line"),
    },
    perkChipText: {
      color: tc("#111111", "fg"),
      fontWeight: "600",
    },
    pressed: {
      opacity: 0.72,
    },
    cardDivider: {
      width: "100%",
      height: StyleSheet.hairlineWidth,
      backgroundColor: tc("#E5E5EA", "line"),
    },
  }),
);
