import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { apiRequest } from "../utils/api";
import { themedStyles } from "../utils/theme";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsDivider,
} from "./SettingsGroupedUI";
import { SmoothBottomSheet } from "./SmoothPopup";

interface ChatStarter {
  id: string;
  type: "location" | "interest" | "goal" | "general";
  text: string;
  context: string;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  matchedUserId: string;
  matchedUserName: string;
  token: string | null;
  onSelectStarter: (text: string) => void;
}

export function ChatStarterSheet({
  visible,
  onClose,
  matchedUserId,
  matchedUserName,
  token,
  onSelectStarter,
}: Props) {
  const insets = useSafeAreaInsets();
  const [starters, setStarters] = useState<ChatStarter[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (visible && token && matchedUserId) {
      loadStarters();
    }
  }, [visible, token, matchedUserId]);

  const loadStarters = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const result = await apiRequest(
        `/api/engagement/chat-starters/${matchedUserId}`,
        token,
      );
      setStarters(result.starters || []);
    } catch (err) {
      console.error("Failed to load chat starters:", err);
      setStarters([]);
    } finally {
      setLoading(false);
    }
  };

  const handleSelectStarter = (starter: ChatStarter) => {
    onSelectStarter(starter.text);
    onClose();
  };

  const getIconForType = (type: string): keyof typeof Ionicons.glyphMap => {
    switch (type) {
      case "location":
        return "location";
      case "interest":
        return "heart";
      case "goal":
        return "flag";
      default:
        return "chatbubble";
    }
  };

  return (
    <SmoothBottomSheet visible={visible} onClose={onClose}>
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.handle} />

          <View style={styles.header}>
            <Text style={styles.title}>Start the conversation</Text>
            <Text style={styles.subtitle}>
              Choose an icebreaker for {matchedUserName}
            </Text>
          </View>

          {loading ? (
            <View style={styles.loaderContainer}>
              <ActivityIndicator size="large" color={SETTINGS_UI.primary} />
            </View>
          ) : (
            <ScrollView
              style={styles.scrollView}
              showsVerticalScrollIndicator={false}
            >
              <SettingsCard>
                {starters.map((starter, idx) => (
                  <React.Fragment key={starter.id}>
                    {idx > 0 ? <SettingsDivider inset="icon" /> : null}
                    <TouchableOpacity
                      style={styles.starterRow}
                      onPress={() => handleSelectStarter(starter)}
                      activeOpacity={0.65}
                    >
                      <View style={styles.starterIcon}>
                        <Ionicons
                          name={getIconForType(starter.type)}
                          size={17}
                          color={SETTINGS_UI.primary}
                        />
                      </View>
                      <View style={styles.starterContent}>
                        <Text style={styles.starterText}>{starter.text}</Text>
                        <Text style={styles.starterContext}>
                          {starter.context}
                        </Text>
                      </View>
                      <Ionicons
                        name="chevron-forward"
                        size={17}
                        color={SETTINGS_UI.chevron}
                      />
                    </TouchableOpacity>
                  </React.Fragment>
                ))}
              </SettingsCard>
            </ScrollView>
          )}

          <TouchableOpacity
            style={styles.closeButton}
            onPress={onClose}
            activeOpacity={0.75}
            accessibilityRole="button"
          >
            <Text style={styles.closeButtonText}>Cancel</Text>
          </TouchableOpacity>
      </View>
    </SmoothBottomSheet>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.45)",
      justifyContent: "flex-end",
    },
    sheet: {
      backgroundColor: SETTINGS_UI.bg,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      width: "100%",
      maxWidth: 560,
      alignSelf: "center",
      maxHeight: "82%",
    },
    handle: {
      width: 36,
      height: 4,
      backgroundColor: SETTINGS_UI.chevron,
      borderRadius: 2,
      alignSelf: "center",
      marginTop: 10,
      marginBottom: 14,
    },
    header: {
      paddingHorizontal: 22,
      marginBottom: 14,
    },
    title: {
      fontSize: 20,
      fontWeight: "700",
      color: SETTINGS_UI.text,
      marginBottom: 4,
    },
    subtitle: {
      fontSize: 14,
      color: SETTINGS_UI.secondary,
    },
    loaderContainer: {
      paddingVertical: 40,
      alignItems: "center",
    },
    scrollView: {
      maxHeight: 400,
    },
    starterRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 18,
      paddingVertical: 14,
      gap: 14,
    },
    starterIcon: {
      width: 30,
      height: 30,
      borderRadius: 8,
      backgroundColor: SETTINGS_UI.primarySoft,
      alignItems: "center",
      justifyContent: "center",
    },
    starterContent: {
      flex: 1,
    },
    starterText: {
      fontSize: 15,
      fontWeight: "500",
      color: SETTINGS_UI.text,
      marginBottom: 2,
    },
    starterContext: {
      fontSize: 12.5,
      color: SETTINGS_UI.secondary,
    },
    closeButton: {
      marginHorizontal: 16,
      marginTop: 12,
      minHeight: 52,
      backgroundColor: SETTINGS_UI.card,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
    },
    closeButtonText: {
      fontSize: 16.5,
      fontWeight: "600",
      color: SETTINGS_UI.text,
    },
  }),
);
