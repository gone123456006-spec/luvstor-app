import { Feather, Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useState } from "react";
import {
  FlatList,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import ListRowTouchable from "../components/ListRowTouchable";
import { ListRowSkeleton } from "../components/ScreenSkeleton";
import MoodMascot from "../components/MoodMascot";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsDivider,
  SettingsHeader,
  settingsLayout,
} from "../components/SettingsGroupedUI";
import WhatsAppAvatar, { getDisplayName } from "../components/WhatsAppAvatar";
import { useResponsive } from "../hooks/useResponsive";
import { apiRequest } from "../utils/api";
import { getAuthToken } from "../utils/auth";
import { statusBarStyle, themedStyles } from "../utils/theme";

type HistoryItem = {
  callId: string;
  callType: "voice" | "video";
  status: string;
  direction: "incoming" | "outgoing";
  durationSec: number;
  startedAt: string;
  other: { id: string; name: string; photo?: string; gender?: string };
};

function statusCopy(item: HistoryItem) {
  if (item.status === "missed") return "Missed";
  if (item.status === "rejected") return "Declined";
  if (item.status === "cancelled") return "Cancelled";
  if (item.status === "busy") return "Busy";
  if (item.status === "unavailable") return "Unavailable";
  if (item.durationSec > 0) {
    const m = Math.floor(item.durationSec / 60);
    const s = item.durationSec % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }
  return item.status;
}

export default function CallHistoryScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<HistoryItem[]>([]);

  const load = useCallback(async () => {
    try {
      const token = await getAuthToken();
      if (!token) return;
      const res = await apiRequest("/api/calls/history?limit=50", token);
      setItems(res?.items || []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      load();
    }, [load]),
  );

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <StatusBar barStyle={statusBarStyle()} />
      <SettingsHeader title="Calls" onBack={() => router.back()} />

      {loading ? (
        <ListRowSkeleton count={8} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.callId}
          contentContainerStyle={[
            items.length ? styles.list : styles.emptyWrap,
            { paddingBottom: bottomInset + 28 },
          ]}
          ListEmptyComponent={
            <View style={settingsLayout.contentWrap}>
              <SettingsCard style={styles.emptyCard}>
                <MoodMascot mood="calls" size={116} />
                <Text style={styles.emptyTitle}>No call history yet</Text>
                <Text style={styles.emptySub}>
                  Voice and video calls you make will appear here.
                </Text>
              </SettingsCard>
            </View>
          }
          renderItem={({ item, index }) => {
            const missed = item.status === "missed";
            const isFirst = index === 0;
            const isLast = index === items.length - 1;
            return (
              <View style={styles.rowOuter}>
                <View
                  style={[
                    styles.rowCard,
                    isFirst && styles.rowFirst,
                    isLast && styles.rowLast,
                  ]}
                >
                  {!isFirst ? <SettingsDivider inset="icon" /> : null}
                  <ListRowTouchable
                    style={styles.row}
                    onPress={() =>
                      router.push({
                        pathname: "/messages/[id]",
                        params: { id: item.other.id, name: item.other.name },
                      } as any)
                    }
                  >
                    <WhatsAppAvatar
                      name={getDisplayName(item.other.name)}
                      photo={item.other.photo}
                      gender={item.other.gender}
                      size={48}
                    />
                    <View style={styles.rowBody}>
                      <Text
                        style={[
                          styles.name,
                          missed && { color: SETTINGS_UI.danger },
                        ]}
                        numberOfLines={1}
                      >
                        {getDisplayName(item.other.name)}
                      </Text>
                      <View style={styles.metaRow}>
                        <Feather
                          name={
                            item.direction === "incoming"
                              ? "arrow-down-left"
                              : "arrow-up-right"
                          }
                          size={14}
                          color={missed ? SETTINGS_UI.danger : SETTINGS_UI.ok}
                        />
                        <Text style={styles.meta}>{statusCopy(item)}</Text>
                      </View>
                    </View>
                    <Ionicons
                      name={item.callType === "video" ? "videocam" : "call"}
                      size={21}
                      color={SETTINGS_UI.primary}
                    />
                  </ListRowTouchable>
                </View>
              </View>
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    list: {
      paddingTop: 12,
    },
    emptyWrap: {
      flexGrow: 1,
      paddingTop: 12,
    },
    emptyCard: {
      paddingVertical: 36,
      paddingHorizontal: 28,
      alignItems: "center",
      gap: 8,
    },
    emptyIcon: {
      width: 60,
      height: 60,
      borderRadius: 30,
      backgroundColor: SETTINGS_UI.primarySoft,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 4,
    },
    emptyTitle: {
      fontSize: 17,
      fontWeight: "600",
      color: SETTINGS_UI.text,
    },
    emptySub: {
      fontSize: 13.5,
      color: SETTINGS_UI.secondary,
      textAlign: "center",
    },
    rowOuter: {
      width: "100%",
      maxWidth: 680,
      alignSelf: "center",
      paddingHorizontal: 16,
    },
    rowCard: {
      backgroundColor: SETTINGS_UI.card,
      overflow: "hidden",
    },
    rowFirst: {
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
    },
    rowLast: {
      borderBottomLeftRadius: 24,
      borderBottomRightRadius: 24,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 18,
      paddingVertical: 12,
      gap: 14,
    },
    rowBody: {
      flex: 1,
    },
    name: {
      fontSize: 16.5,
      color: SETTINGS_UI.text,
      fontWeight: "500",
    },
    metaRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      marginTop: 3,
    },
    meta: {
      fontSize: 13,
      color: SETTINGS_UI.secondary,
    },
  }),
);
