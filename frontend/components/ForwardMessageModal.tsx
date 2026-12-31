import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import WhatsAppAvatar, { getDisplayName } from "./WhatsAppAvatar";
import { apiRequest } from "../utils/api";
import { getAuthToken } from "../utils/auth";
import {
  fetchMyGroups,
  forwardMessage,
  type GroupSummary,
} from "../utils/chatFeatures";
import {
  encryptDirectMessage,
  ensureAndEncryptGroupMessage,
} from "../utils/e2ee/sessionManager";
import { btnBg, btnFg, tc } from "../utils/theme";

type TargetRow =
  | { kind: "user"; id: string; name: string; photo?: string; subtitle: string }
  | { kind: "group"; id: string; name: string; photo?: string; subtitle: string; memberIds: string[]; senderKeyVersion: number };

type Props = {
  visible: boolean;
  myUserId: string;
  message: {
    _id: string;
    text?: string;
    type?: string;
    mediaUrl?: string | null;
    encryptedMedia?: boolean;
    fileName?: string | null;
    fileSize?: number | null;
    mimeType?: string | null;
    durationSec?: number | null;
  } | null;
  onClose: () => void;
  onForwarded?: (targetName: string) => void;
};

export default function ForwardMessageModal({
  visible,
  myUserId,
  message,
  onClose,
  onForwarded,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [targets, setTargets] = useState<TargetRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const token = await getAuthToken();
        if (!token) return;
        const [convsRes, groups] = await Promise.all([
          apiRequest("/api/chat/conversations", token).catch(() => []),
          fetchMyGroups(token).catch(() => [] as GroupSummary[]),
        ]);
        if (cancelled) return;
        const rows: TargetRow[] = [];
        const convArr = Array.isArray(convsRes)
          ? convsRes
          : Array.isArray((convsRes as any)?.conversations)
            ? (convsRes as any).conversations
            : [];
        for (const c of convArr) {
          const u = c?.otherUser;
          const uid = String(u?._id || u?.id || "");
          if (!uid || uid === myUserId || c?.iBlocked) continue;
          rows.push({
            kind: "user",
            id: uid,
            name: getDisplayName(u?.name) || "User",
            photo: u?.photo || "",
            subtitle: c?.areFriends ? "Friend" : "Chat",
          });
        }
        for (const g of groups || []) {
          rows.push({
            kind: "group",
            id: g._id,
            name: g.name || "Group",
            photo: g.avatar || "",
            subtitle: `${g.members?.length || 0} members`,
            memberIds: (g.members || []).map((m) => String(m.userId)),
            senderKeyVersion: g.senderKeyVersion || 1,
          });
        }
        setTargets(rows);
      } catch {
        if (!cancelled) setError("Could not load chats.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, myUserId]);

  const handleForward = async (target: TargetRow) => {
    if (!message || sendingId) return;
    setSendingId(`${target.kind}:${target.id}`);
    setError(null);
    try {
      const token = await getAuthToken();
      if (!token) return;
      const plaintext = JSON.stringify({
        text: message.text || "",
      });
      if (target.kind === "group") {
        const enc = await ensureAndEncryptGroupMessage(
          myUserId,
          target.id,
          target.memberIds,
          plaintext,
          token,
          target.senderKeyVersion,
        );
        await forwardMessage(token, {
          targetGroupId: target.id,
          text: enc ? "" : message.text || "",
          type: message.type || "text",
          mediaUrl: message.mediaUrl || null,
          encryptedMedia: !!message.encryptedMedia,
          fileName: message.fileName || null,
          fileSize: message.fileSize ?? null,
          mimeType: message.mimeType || null,
          durationSec: message.durationSec ?? null,
          ...(enc
            ? {
                isEncrypted: true,
                encryptionVersion: enc.encryptionVersion,
                senderKeyEnvelope: enc.senderKeyEnvelope,
              }
            : {}),
        });
      } else {
        const enc = await encryptDirectMessage(myUserId, target.id, plaintext, token);
        await forwardMessage(token, {
          targetUserId: target.id,
          text: enc ? "" : message.text || "",
          type: message.type || "text",
          mediaUrl: message.mediaUrl || null,
          encryptedMedia: !!message.encryptedMedia,
          fileName: message.fileName || null,
          fileSize: message.fileSize ?? null,
          mimeType: message.mimeType || null,
          durationSec: message.durationSec ?? null,
          ...(enc
            ? {
                isEncrypted: true,
                encryptionVersion: enc.encryptionVersion,
                senderDeviceId: enc.senderDeviceId,
                encryptedPayloads: enc.encryptedPayloads,
              }
            : {}),
        });
      }
      onForwarded?.(target.name);
      onClose();
    } catch (e: any) {
      setError(e?.message || "Failed to forward message.");
    } finally {
      setSendingId(null);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[styles.sheet, { backgroundColor: tc("#FFFFFF", "bg"), borderColor: tc("#E5E5EA", "line") }]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={styles.header}>
            <Text style={[styles.title, { color: tc("#111111", "fg") }]}>Forward to...</Text>
            <TouchableOpacity onPress={onClose} hitSlop={8}>
              <Ionicons name="close" size={24} color={tc("#111111", "fg")} />
            </TouchableOpacity>
          </View>
          {error ? (
            <Text style={styles.errorText}>{error}</Text>
          ) : null}
          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator color={tc("#111111", "fg")} />
            </View>
          ) : targets.length === 0 ? (
            <View style={styles.center}>
              <Text style={{ color: tc("#666666", "fg"), fontSize: 14 }}>No chats available</Text>
            </View>
          ) : (
            <FlatList
              data={targets}
              keyExtractor={(t) => `${t.kind}:${t.id}`}
              style={{ maxHeight: 380 }}
              renderItem={({ item }) => {
                const busy = sendingId === `${item.kind}:${item.id}`;
                return (
                  <TouchableOpacity
                    style={[styles.row, { borderBottomColor: tc("#EFEFF4", "line") }]}
                    disabled={!!sendingId}
                    onPress={() => void handleForward(item)}
                    activeOpacity={0.7}
                  >
                    <WhatsAppAvatar
                      photo={item.photo || undefined}
                      name={item.name}
                      size={44}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.rowName, { color: tc("#111111", "fg") }]} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text style={[styles.rowSub, { color: tc("#666666", "fg") }]} numberOfLines={1}>
                        {item.kind === "group" ? `Group · ${item.subtitle}` : item.subtitle}
                      </Text>
                    </View>
                    <View style={[styles.sendBtn, { backgroundColor: btnBg() }]}>
                      {busy ? (
                        <ActivityIndicator size="small" color={btnFg()} />
                      ) : (
                        <Ionicons name="arrow-redo-outline" size={16} color={btnFg()} />
                      )}
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 28,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: "700",
  },
  errorText: {
    color: "#DC2626",
    fontSize: 13,
    marginBottom: 8,
  },
  center: {
    paddingVertical: 32,
    alignItems: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowName: {
    fontSize: 15,
    fontWeight: "600",
  },
  rowSub: {
    fontSize: 12,
    marginTop: 2,
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
});
