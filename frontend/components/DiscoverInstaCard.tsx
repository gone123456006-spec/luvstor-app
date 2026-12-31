import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useResponsive } from "../hooks/useResponsive";
import * as Haptics from "../utils/haptics";
import { mediaIdentity } from "../utils/media";
import type { NearbyUser } from "../utils/nearby";
import { tc, themedStyles } from "../utils/theme";
import { sharePublicProfile } from "./CopyablePublicId";
import MediaImage from "./MediaImage";
import WhatsAppAvatar, { getDisplayName } from "./WhatsAppAvatar";

const MAX_DOTS = 6;

type Props = {
  item: NearbyUser;
  cardWidth: number;
  photoHeight: number;
  isWide: boolean;
  liked: boolean;
  areFriends: boolean;
  theyLiked?: boolean;
  feedTab?: "nearby" | "for_you";
  liking: boolean;
  onOpenProfile: (item: NearbyUser) => void;
  onToggleLike: (item: NearbyUser) => void;
  onOpenChat: (item: NearbyUser) => void;
};

/**
 * Instagram-style post card matching the reference layout using Luvstor's
 * real user data (avatar, name, age, bio, interests, goal, distance, status)
 * and existing profile / like / chat / share callbacks.
 */
function DiscoverInstaCard({
  item,
  cardWidth,
  photoHeight,
  isWide,
  liked,
  areFriends,
  theyLiked = false,
  feedTab = "nearby",
  liking,
  onOpenProfile,
  onToggleLike,
  onOpenChat,
}: Props) {
  const { rf } = useResponsive();
  const [activeIndex, setActiveIndex] = useState(0);
  const carouselRef = useRef<any>(null);

  // Deduplicate DP + post photos by stable media identity so images never repeat or bleed
  const slides = useMemo(() => {
    const raw = [item.photo, ...(Array.isArray(item.photos) ? item.photos : [])];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const uri of raw) {
      const clean = String(uri || "").trim();
      if (!clean) continue;
      const key = mediaIdentity(clean) || clean;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
    return out;
  }, [item.photo, item.photos]);

  useEffect(() => {
    setActiveIndex(0);
    try {
      carouselRef.current?.scrollTo({ x: 0, animated: false });
    } catch {
      /* ignore */
    }
  }, [item.id]);

  const onMomentumEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (cardWidth <= 0) return;
      const offsetX = e.nativeEvent.contentOffset.x;
      const next = Math.max(
        0,
        Math.min(slides.length - 1, Math.round(offsetX / cardWidth)),
      );
      setActiveIndex(next);
    },
    [cardWidth, slides.length],
  );

  const displayName =
    getDisplayName(item.name, item.publicId) || item.name || "User";
  const hasDistance =
    item.source === "nearby" && !!item.distanceKm && item.distanceKm !== "?";

  const headerSubtitle = areFriends
    ? "Friends"
    : theyLiked && !liked
      ? "Liked you"
      : item.isOnline
        ? "Active now"
        : hasDistance
          ? `${item.distanceKm} km away`
          : feedTab === "for_you"
            ? "Suggested for you"
            : "Nearby";

  const bioText = item.bio?.trim() || "";
  const interestChips = useMemo(() => {
    if (!Array.isArray(item.interests) || !item.interests.length) return [];
    return item.interests
      .map((tag) => String(tag || "").trim())
      .filter(Boolean)
      .slice(0, 3);
  }, [item.interests]);

  const goalText = item.relationshipGoal?.trim() || "";
  const metaParts = useMemo(() => {
    const parts: string[] = [];
    if (hasDistance) parts.push(`${item.distanceKm} km`);
    if (item.photoVerified) parts.push("Photo verified");
    if (item.isOnline && headerSubtitle !== "Active now") {
      parts.push("Active now");
    }
    return parts;
  }, [
    hasDistance,
    item.distanceKm,
    item.photoVerified,
    item.isOnline,
    headerSubtitle,
  ]);

  const dotCount = Math.min(slides.length, MAX_DOTS);
  const activeDot =
    slides.length > MAX_DOTS
      ? Math.min(
          MAX_DOTS - 1,
          Math.round((activeIndex / (slides.length - 1)) * (MAX_DOTS - 1)),
        )
      : activeIndex;

  const isLikedOrFriends = areFriends || liked;
  const actionLabel = areFriends ? "Friends" : liked ? "Liked" : "Like";
  const fgColor = tc("#000000", "fg");
  const iconStroke = {
    textShadowColor: fgColor,
    textShadowOffset: { width: 0.3, height: 0.3 },
    textShadowRadius: 0.4,
  };

  const handleOpenProfile = useCallback(() => {
    onOpenProfile(item);
  }, [onOpenProfile, item]);

  const handleLikePress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onToggleLike(item);
  }, [onToggleLike, item]);

  const handleMessagePress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onOpenChat(item);
  }, [onOpenChat, item]);

  const handleSharePress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (item.publicId) {
      void sharePublicProfile({ publicId: item.publicId, name: displayName });
    } else {
      onOpenChat(item);
    }
  }, [item, displayName, onOpenChat]);

  return (
    <View style={[styles.card, isWide && styles.cardWide]}>
      {/* Full-bleed swipeable media frame */}
      <View
        style={[
          styles.mediaFrame,
          { width: cardWidth, height: photoHeight },
          isWide && styles.mediaFrameWide,
        ]}
      >
        {slides.length === 1 ? (
          <Pressable
            onPress={handleOpenProfile}
            style={{ width: cardWidth, height: photoHeight }}
            accessibilityRole="button"
            accessibilityLabel={`Open ${displayName}'s profile`}
          >
            <MediaImage
              uri={slides[0]}
              style={{ width: cardWidth, height: photoHeight }}
              contentFit="cover"
              recyclingKey={`insta-${item.id}-0`}
            />
          </Pressable>
        ) : slides.length > 1 ? (
          <ScrollView
            ref={carouselRef}
            horizontal
            pagingEnabled
            nestedScrollEnabled
            directionalLockEnabled
            bounces={false}
            overScrollMode="never"
            decelerationRate="fast"
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={32}
            onMomentumScrollEnd={onMomentumEnd}
          >
            {slides.map((uri, idx) => (
              <Pressable
                key={`${item.id}-${idx}-${mediaIdentity(uri) || uri}`}
                onPress={handleOpenProfile}
                style={{ width: cardWidth, height: photoHeight }}
                accessibilityRole="button"
                accessibilityLabel={`Open ${displayName}'s profile`}
              >
                <MediaImage
                  uri={uri}
                  style={{ width: cardWidth, height: photoHeight }}
                  contentFit="cover"
                  recyclingKey={`insta-${item.id}-${idx}`}
                />
              </Pressable>
            ))}
          </ScrollView>
        ) : (
          <Pressable
            onPress={handleOpenProfile}
            style={[styles.placeholder, { width: cardWidth, height: photoHeight }]}
            accessibilityRole="button"
            accessibilityLabel={`Open ${displayName}'s profile`}
          >
            <WhatsAppAvatar
              photo={item.photo}
              name={item.name}
              publicId={item.publicId}
              gender={item.gender}
              size={112}
              online={!!item.isOnline}
            />
          </Pressable>
        )}

        {/* Top overlay bar (exact Instagram post header) */}
        <LinearGradient
          colors={["rgba(0,0,0,0.56)", "rgba(0,0,0,0.22)", "rgba(0,0,0,0)"]}
          locations={[0, 0.55, 1]}
          style={styles.topOverlay}
          pointerEvents="box-none"
        >
          <Pressable
            onPress={handleOpenProfile}
            style={styles.topLeft}
            accessibilityRole="button"
            accessibilityLabel={`Open ${displayName}'s profile`}
          >
            <WhatsAppAvatar
              photo={item.photo}
              name={item.name}
              publicId={item.publicId}
              gender={item.gender}
              size={34}
              online={!!item.isOnline}
            />
            <View style={styles.topTextWrap}>
              <View style={styles.topNameRow}>
                <Text
                  maxFontSizeMultiplier={1.2}
                  style={[styles.topName, { fontSize: rf(14.5) }]}
                  numberOfLines={1}
                >
                  {displayName}
                  {item.age ? `, ${item.age}` : ""}
                </Text>
                {item.photoVerified ? (
                  <Ionicons
                    name="checkmark-circle"
                    size={15}
                    color="#1D9BF0"
                    style={styles.verifiedIcon}
                  />
                ) : null}
              </View>
              <Text
                maxFontSizeMultiplier={1.2}
                style={[styles.topSubtitle, { fontSize: rf(12) }]}
                numberOfLines={1}
              >
                {headerSubtitle}
              </Text>
            </View>
          </Pressable>

          <View style={styles.topRight}>
            <Pressable
              onPress={handleMessagePress}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={`Message ${displayName}`}
              style={({ pressed }) => [
                styles.followPill,
                pressed && styles.btnPressed,
              ]}
            >
              <Text
                maxFontSizeMultiplier={1.15}
                style={styles.followPillText}
                numberOfLines={1}
              >
                Message
              </Text>
            </Pressable>
          </View>
        </LinearGradient>

        {/* Bottom-left slide counter badge */}
        {slides.length > 1 ? (
          <View style={styles.counterBadge} pointerEvents="none">
            <Text style={styles.counterBadgeText}>
              {activeIndex + 1}/{slides.length}
            </Text>
          </View>
        ) : null}

        {/* Bottom-right translucent relationship goal pill */}
        {goalText ? (
          <View style={styles.goalBadge} pointerEvents="none">
            <Text
              maxFontSizeMultiplier={1.15}
              style={styles.goalBadgeText}
              numberOfLines={1}
            >
              {goalText}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Instagram action icon row */}
      <View style={[styles.igBar, isWide && styles.contentWide]}>
        <View style={styles.igLeft}>
          <Pressable
            onPress={handleLikePress}
            disabled={liking}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            style={({ pressed }) => [
              styles.igIconBtn,
              pressed && styles.btnPressed,
            ]}
          >
            {liking ? (
              <ActivityIndicator
                size="small"
                color={isLikedOrFriends ? "#FF3040" : fgColor}
              />
            ) : (
              <Ionicons
                name={isLikedOrFriends ? "heart" : "heart-outline"}
                size={25}
                color={isLikedOrFriends ? "#FF3040" : fgColor}
                style={isLikedOrFriends ? undefined : iconStroke}
              />
            )}
          </Pressable>

          <Pressable
            onPress={handleMessagePress}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Message ${displayName}`}
            style={({ pressed }) => [
              styles.igIconBtn,
              pressed && styles.btnPressed,
            ]}
          >
            <Ionicons
              name="chatbubble-outline"
              size={22}
              color={fgColor}
              style={iconStroke}
            />
          </Pressable>

          <Pressable
            onPress={handleSharePress}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Share ${displayName}'s profile`}
            style={({ pressed }) => [
              styles.igIconBtn,
              pressed && styles.btnPressed,
            ]}
          >
            <Ionicons
              name="paper-plane-outline"
              size={22}
              color={fgColor}
              style={iconStroke}
            />
          </Pressable>
        </View>

        <View style={styles.igCenter} pointerEvents="none">
          {dotCount > 1 ? (
            <View style={styles.dotsRow}>
              {Array.from({ length: dotCount }).map((_, idx) => {
                const active = idx === activeDot;
                return (
                  <View
                    key={idx}
                    style={[
                      styles.dot,
                      active ? styles.dotActive : styles.dotInactive,
                    ]}
                  />
                );
              })}
            </View>
          ) : null}
        </View>

        <View style={styles.igRight} />
      </View>

      {/* Instagram caption, meta & 3 interest bubbles */}
      <Pressable
        onPress={handleOpenProfile}
        style={[styles.captionWrap, isWide && styles.contentWide]}
      >
        <Text
          maxFontSizeMultiplier={1.25}
          style={[styles.captionText, { fontSize: rf(14) }]}
          numberOfLines={bioText ? 2 : 1}
        >
          <Text style={styles.captionName}>{displayName}</Text>
          {bioText ? `  ${bioText}` : ""}
        </Text>

        {metaParts.length > 0 ? (
          <Text
            maxFontSizeMultiplier={1.2}
            style={[styles.metaText, { fontSize: rf(12) }]}
            numberOfLines={1}
          >
            {metaParts.join(" · ")}
          </Text>
        ) : null}

        {interestChips.length > 0 ? (
          <View style={styles.chipsRow}>
            {interestChips.map((chip, idx) => (
              <View key={`${chip}-${idx}`} style={styles.interestChip}>
                <Text
                  maxFontSizeMultiplier={1.2}
                  style={[styles.interestChipText, { fontSize: rf(12) }]}
                  numberOfLines={1}
                >
                  {chip}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </Pressable>

      <View style={styles.cardDivider} />
    </View>
  );
}

export default React.memo(DiscoverInstaCard);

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
      backgroundColor: tc("#EFEFEF", "bg"),
    },
    mediaFrameWide: {
      borderRadius: 16,
    },
    placeholder: {
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: tc("#EAEAEA", "bg"),
    },
    topOverlay: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingTop: 11,
      paddingBottom: 26,
      gap: 10,
    },
    topLeft: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minWidth: 0,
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
      letterSpacing: -0.1,
      flexShrink: 1,
      textShadowColor: "rgba(0,0,0,0.45)",
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 3,
    },
    verifiedIcon: {
      marginTop: 1,
    },
    topSubtitle: {
      color: "rgba(255,255,255,0.9)",
      fontWeight: "500",
      marginTop: 1,
      textShadowColor: "rgba(0,0,0,0.45)",
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 2,
    },
    topRight: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    followPill: {
      minWidth: 66,
      height: 30,
      paddingHorizontal: 14,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.85)",
      backgroundColor: "rgba(0,0,0,0.22)",
      alignItems: "center",
      justifyContent: "center",
    },
    followPillActive: {
      backgroundColor: "rgba(255,255,255,0.24)",
    },
    followPillText: {
      color: "#FFFFFF",
      fontSize: 13,
      fontWeight: "700",
    },
    moreBtn: {
      padding: 2,
      alignItems: "center",
      justifyContent: "center",
    },
    counterBadge: {
      position: "absolute",
      left: 12,
      bottom: 12,
      backgroundColor: "rgba(0,0,0,0.56)",
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
    },
    counterBadgeText: {
      color: "#FFFFFF",
      fontSize: 11.5,
      fontWeight: "700",
    },
    goalBadge: {
      position: "absolute",
      right: 12,
      bottom: 12,
      maxWidth: "68%",
      backgroundColor: "rgba(0,0,0,0.56)",
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
    },
    goalBadgeText: {
      color: "#FFFFFF",
      fontSize: 11.5,
      fontWeight: "600",
      letterSpacing: 0.1,
    },
    igBar: {
      width: "100%",
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 14,
      paddingTop: 11,
      paddingBottom: 7,
    },
    contentWide: {
      maxWidth: 520,
      paddingHorizontal: 4,
    },
    igLeft: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 18,
    },
    igIconBtn: {
      paddingVertical: 2,
      paddingHorizontal: 1,
    },
    igCenter: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    igRight: {
      flex: 1,
    },
    dotsRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
    },
    dot: {
      borderRadius: 999,
    },
    dotActive: {
      width: 6,
      height: 6,
      backgroundColor: tc("#000000", "fg"),
    },
    dotInactive: {
      width: 5,
      height: 5,
      backgroundColor: tc("#C7C7CC", "line"),
    },
    captionWrap: {
      width: "100%",
      paddingHorizontal: 14,
      paddingBottom: 14,
      gap: 3,
    },
    captionText: {
      color: tc("#000000", "fg"),
      lineHeight: 19,
    },
    captionName: {
      fontWeight: "700",
      color: tc("#000000", "fg"),
    },
    metaText: {
      color: tc("#8E8E93", "fg"),
      fontWeight: "400",
      marginTop: 1,
    },
    chipsRow: {
      flexDirection: "row",
      flexWrap: "nowrap",
      alignItems: "center",
      gap: 6,
      marginTop: 5,
    },
    interestChip: {
      flexShrink: 1,
      backgroundColor: tc("#F2F2F7", "bg"),
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tc("#E5E5EA", "line"),
    },
    interestChipText: {
      color: tc("#111111", "fg"),
      fontWeight: "600",
    },
    btnPressed: {
      opacity: 0.72,
    },
    cardDivider: {
      width: "100%",
      height: StyleSheet.hairlineWidth,
      backgroundColor: tc("#E5E5EA", "line"),
    },
  }),
);
