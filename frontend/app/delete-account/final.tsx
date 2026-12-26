import { useRouter } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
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
import { useAuth } from "../../contexts/AuthContext";
import { useResponsive } from "../../hooks/useResponsive";
import { apiRequest } from "../../utils/api";
import { getAuthToken } from "../../utils/auth";
import { btnBg, btnFg, statusBarStyle, tc, themedStyles } from "../../utils/theme";

const TIMELINE = [
  {
    icon: "flash" as const,
    label: "Immediate deactivation",
    sub: "Your account is deactivated right away",
    color: "#FF9500",
  },
  {
    icon: "eye-off" as const,
    label: "Profile hidden",
    sub: "Your profile is hidden from all users",
    color: "#0A84FF",
  },
  {
    icon: "time" as const,
    label: "7-day grace period",
    sub: "Restore anytime by logging in within 7 days",
    color: "#34C759",
  },
  {
    icon: "mail" as const,
    label: "Day 5 reminder",
    sub: "We'll email you 2 days before permanent deletion",
    color: "#9C27B0",
  },
  {
    icon: "trash" as const,
    label: "Permanent deletion",
    sub: "After 7 days all data is permanently deleted",
    color: "#FF3B30",
  },
];

export default function FinalConfirmationScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const { signOut } = useAuth();
  const [isDeleting, setIsDeleting] = useState(false);

  const handleKeepAccount = () => {
    router.replace("/(tabs)/profile" as any);
  };

  const handleDeleteAccount = async () => {
    try {
      setIsDeleting(true);
      const token = await getAuthToken();
      if (!token) {
        Alert.alert("Error", "Please sign in again");
        setIsDeleting(false);
        return;
      }

      const response: any = await apiRequest("/api/auth/delete-account", token, {
        method: "POST",
      });

      if (response.success) {
        Alert.alert(
          "Account Deactivated",
          "Your account has been deactivated and will be permanently deleted in 7 days. You can restore it anytime before then by logging in.",
          [
            {
              text: "OK",
              onPress: async () => {
                await signOut();
                router.replace("/login" as any);
              },
            },
          ],
        );
      } else {
        throw new Error(response.error || "Failed to delete account");
      }
    } catch (error: any) {
      console.error("Delete account error:", error);
      Alert.alert(
        "Error",
        error.message || "Failed to delete account. Please try again.",
      );
      setIsDeleting(false);
    }
  };

  const confirmDeletion = () => {
    Alert.alert(
      "Final Confirmation",
      "Are you absolutely sure? This will deactivate your account immediately.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Yes, Delete",
          style: "destructive",
          onPress: handleDeleteAccount,
        },
      ],
    );
  };

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader
        title="Final step"
        onBack={() => {
          if (!isDeleting) router.back();
        }}
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomInset + 100 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          <SettingsSectionHeader title="What happens next" first />
          <SettingsCard>
            {TIMELINE.map((item, index) => (
              <React.Fragment key={item.label}>
                {index > 0 ? <SettingsDivider inset="icon" /> : null}
                <SettingsRow
                  icon={item.icon}
                  iconBg={item.color}
                  label={item.label}
                  subtitle={item.sub}
                />
              </React.Fragment>
            ))}
          </SettingsCard>

          <SettingsFootnote>
            You&apos;ll receive a confirmation email once deletion is complete.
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
            style={styles.keepBtn}
            activeOpacity={0.8}
            onPress={handleKeepAccount}
            disabled={isDeleting}
          >
            <Text style={styles.keepText}>Keep My Account</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.deleteBtn, isDeleting && styles.btnDisabled]}
            activeOpacity={0.8}
            onPress={confirmDeletion}
            disabled={isDeleting}
          >
            {isDeleting ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.deleteText}>Delete Account</Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    scroll: {
      paddingTop: 4,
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
    keepBtn: {
      flex: 1,
      minHeight: 50,
      borderRadius: 24,
      backgroundColor: btnBg(),
      justifyContent: "center",
      alignItems: "center",
    },
    keepText: {
      fontSize: 16,
      fontWeight: "600",
      color: btnFg(),
    },
    deleteBtn: {
      flex: 1,
      minHeight: 50,
      borderRadius: 24,
      backgroundColor: SETTINGS_UI.danger,
      justifyContent: "center",
      alignItems: "center",
    },
    btnDisabled: {
      opacity: 0.6,
    },
    deleteText: {
      fontSize: 16,
      fontWeight: "600",
      color: "#FFFFFF",
    },
  }),
);
