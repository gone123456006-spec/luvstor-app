import React, { useCallback, useEffect, useRef } from "react";
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { getSheetBottomPadding } from "../utils/navigation";
import { useStableBottomInset } from "../hooks/useStableBottomInset";
import { themedPalette, themedStyles } from "../utils/theme";

/** iOS grouped-card action sheet tokens */
const C = themedPalette({
  accent: "#6750A4",
  danger: "#FF3B30",
  title: "#000000",
  message: "#8E8E93",
  divider: "#E5E5EA",
  sheet: "#F2F2F7",
  card: "#FFFFFF",
  backdrop: "rgba(0, 0, 0, 0.45)",
});

type Props = {
  visible: boolean;
  /** Red warning line in the sheet header */
  alertText?: string;
  message: string;
  buttonText?: string;
  loading?: boolean;
  disabled?: boolean;
  onTransfer: () => void;
  onDismiss?: () => void;
};

/** iOS-style bottom action sheet for device transfer. */
export default function DeviceTransferModal({
  visible,
  alertText = "Already logged in on another device",
  message,
  buttonText = "Transfer Device",
  loading = false,
  disabled = false,
  onTransfer,
  onDismiss,
}: Props) {
  const stableBottom = useStableBottomInset();
  const opacity = useRef(new Animated.Value(0)).current;
  const slide = useRef(new Animated.Value(48)).current;

  const animateIn = useCallback(() => {
    opacity.setValue(0);
    slide.setValue(48);
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 220,
        useNativeDriver: true,
      }),
      Animated.spring(slide, {
        toValue: 0,
        friction: 9,
        tension: 80,
        useNativeDriver: true,
      }),
    ]).start();
  }, [opacity, slide]);

  useEffect(() => {
    if (visible) animateIn();
  }, [visible, animateIn]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onDismiss?.();
      return true;
    });
    return () => sub.remove();
  }, [visible, onDismiss]);

  if (!visible) return null;

  const sheetBottomPad = getSheetBottomPadding(stableBottom);

  return (
    <View style={styles.host} pointerEvents="box-none">
      <Animated.View style={[styles.dim, { opacity }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onDismiss} />
      </Animated.View>

      <Animated.View
        style={[
          styles.sheetWrap,
          {
            paddingBottom: sheetBottomPad,
            opacity,
            transform: [{ translateY: slide }],
          },
        ]}
        pointerEvents="box-none"
      >
        <View style={styles.sheetCard}>
          <View style={styles.sheetHeader}>
            {!!alertText && <Text style={styles.alertText}>{alertText}</Text>}
            <Text style={styles.sheetMessage}>{message}</Text>
          </View>

          <View style={styles.dividerH} />
          <TouchableOpacity
            activeOpacity={0.55}
            onPress={onTransfer}
            disabled={disabled || loading}
            style={[
              styles.sheetBtn,
              (disabled || loading) && styles.sheetBtnDisabled,
            ]}
          >
            {loading ? (
              <ActivityIndicator color={C.accent} size="small" />
            ) : (
              <Text
                style={[
                  styles.sheetBtnText,
                  disabled && styles.sheetBtnTextDisabled,
                ]}
              >
                {buttonText}
              </Text>
            )}
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          activeOpacity={0.55}
          onPress={onDismiss}
          disabled={loading}
          style={styles.sheetCancel}
        >
          <Text style={styles.sheetCancelText}>Cancel</Text>
        </TouchableOpacity>
      </Animated.View>
    </View>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
  host: {
    ...StyleSheet.absoluteFill,
    zIndex: 10000,
    elevation: 10000,
  },
  dim: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: C.backdrop,
  },
  sheetWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    width: "100%",
    maxWidth: 540,
    alignSelf: "center",
    paddingHorizontal: 14,
    gap: 10,
  },
  sheetCard: {
    backgroundColor: C.card,
    borderRadius: 24,
    overflow: "hidden",
  },
  sheetHeader: {
    paddingTop: 20,
    paddingBottom: 16,
    paddingHorizontal: 20,
    alignItems: "center",
  },
  alertText: {
    fontSize: 14,
    fontWeight: "700",
    color: C.danger,
    textAlign: "center",
    marginBottom: 6,
  },
  sheetMessage: {
    fontSize: 13.5,
    lineHeight: 19,
    color: C.message,
    textAlign: "center",
  },
  dividerH: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: C.divider,
  },
  sheetBtn: {
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    backgroundColor: C.card,
  },
  sheetBtnDisabled: {
    opacity: 0.5,
  },
  sheetBtnText: {
    fontSize: 16.5,
    fontWeight: "600",
    color: C.accent,
  },
  sheetBtnTextDisabled: {
    color: "#8E8E93",
  },
  sheetCancel: {
    minHeight: 54,
    borderRadius: 24,
    backgroundColor: C.card,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetCancelText: {
    fontSize: 16.5,
    fontWeight: "600",
    color: C.title,
  },
}),
);
