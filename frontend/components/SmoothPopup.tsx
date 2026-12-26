import React, { useEffect, useRef, useState } from "react";
import {
  Animated,
  BackHandler,
  Easing,
  Modal,
  Pressable,
  type StyleProp,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { useAccessibility } from "../contexts/AccessibilityContext";

const SCRIM_COLOR = "rgba(0, 0, 0, 0.42)";

export function SmoothBottomSheet({
  visible,
  onClose,
  children,
  inTree = false,
  bottomOffset = 0,
  sheetContainerStyle,
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** Render inside the current view tree instead of a native Modal (keeps tab bar visible) */
  inTree?: boolean;
  /** Offset from the bottom edge (e.g. tab bar clearance for inTree sheets) */
  bottomOffset?: number;
  sheetContainerStyle?: StyleProp<ViewStyle>;
}) {
  const { reduceMotion } = useAccessibility();
  const { height: windowHeight } = useWindowDimensions();
  const hiddenY = Math.max(windowHeight, 600);
  const hiddenYRef = useRef(hiddenY);
  hiddenYRef.current = hiddenY;
  const [mounted, setMounted] = useState(visible);
  const visibleRef = useRef(visible);
  const backdrop = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(visible ? 0 : hiddenY)).current;

  useEffect(() => {
    visibleRef.current = visible;
    if (visible) {
      setMounted(true);
      if (reduceMotion) {
        backdrop.setValue(1);
        translateY.setValue(0);
        return;
      }
      backdrop.setValue(0);
      translateY.setValue(hiddenYRef.current);
      Animated.parallel([
        Animated.timing(backdrop, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.spring(translateY, {
          toValue: 0,
          damping: 26,
          stiffness: 260,
          mass: 0.9,
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }
    if (!mounted) return;
    if (reduceMotion) {
      backdrop.setValue(0);
      translateY.setValue(hiddenYRef.current);
      setMounted(false);
      return;
    }
    const fallbackTimer = setTimeout(() => {
      if (!visibleRef.current) setMounted(false);
    }, 260);
    Animated.parallel([
      Animated.timing(backdrop, {
        toValue: 0,
        duration: 190,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: hiddenYRef.current,
        duration: 210,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => {
      clearTimeout(fallbackTimer);
      if (!visibleRef.current) {
        setMounted(false);
      }
    });
    return () => clearTimeout(fallbackTimer);
  }, [visible, mounted, reduceMotion, backdrop, translateY]);

  useEffect(() => {
    if (!inTree || !visible) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [inTree, visible, onClose]);

  if (!mounted) return null;

  const content = (
    <View
      style={inTree ? styles.inTreeHost : styles.modalHost}
      pointerEvents="box-none"
      accessibilityViewIsModal
    >
      <Animated.View
        style={[
          styles.dim,
          bottomOffset > 0 && { bottom: bottomOffset },
          { opacity: backdrop },
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityLabel="Close"
        />
      </Animated.View>

      <Animated.View
        style={[
          styles.sheetPositioner,
          bottomOffset > 0 && { bottom: bottomOffset },
          sheetContainerStyle,
          { transform: [{ translateY }] },
        ]}
        pointerEvents="box-none"
      >
        {children}
      </Animated.View>
    </View>
  );

  if (inTree) return content;

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      {content}
    </Modal>
  );
}

export function SmoothCenterDialog({
  visible,
  onClose,
  children,
  contentStyle,
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const { reduceMotion } = useAccessibility();
  const [mounted, setMounted] = useState(visible);
  const visibleRef = useRef(visible);
  const backdrop = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const scale = useRef(new Animated.Value(visible ? 1 : 0.93)).current;

  useEffect(() => {
    visibleRef.current = visible;
    if (visible) {
      setMounted(true);
      if (reduceMotion) {
        backdrop.setValue(1);
        scale.setValue(1);
        return;
      }
      backdrop.setValue(0);
      scale.setValue(0.93);
      Animated.parallel([
        Animated.timing(backdrop, {
          toValue: 1,
          duration: 220,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.spring(scale, {
          toValue: 1,
          damping: 24,
          stiffness: 280,
          mass: 0.85,
          useNativeDriver: true,
        }),
      ]).start();
    } else if (mounted) {
      if (reduceMotion) {
        backdrop.setValue(0);
        scale.setValue(0.95);
        setMounted(false);
        return;
      }
      const fallbackTimer = setTimeout(() => {
        if (!visibleRef.current) setMounted(false);
      }, 220);
      Animated.parallel([
        Animated.timing(backdrop, {
          toValue: 0,
          duration: 170,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(scale, {
          toValue: 0.95,
          duration: 170,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start(() => {
        clearTimeout(fallbackTimer);
        if (!visibleRef.current) {
          setMounted(false);
        }
      });
      return () => clearTimeout(fallbackTimer);
    }
  }, [visible, mounted, reduceMotion, backdrop, scale]);

  if (!mounted) return null;

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.dialogHost} pointerEvents="box-none" accessibilityViewIsModal>
        <Animated.View style={[styles.dim, { opacity: backdrop }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityLabel="Close"
          />
        </Animated.View>

        <Animated.View
          style={[
            styles.dialogContent,
            contentStyle,
            {
              opacity: backdrop,
              transform: [{ scale }],
            },
          ]}
          pointerEvents="box-none"
        >
          {children}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalHost: {
    flex: 1,
    justifyContent: "flex-end",
  },
  inTreeHost: {
    ...StyleSheet.absoluteFill,
    zIndex: 2000,
    elevation: 2000,
    justifyContent: "flex-end",
  },
  dialogHost: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  dim: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: SCRIM_COLOR,
  },
  sheetPositioner: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: "100%",
    justifyContent: "flex-end",
    alignItems: "center",
  },
  dialogContent: {
    width: "100%",
    alignItems: "center",
    zIndex: 1,
  },
});
