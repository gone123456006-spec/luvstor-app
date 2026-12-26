import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";

import { MAX_PROFILE_GALLERY } from "../constants/profile";
import MediaImage from "./MediaImage";
import { tc, themedPalette, themedStyles } from "../utils/theme";

const GRID_COLS = 3;
const GRID_GAP = 8;
const GRID_PAD = 12;
const GRID_RADIUS = 16;

const IG = themedPalette({
  bg: "#FFFFFF",
  text: "#000000",
  secondary: "#8E8E93",
  border: "#E5E5EA",
  chipBg: "#F2F2F7",
  softPurple: "#EFE8F8",
  primary: "#6750A4",
});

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

export type ProfileInstagramSectionProps = {
  bio?: string;
  bioFallback?: string;
  relationshipGoal?: string;
  interests?: string[];
  gallery: string[];
  maxSlots?: number;
  onPhotoPress: (index: number) => void;
  onPhotoLongPress?: (index: number) => void;
  /** Own profile: manage empty slots with add / locked states */
  manageGallery?: boolean;
  gallerySlotBusy?: number | null;
  onEditPress?: () => void;
  editHint?: string;
  /** Opens dedicated profile info page */
  onInfoPress?: () => void;
};

export default function ProfileInstagramSection({
  bio,
  bioFallback = "Hey there! I am using Luvstor",
  relationshipGoal,
  interests = [],
  gallery,
  maxSlots = MAX_PROFILE_GALLERY,
  onPhotoPress,
  onPhotoLongPress,
  manageGallery = false,
  gallerySlotBusy = null,
  onEditPress,
  editHint,
  onInfoPress,
}: ProfileInstagramSectionProps) {
  const { width: winW } = useWindowDimensions();
  const [containerW, setContainerW] = useState(0);
  const effectiveW = containerW > 0 ? containerW : Math.min(winW, 680);
  const cellSize = Math.max(
    64,
    Math.floor(
      (effectiveW - GRID_PAD * 2 - GRID_GAP * (GRID_COLS - 1)) / GRID_COLS,
    ),
  );
  const cellDim = { width: cellSize, height: cellSize };

  const bioText = bio?.trim() || bioFallback;
  const slots = Array.from({ length: maxSlots }, (_, i) => gallery[i] || "");
  const filledCount = gallery.filter(Boolean).length;
  const visibleInterests = interests.slice(0, 3);
  const lookingForLabel = relationshipGoal?.trim()
    ? `${GOAL_EMOJIS[relationshipGoal] || ""} ${relationshipGoal}`.trim()
    : "";

  return (
    <View
      style={styles.root}
      onLayout={(e) => {
        const nextW = Math.round(e.nativeEvent.layout.width);
        if (nextW > 0 && nextW !== containerW) setContainerW(nextW);
      }}
    >
      {lookingForLabel ? (
        <View style={styles.lookingForBlock}>
          <View style={styles.lookingForChip}>
            <Text style={styles.lookingForValue}>{lookingForLabel}</Text>
          </View>
        </View>
      ) : null}

      {/* About — bio only */}
      <TouchableOpacity
        style={styles.bioBlock}
        activeOpacity={onEditPress ? 0.7 : 1}
        onPress={onEditPress}
        disabled={!onEditPress}
      >
        <Text style={styles.bioText}>{bioText}</Text>
        {editHint ? <Text style={styles.editHint}>{editHint}</Text> : null}
      </TouchableOpacity>

      {visibleInterests.length > 0 || onInfoPress ? (
        <View style={styles.interestsRow}>
          <View style={styles.interestsChips}>
            {visibleInterests.map((interest) => (
              <View key={interest} style={styles.interestChip}>
                <Text
                  style={styles.interestText}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {INTEREST_EMOJIS[interest] || "✨"} {interest}
                </Text>
              </View>
            ))}
          </View>
          {onInfoPress ? (
            <TouchableOpacity
              style={styles.infoBtn}
              activeOpacity={0.7}
              onPress={onInfoPress}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Profile info"
            >
              <Ionicons
                name="information-circle-outline"
                size={19}
                color={tc("#6750A4", "fg")}
              />
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      {/* Posts header bar */}
      <View style={styles.tabBar}>
        <Text style={styles.postCount}>
          {filledCount} {filledCount === 1 ? "post" : "posts"}
        </Text>
      </View>

      {/* 3-column photo grid */}
      <View style={styles.grid}>
        {manageGallery
          ? slots.map((uri, index) => {
              const busy = gallerySlotBusy === index;
              const canAdd = !uri && index === filledCount;
              const locked = !uri && index > filledCount;

              if (locked) {
                return (
                  <View
                    key={`ig-slot-${index}`}
                    style={[styles.gridCell, cellDim]}
                  >
                    <View style={[styles.gridEmpty, styles.gridEmptyLocked]}>
                      <Ionicons
                        name="lock-closed"
                        size={20}
                        color={IG.secondary}
                      />
                    </View>
                  </View>
                );
              }

              if (!uri && canAdd) {
                return (
                  <TouchableOpacity
                    key={`ig-slot-${index}`}
                    style={[styles.gridCell, cellDim]}
                    activeOpacity={0.85}
                    onPress={() => onPhotoPress(index)}
                  >
                    <View style={styles.gridEmpty}>
                      <View style={styles.plus}>
                        <View style={styles.plusBarH} />
                        <View style={styles.plusBarV} />
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              }

              if (!uri) return null;

              return (
                <TouchableOpacity
                  key={`ig-slot-${index}`}
                  style={[styles.gridCell, cellDim]}
                  activeOpacity={0.85}
                  disabled={busy}
                  onPress={() => onPhotoPress(index)}
                  onLongPress={
                    onPhotoLongPress ? () => onPhotoLongPress(index) : undefined
                  }
                  delayLongPress={350}
                >
                  <MediaImage
                    uri={uri}
                    style={styles.gridImage}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                    recyclingKey={`ig-manage-${index}`}
                  />
                  {busy ? (
                    <View style={styles.gridBusy}>
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    </View>
                  ) : null}
                </TouchableOpacity>
              );
            })
          : gallery.map((uri, index) =>
              uri ? (
                <TouchableOpacity
                  key={`ig-photo-${index}-${uri}`}
                  style={[styles.gridCell, cellDim]}
                  activeOpacity={0.85}
                  onPress={() => onPhotoPress(index)}
                >
                  <MediaImage
                    uri={uri}
                    style={styles.gridImage}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                    recyclingKey={`ig-photo-${index}-${uri}`}
                  />
                </TouchableOpacity>
              ) : null,
            )}
      </View>
    </View>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    root: {
      backgroundColor: IG.bg,
    },
    lookingForBlock: {
      paddingHorizontal: 18,
      paddingTop: 16,
      paddingBottom: 4,
    },
    lookingForChip: {
      alignSelf: "flex-start",
      backgroundColor: IG.softPurple,
      borderRadius: 14,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    lookingForValue: {
      fontSize: 13.5,
      fontWeight: "600",
      color: IG.primary,
      lineHeight: 17,
    },
    bioBlock: {
      paddingHorizontal: 18,
      paddingTop: 8,
      paddingBottom: 12,
    },
    bioText: {
      fontSize: 16,
      lineHeight: 23,
      color: IG.text,
      fontWeight: "400",
    },
    editHint: {
      marginTop: 6,
      fontSize: 12,
      color: IG.secondary,
    },
    interestsRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 18,
      paddingBottom: 14,
      gap: 8,
    },
    interestsChips: {
      flex: 1,
      flexDirection: "row",
      alignItems: "stretch",
      gap: 6,
      minWidth: 0,
    },
    interestChip: {
      flex: 1,
      minWidth: 0,
      backgroundColor: IG.chipBg,
      borderRadius: 16,
      borderWidth: 0,
      paddingHorizontal: 8,
      paddingVertical: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    interestText: {
      fontSize: 13,
      lineHeight: 16,
      color: IG.text,
      fontWeight: "500",
      textAlign: "center",
      width: "100%",
    },
    infoBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: IG.softPurple,
      borderWidth: 0,
      flexShrink: 0,
    },
    tabBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-end",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: IG.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: IG.border,
      paddingVertical: 10,
      paddingHorizontal: 18,
    },
    postCount: {
      fontSize: 14,
      color: IG.secondary,
      fontWeight: "500",
    },
    grid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: GRID_GAP,
      paddingHorizontal: GRID_PAD,
      paddingTop: GRID_PAD,
      paddingBottom: 14,
    },
    gridCell: {
      borderRadius: GRID_RADIUS,
      backgroundColor: IG.chipBg,
      overflow: "hidden",
    },
    gridImage: {
      width: "100%",
      height: "100%",
      // Android doesn't always clip images to the parent's radius
      borderRadius: GRID_RADIUS,
    },
    gridEmpty: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: IG.chipBg,
    },
    plus: {
      width: 26,
      height: 26,
      alignItems: "center",
      justifyContent: "center",
    },
    plusBarH: {
      position: "absolute",
      width: 24,
      height: 3.5,
      borderRadius: 2,
      backgroundColor: tc("#6750A4", "fg"),
    },
    plusBarV: {
      position: "absolute",
      width: 3.5,
      height: 24,
      borderRadius: 2,
      backgroundColor: tc("#6750A4", "fg"),
    },
    gridEmptyLocked: {
      backgroundColor: IG.chipBg,
      opacity: 0.72,
    },
    gridBusy: {
      ...StyleSheet.absoluteFill,
      backgroundColor: "rgba(0,0,0,0.35)",
      alignItems: "center",
      justifyContent: "center",
    },
  }),
);
