import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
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
} from "../../components/SettingsGroupedUI";
import { useResponsive } from "../../hooks/useResponsive";
import FooterTransparentFade from "../../components/FooterTransparentFade";
import { btnBg, btnFg, statusBarStyle, tc, themedStyles } from "../../utils/theme";

const LOSE_ITEMS = [
  {
    icon: "heart" as const,
    label: "All your matches and connections",
    color: "#FF4B6E",
  },
  {
    icon: "chatbubbles" as const,
    label: "Your entire chat history",
    color: "#0A84FF",
  },
  {
    icon: "images" as const,
    label: "All shared photos and memories",
    color: "#9C27B0",
  },
  {
    icon: "notifications" as const,
    label: "New match notifications",
    color: "#FF9500",
  },
];

export default function ReflectionScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const [secondsLeft, setSecondsLeft] = useState(30);
  const [canContinue, setCanContinue] = useState(false);

  useEffect(() => {
    if (secondsLeft > 0) {
      const timer = setTimeout(() => setSecondsLeft(secondsLeft - 1), 1000);
      return () => clearTimeout(timer);
    }
    setCanContinue(true);
  }, [secondsLeft]);

  const handleKeepAccount = () => {
    router.replace("/(tabs)/profile" as any);
  };

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader title="Take a moment" onBack={() => router.back()} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: bottomInset + 100 },
        ]}
      >
        <View style={settingsLayout.contentWrap}>
          <SettingsCard style={styles.timerCard}>
            <View style={styles.timerCircle}>
              <Text style={styles.timerText}>{secondsLeft}</Text>
            </View>
            <Text style={styles.timerHint}>
              {canContinue
                ? "You can continue now"
                : `Please wait ${secondsLeft}s`}
            </Text>
          </SettingsCard>

          <SettingsFootnote style={styles.intro}>
            Most members who delete their account regret losing all their
            matches. Are you sure?
          </SettingsFootnote>

          <SettingsCard>
            {LOSE_ITEMS.map((item, index) => (
              <React.Fragment key={item.label}>
                {index > 0 ? <SettingsDivider inset="icon" /> : null}
                <SettingsRow
                  icon={item.icon}
                  iconBg={item.color}
                  label={item.label}
                />
              </React.Fragment>
            ))}
          </SettingsCard>

          <SettingsFootnote>
            You&apos;ll lose access to everything above.
          </SettingsFootnote>

          <SettingsCard style={styles.keepCard}>
            <SettingsRow
              icon="shield-checkmark"
              iconBg={tc("#6750A4", "bg")}
              label="Keep my account"
              subtitle="Pause or hide your profile instead"
              onPress={handleKeepAccount}
              showChevron
            />
          </SettingsCard>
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
          >
            <Text style={styles.keepText}>Keep My Account</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.continueBtn, !canContinue && styles.btnDisabled]}
            activeOpacity={0.8}
            onPress={() =>
              canContinue &&
              router.push("/delete-account/confirmation" as any)
            }
            disabled={!canContinue}
          >
            <Text style={styles.continueText}>
              {canContinue ? "Continue" : `Wait ${secondsLeft}s`}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    scroll: {
      paddingTop: 8,
    },
    timerCard: {
      marginTop: 6,
      paddingVertical: 24,
      alignItems: "center",
    },
    timerCircle: {
      width: 82,
      height: 82,
      borderRadius: 41,
      backgroundColor: SETTINGS_UI.primarySoft,
      justifyContent: "center",
      alignItems: "center",
    },
    timerText: {
      fontSize: 34,
      fontWeight: "700",
      color: SETTINGS_UI.primary,
    },
    timerHint: {
      marginTop: 10,
      fontSize: 14,
      color: SETTINGS_UI.secondary,
    },
    intro: {
      marginTop: 14,
      marginBottom: 10,
    },
    keepCard: {
      marginTop: 14,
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
    continueBtn: {
      flex: 1,
      minHeight: 50,
      borderRadius: 24,
      backgroundColor: SETTINGS_UI.danger,
      justifyContent: "center",
      alignItems: "center",
    },
    btnDisabled: {
      opacity: 0.4,
    },
    continueText: {
      fontSize: 16,
      fontWeight: "600",
      color: "#FFFFFF",
    },
  }),
);
