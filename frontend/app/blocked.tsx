import { Ionicons } from "@expo/vector-icons";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAppAlert } from "../components/AppAlert";
import { ListRowSkeleton } from "../components/ScreenSkeleton";
import MoodMascot from "../components/MoodMascot";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsDivider,
  SettingsFootnote,
  SettingsHeader,
  settingsLayout,
} from "../components/SettingsGroupedUI";
import WhatsAppAvatar, { getDisplayName } from "../components/WhatsAppAvatar";
import { useResponsive } from "../hooks/useResponsive";
import { getAuthToken } from "../utils/auth";
import {
  BlockedUser,
  getBlockedUsers,
  unblockUser,
} from "../utils/friends";
import { resolveMediaUrl } from "../utils/media";
import { statusBarStyle, themedStyles } from "../utils/theme";

function resolvePhoto(photo?: string) {
  if (!photo) return "";
  return resolveMediaUrl(photo) || "";
}

function formatBlockedAt(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString([], {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function BlockedUsersScreen() {
  const router = useRouter();
  const { bottomInset } = useResponsive();
  const { showAlert } = useAppAlert();
  const [items, setItems] = useState<BlockedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    async (soft = false) => {
      try {
        if (!soft) setLoading(true);
        const token = await getAuthToken();
        if (!token) return;
        const list = await getBlockedUsers(token);
        setItems(list);
      } catch (e: any) {
        showAlert({
          title: "Could not load",
          message: e?.message || "Please try again.",
        });
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [showAlert],
  );

  useFocusEffect(
    useCallback(() => {
      load(items.length > 0);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  const confirmUnblock = (row: BlockedUser) => {
    const name = getDisplayName(row.otherUser?.name) || "this user";
    showAlert({
      title: `Unblock ${name}?`,
      message: "They will be able to see your profile and message you again.",
      buttons: [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unblock",
          style: "primary",
          onPress: async () => {
            setBusyId(row.otherId);
            try {
              const token = await getAuthToken();
              if (!token) return;
              await unblockUser(token, row.otherId);
              setItems((prev) => prev.filter((x) => x.otherId !== row.otherId));
            } catch (e: any) {
              showAlert({
                title: "Could not unblock",
                message: e?.message || "Please try again.",
              });
            } finally {
              setBusyId(null);
            }
          },
        },
      ],
    });
  };

  const renderItem = ({
    item,
    index,
  }: {
    item: BlockedUser;
    index: number;
  }) => {
    const name = getDisplayName(item.otherUser?.name) || "User";
    const busy = busyId === item.otherId;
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
          <View style={styles.row}>
            <WhatsAppAvatar
              photo={resolvePhoto(item.otherUser?.photo)}
              name={name}
              size={48}
            />
            <View style={styles.rowInfo}>
              <Text style={styles.rowName} numberOfLines={1}>
                {name}
              </Text>
              <Text style={styles.rowSub} numberOfLines={1}>
                {item.blockedAt
                  ? `Blocked ${formatBlockedAt(item.blockedAt)}`
                  : "Blocked"}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.unblockBtn}
              activeOpacity={0.75}
              onPress={() => confirmUnblock(item)}
              disabled={busy}
            >
              {busy ? (
                <ActivityIndicator size="small" color={SETTINGS_UI.primary} />
              ) : (
                <Text style={styles.unblockText}>Unblock</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView
      style={settingsLayout.container}
      edges={["top", "left", "right"]}
    >
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar barStyle={statusBarStyle()} />

      <SettingsHeader title="Blocked" onBack={() => router.back()} />

      {loading ? (
        <ListRowSkeleton count={6} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.otherId}
          renderItem={renderItem}
          ListHeaderComponent={
            <SettingsFootnote style={styles.hint}>
              People you block can&apos;t message you or see your profile.
              Unblock anytime.
            </SettingsFootnote>
          }
          contentContainerStyle={[
            items.length ? styles.listContent : styles.emptyWrap,
            { paddingBottom: bottomInset + 28 },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                load(true);
              }}
              tintColor={SETTINGS_UI.primary}
              colors={[SETTINGS_UI.primary]}
            />
          }
          ListEmptyComponent={
            <View style={settingsLayout.contentWrap}>
              <SettingsCard style={styles.emptyCard}>
                <MoodMascot mood="blocked" size={116} />
                <Text style={styles.emptyTitle}>No blocked contacts</Text>
                <Text style={styles.emptyText}>
                  When you block someone from a chat, they will appear here.
                </Text>
              </SettingsCard>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    hint: {
      marginTop: 4,
      marginBottom: 12,
      maxWidth: 680,
      alignSelf: "center",
      width: "100%",
    },
    listContent: {
      paddingTop: 4,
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
    rowInfo: {
      flex: 1,
      minWidth: 0,
    },
    rowName: {
      fontSize: 16.5,
      fontWeight: "500",
      color: SETTINGS_UI.text,
    },
    rowSub: {
      fontSize: 13,
      color: SETTINGS_UI.secondary,
      marginTop: 2,
    },
    unblockBtn: {
      minWidth: 80,
      minHeight: 36,
      paddingHorizontal: 14,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: SETTINGS_UI.primarySoft,
    },
    unblockText: {
      fontSize: 13.5,
      fontWeight: "600",
      color: SETTINGS_UI.primary,
    },
    emptyWrap: {
      flexGrow: 1,
    },
    emptyCard: {
      marginTop: 4,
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
      marginBottom: 6,
    },
    emptyTitle: {
      fontSize: 17,
      fontWeight: "600",
      color: SETTINGS_UI.text,
    },
    emptyText: {
      fontSize: 13.5,
      color: SETTINGS_UI.secondary,
      textAlign: "center",
      lineHeight: 19,
    },
  }),
);
