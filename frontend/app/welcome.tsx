import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import React from "react";
import {
  Pressable,
  Image,
  ImageBackground,
  Platform,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useResponsive } from "../hooks/useResponsive";

const BRAND = "#370372";

const BG = require("../assets/images/explore-girl.png");

export default function WelcomeScreen() {
  const router = useRouter();
  const { width, insets, isLandscape, isCompact } = useResponsive();
  const logoWidth = Math.min(176, width * 0.46);

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#000" translucent />

      <ImageBackground
        source={BG}
        style={styles.bg}
        imageStyle={styles.bgImage}
        resizeMode="cover"
        resizeMethod="resize"
      >
        {/* Soft purple + black fade */}
        <View style={styles.purpleWash} pointerEvents="none" />
        <LinearGradient
          colors={[
            "rgba(0,0,0,0.75)",
            "rgba(55,3,114,0.28)",
            "rgba(0,0,0,0.08)",
            "transparent",
          ]}
          locations={[0, 0.35, 0.7, 1]}
          style={styles.topFade}
          pointerEvents="none"
        />
        <LinearGradient
          colors={[
            "transparent",
            "rgba(55,3,114,0.18)",
            "rgba(0,0,0,0.65)",
            "rgba(0,0,0,0.88)",
            "rgba(0,0,0,0.94)",
          ]}
          locations={[0, 0.22, 0.48, 0.72, 1]}
          style={styles.bottomFade}
          pointerEvents="none"
        />

        <View
          style={[
            styles.content,
            {
              paddingTop: Math.max(insets.top, 12) + (isLandscape ? 6 : 14),
              paddingBottom: Math.max(insets.bottom, 16) + 12,
              paddingLeft: Math.max(insets.left, 24),
              paddingRight: Math.max(insets.right, 24),
            },
          ]}
        >
          <View style={styles.brandBlock}>
            <Image
              source={require("../assets/images/luvstor-wordmark.png")}
              style={[styles.logo, { width: logoWidth }]}
              resizeMode="contain"
              tintColor="#FFFFFF"
            />
          </View>

          <View style={styles.bottomBlock}>
            <Text
              style={[
                styles.headline,
                (isCompact || isLandscape) && styles.headlineCompact,
              ]}
            >
              Find your people.
            </Text>
            <Text style={styles.subhead}>
              Meet nearby. Chat freely. Start something real.
            </Text>

            <GetStartedButton onPress={() => router.push("/login")} />

            <TouchableOpacity
              style={styles.secondaryBtn}
              activeOpacity={0.7}
              onPress={() => router.push("/login")}
            >
              <Text style={styles.secondaryBtnText}>
                Already have an account?{" "}
                <Text style={styles.secondaryBtnLink}>Log in</Text>
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </ImageBackground>
    </View>
  );
}

function GetStartedButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Get started"
      android_ripple={{ color: "rgba(55,3,114,0.12)", borderless: false }}
      style={({ pressed }) => [
        styles.primaryBtn,
        pressed && Platform.OS === "ios" && styles.primaryBtnPressed,
      ]}
    >
      <Text style={styles.primaryBtnText}>Get started</Text>
      <Ionicons name="arrow-forward" size={19} color={BRAND} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#1a0a24",
  },
  bg: {
    flex: 1,
    width: "100%",
    height: "100%",
  },
  bgImage: {
    width: "100%",
    height: "100%",
  },
  purpleWash: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(55, 3, 114, 0.18)",
  },
  topFade: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: "36%",
  },
  bottomFade: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: "58%",
  },
  content: {
    flex: 1,
    justifyContent: "space-between",
    zIndex: 2,
  },
  brandBlock: {
    alignItems: "center",
  },
  logo: {
    height: 52,
  },
  bottomBlock: {
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
    alignItems: "center",
  },
  headline: {
    color: "#FFFFFF",
    fontSize: 36,
    fontWeight: "700",
    letterSpacing: -0.9,
    lineHeight: 42,
    textAlign: "center",
    marginBottom: 10,
    textShadowColor: "rgba(0,0,0,0.45)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
    ...Platform.select({
      android: { includeFontPadding: false },
      default: {},
    }),
  },
  headlineCompact: {
    fontSize: 28,
    lineHeight: 34,
  },
  subhead: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 15,
    fontWeight: "500",
    lineHeight: 22,
    textAlign: "center",
    marginBottom: 26,
    paddingHorizontal: 6,
  },
  primaryBtn: {
    width: "100%",
    minHeight: 54,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 28,
    overflow: "hidden",
    backgroundColor: "#FFFFFF",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  primaryBtnPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
  },
  primaryBtnText: {
    color: BRAND,
    fontSize: 17,
    fontWeight: "700",
    letterSpacing: 0.1,
  },
  secondaryBtn: {
    marginTop: 14,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  secondaryBtnText: {
    color: "rgba(255,255,255,0.85)",
    fontSize: 14,
    fontWeight: "400",
  },
  secondaryBtnLink: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
});
