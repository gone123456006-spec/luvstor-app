import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import WhatsAppAvatar from '../../components/WhatsAppAvatar';
import { useAccessibility } from '../../contexts/AccessibilityContext';
import { useAuth } from '../../contexts/AuthContext';
import { useSocket } from '../../contexts/SocketContext';
import { useStableBottomInset } from '../../hooks/useStableBottomInset';
import { getChatComposerBottomInset } from '../../utils/navigation';
import { getAuthToken } from '../../utils/auth';
import {
  fetchGroupDetail,
  fetchGroupMessages,
  fetchPendingSenderKeys,
  type GroupSummary,
  pinMessage,
  removeGroupMember,
  sendGroupMessage,
  toggleMessageReaction,
  updateGroup,
} from '../../utils/chatFeatures';
import { makeClientMsgId } from '../../utils/chatIsolation';
import { resolveMessageOwnership } from '../../utils/chatOwnership';
import {
  cacheSentGroupPlaintext,
  decryptGroupMessage,
  ensureAndEncryptGroupMessage,
  ingestSenderKeyEnvelope,
} from '../../utils/e2ee/sessionManager';
import { btnBg, btnFg, tc, themedStyles } from '../../utils/theme';

const QUICK_REACTIONS = ['❤️', '😂', '😮', '😢', '🙏', '👍'];
const TIMER_OPTIONS: { label: string; sec: 0 | 86400 | 604800 | 7776000 }[] = [
  { label: 'Off', sec: 0 },
  { label: '24 hours', sec: 86400 },
  { label: '7 days', sec: 604800 },
  { label: '90 days', sec: 7776000 },
];

type GroupMsg = {
  _id: string;
  senderId: string;
  senderName?: string;
  senderPhoto?: string;
  text: string;
  type: string;
  isEncrypted?: boolean;
  reactions?: { userId: string; emoji: string }[];
  editedAt?: string | null;
  createdAt: number;
  pending?: boolean;
  failed?: boolean;
};

export default function GroupChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const groupId = String(id || '').trim();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const stableBottom = useStableBottomInset();
  const { prefs } = useAccessibility();
  const { user } = useAuth();
  const androidComposerPad =
    Platform.OS === 'android'
      ? 10 +
        getChatComposerBottomInset(
          Math.max(stableBottom, insets.bottom),
          prefs.androidNavBarSpace,
        )
      : undefined;
  const { socket, subscribeChatEvent } = useSocket();
  const myUid = String((user as any)?._id || (user as any)?.id || '');

  const [group, setGroup] = useState<GroupSummary | null>(null);
  const [messages, setMessages] = useState<GroupMsg[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [reactTarget, setReactTarget] = useState<GroupMsg | null>(null);
  const [typingUser, setTypingUser] = useState<string | null>(null);
  const listRef = useRef<FlatList<GroupMsg> | null>(null);

  const isGroupPlaceholder = (t?: string | null) => {
    const s = String(t || '').trim();
    return !s || s === 'Message unavailable' || s === 'New message' || s === 'Waiting for this message';
  };

  const decryptAndMap = useCallback(
    async (raw: any): Promise<GroupMsg | null> => {
      const own = resolveMessageOwnership(raw, myUid);
      let text = String(raw.text || '');
      if (raw.isEncrypted && raw.senderKeyEnvelope) {
        const pt = await decryptGroupMessage(myUid, groupId, {
          _id: String(raw._id),
          senderId: own.senderId,
          isEncrypted: true,
          senderKeyEnvelope: raw.senderKeyEnvelope,
        }).catch(() => null);
        if (pt == null) {
          if (!raw.type || raw.type === 'text') return null;
          text =
            raw.type === 'image'
              ? '📷 Photo'
              : raw.type === 'video'
                ? '🎥 Video'
                : raw.type === 'audio'
                  ? '🎤 Voice message'
                  : raw.type === 'document'
                    ? '📄 Document'
                    : '';
        } else {
          try {
            const parsed = JSON.parse(pt);
            text = parsed && typeof parsed === 'object' && 'text' in parsed ? String(parsed.text || '') : pt;
          } catch {
            text = pt;
          }
        }
      }
      return {
        _id: String(raw._id),
        senderId: own.senderId,
        senderName: raw.senderName || 'Member',
        senderPhoto: raw.senderPhoto || '',
        text,
        type: raw.type || 'text',
        isEncrypted: !!raw.isEncrypted,
        reactions: Array.isArray(raw.reactions) ? raw.reactions : [],
        editedAt: raw.editedAt || null,
        createdAt: raw.createdAt ? new Date(raw.createdAt).getTime() : Date.now(),
      };
    },
    [myUid, groupId],
  );

  const loadAll = useCallback(async () => {
    if (!groupId || !myUid) return;
    try {
      const token = await getAuthToken();
      if (!token) return;
      const [detail, pendingKeys, rawMsgs] = await Promise.all([
        fetchGroupDetail(token, groupId),
        fetchPendingSenderKeys(token, groupId).catch(() => []),
        fetchGroupMessages(token, groupId, { markRead: true }),
      ]);
      setGroup(detail);
      for (const env of pendingKeys) {
        await ingestSenderKeyEnvelope(myUid, env);
      }
      const mapped = (await Promise.all(rawMsgs.map(decryptAndMap))).filter(
        (m): m is GroupMsg => m !== null,
      );
      setMessages((prev) => {
        const prevById = new Map(prev.map((m) => [m._id, m]));
        const nextById = new Map(mapped.map((m) => [m._id, m]));
        for (const raw of rawMsgs) {
          const rid = String(raw._id || '');
          const existing = prevById.get(rid);
          if (existing && !nextById.has(rid) && !isGroupPlaceholder(existing.text)) {
            nextById.set(rid, existing);
          }
        }
        return Array.from(nextById.values()).sort((a, b) => a.createdAt - b.createdAt);
      });
    } catch (e: any) {
      Alert.alert('Group error', e?.message || 'Could not load group');
    } finally {
      setLoading(false);
    }
  }, [groupId, myUid, decryptAndMap]);

  useEffect(() => {
    void loadAll();
    if (socket?.connected && groupId) {
      socket.emit('group:join', { groupId });
    }
  }, [loadAll, socket, groupId]);

  const goBackSafe = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/chat' as any);
    }
  }, [router]);

  useEffect(() => {
    return subscribeChatEvent((event, payload) => {
      if (String(payload?.groupId || '') !== groupId && payload?.roomId !== `group:${groupId}`) {
        return;
      }
      if (event === 'group:message') {
        void decryptAndMap(payload).then((mapped) => {
          if (!mapped) return;
          setMessages((prev) => {
            if (prev.some((m) => m._id === mapped._id)) return prev;
            const prevClient = payload.clientMsgId
              ? prev.find((m) => m._id === payload.clientMsgId)
              : undefined;
            const filtered = payload.clientMsgId
              ? prev.filter((m) => m._id !== payload.clientMsgId)
              : prev;
            const merged =
              prevClient && !isGroupPlaceholder(prevClient.text) && isGroupPlaceholder(mapped.text)
                ? { ...mapped, text: prevClient.text }
                : mapped;
            return [...filtered, merged];
          });
        });
      } else if (event === 'group:sender-key') {
        void ingestSenderKeyEnvelope(myUid, payload);
      } else if (event === 'group:typing' && String(payload.userId) !== myUid) {
        setTypingUser(payload.isTyping ? payload.name || 'Someone' : null);
      } else if (event === 'chat:reacted') {
        setMessages((prev) =>
          prev.map((m) =>
            m._id === String(payload.messageId) ? { ...m, reactions: payload.reactions || [] } : m,
          ),
        );
      } else if (event === 'chat:edited') {
        const applyGroupEdit = (newText: string) => {
          setMessages((prev) =>
            prev.map((m) =>
              m._id === String(payload.messageId)
                ? { ...m, text: newText, editedAt: payload.editedAt || new Date().toISOString() }
                : m,
            ),
          );
        };
        if (payload.isEncrypted && payload.senderKeyEnvelope) {
          void decryptGroupMessage(myUid, groupId, {
            _id: `${payload.messageId}:e:${payload.editedAt || ''}`,
            senderId: String(payload.senderId || ''),
            isEncrypted: true,
            senderKeyEnvelope: payload.senderKeyEnvelope,
          })
            .then((pt) => {
              if (!pt) return;
              let resolved = pt;
              try {
                const parsed = JSON.parse(pt);
                if (parsed && typeof parsed === 'object' && 'text' in parsed) {
                  resolved = String(parsed.text || '');
                }
              } catch {
                /* plain string */
              }
              void cacheSentGroupPlaintext(myUid, String(payload.messageId), resolved);
              applyGroupEdit(resolved);
            })
            .catch(() => {});
        } else if (typeof payload.text === 'string' && payload.text) {
          applyGroupEdit(payload.text);
        }
      } else if (event === 'chat:pinned') {
        setGroup((g) => (g ? { ...g, pinnedMessageIds: payload.pinnedMessageIds || [] } : g));
      } else if (event === 'group:updated' || event === 'group:rekey-required') {
        void loadAll();
      } else if (event === 'group:removed') {
        Alert.alert('Removed', 'You are no longer in this group.');
        goBackSafe();
      }
    });
  }, [subscribeChatEvent, groupId, myUid, decryptAndMap, loadAll, goBackSafe]);

  const onSend = async () => {
    const text = input.trim();
    if (!text || !group || sending) return;
    setInput('');
    setSending(true);
    const clientMsgId = makeClientMsgId('grp');
    const optimistic: GroupMsg = {
      _id: clientMsgId,
      senderId: myUid,
      text,
      type: 'text',
      createdAt: Date.now(),
      pending: true,
      isEncrypted: true,
    };
    setMessages((prev) => [...prev, optimistic]);
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Not signed in');
      const memberIds = group.members.map((m) => m.userId);
      const encrypted = await ensureAndEncryptGroupMessage(
        myUid,
        groupId,
        memberIds,
        text,
        token,
        group.senderKeyVersion || 1,
      );
      const body = encrypted
        ? {
            type: 'text',
            clientMsgId,
            isEncrypted: true,
            encryptionVersion: encrypted.encryptionVersion,
            senderKeyEnvelope: encrypted.senderKeyEnvelope,
          }
        : { type: 'text', text, clientMsgId };
      const { message } = await sendGroupMessage(token, groupId, body);
      if (message?._id) {
        void cacheSentGroupPlaintext(myUid, String(message._id), text);
      }
      setMessages((prev) =>
        prev.map((m) =>
          m._id === clientMsgId
            ? { ...m, _id: String(message._id), pending: false, isEncrypted: !!message.isEncrypted }
            : m,
        ),
      );
    } catch {
      setMessages((prev) =>
        prev.map((m) => (m._id === clientMsgId ? { ...m, pending: false, failed: true } : m)),
      );
    } finally {
      setSending(false);
    }
  };

  const pinnedMsg = useMemo(() => {
    const pid = group?.pinnedMessageIds?.[group.pinnedMessageIds.length - 1];
    if (!pid) return null;
    return messages.find((m) => m._id === pid) || null;
  }, [group?.pinnedMessageIds, messages]);

  const onReact = async (msg: GroupMsg, emoji: string) => {
    setReactTarget(null);
    const token = await getAuthToken();
    if (!token) return;
    await toggleMessageReaction(token, msg._id, emoji).catch(() => {});
  };

  const onPin = async (msg: GroupMsg) => {
    setReactTarget(null);
    const token = await getAuthToken();
    if (!token) return;
    await pinMessage(token, msg._id).catch(() => {});
  };

  const onSetTimer = async (sec: 0 | 86400 | 604800 | 7776000) => {
    const token = await getAuthToken();
    if (!token || !group) return;
    const updated = await updateGroup(token, groupId, { disappearingTtlSec: sec });
    setGroup(updated);
  };

  const onRemoveMember = async (memberId: string) => {
    const token = await getAuthToken();
    if (!token) return;
    await removeGroupMember(token, groupId, memberId);
    void loadAll();
  };

  return (
    <SafeAreaView
      style={styles.root}
      edges={Platform.OS === 'android' ? ['top'] : ['top', 'bottom']}
    >
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <TouchableOpacity onPress={goBackSafe} hitSlop={10}>
          <Ionicons name="chevron-back" size={26} color={tc('#111', 'fg')} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.headerCenter} onPress={() => setInfoOpen(true)}>
          <WhatsAppAvatar name={group?.name || 'Group'} photo={group?.avatar || ''} size={38} />
          <View style={{ flex: 1 }}>
            <View style={styles.titleRow}>
              <Text style={styles.title} numberOfLines={1}>{group?.name || 'Group'}</Text>
              <Ionicons name="lock-closed" size={12} color="#1F8A4C" />
            </View>
            <Text style={styles.sub} numberOfLines={1}>
              {typingUser
                ? `${typingUser} is typing…`
                : `${group?.members.length || 0} members${group?.disappearingTtlSec ? ' · Disappearing on' : ''}`}
            </Text>
          </View>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setInfoOpen(true)} hitSlop={10}>
          <Ionicons name="information-circle-outline" size={24} color={tc('#111', 'fg')} />
        </TouchableOpacity>
      </View>

      {pinnedMsg ? (
        <View style={styles.pinnedBar}>
          <Ionicons name="pin" size={14} color={tc('#370372', 'fg')} />
          <Text style={styles.pinnedText} numberOfLines={1}>{pinnedMsg.text}</Text>
        </View>
      ) : null}

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={tc('#370372', 'fg')} />
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(m) => m._id}
            contentContainerStyle={styles.listContent}
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
            renderItem={({ item }) => {
              const own = resolveMessageOwnership(item, myUid);
              const isMe = own.isMine;
              return (
                <Pressable
                  onLongPress={() => setReactTarget(item)}
                  style={[styles.row, isMe ? styles.rowRight : styles.rowLeft]}
                >
                  <View style={[styles.bubble, isMe ? styles.myBubble : styles.otherBubble]}>
                    {!isMe ? (
                      <Text style={styles.senderName}>{item.senderName || 'Member'}</Text>
                    ) : null}
                    <Text style={[styles.msgText, isMe ? styles.myText : styles.otherText]}>
                      {item.text}
                    </Text>
                    <View style={styles.metaRow}>
                      {item.isEncrypted ? (
                        <Ionicons
                          name="lock-closed"
                          size={10}
                          color={isMe ? 'rgba(255,255,255,0.65)' : tc('#888', 'fg')}
                        />
                      ) : null}
                      <Text style={[styles.time, isMe ? styles.myTime : styles.otherTime]}>
                        {new Date(item.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </Text>
                      {isMe ? (
                        <Ionicons
                          name={item.failed ? 'alert-circle' : item.pending ? 'time-outline' : 'checkmark'}
                          size={12}
                          color={item.failed ? '#FF3B30' : 'rgba(255,255,255,0.75)'}
                        />
                      ) : null}
                    </View>
                    {item.reactions?.length ? (
                      <View style={styles.reactRow}>
                        {item.reactions.map((r, i) => (
                          <Text key={`${r.userId}-${i}`} style={styles.reactPill}>{r.emoji}</Text>
                        ))}
                      </View>
                    ) : null}
                  </View>
                </Pressable>
              );
            }}
            ListEmptyComponent={
              <View style={styles.center}>
                <Ionicons name="lock-closed" size={28} color="#1F8A4C" />
                <Text style={styles.emptyText}>
                  Messages in this group are end-to-end encrypted with Sender Keys.
                </Text>
              </View>
            }
          />
        )}

        <View
          style={[
            styles.composer,
            androidComposerPad !== undefined && {
              paddingBottom: androidComposerPad,
            },
          ]}
        >
          <TextInput
            value={input}
            onChangeText={(t) => {
              setInput(t);
              if (socket?.connected) {
                socket.emit('group:typing', { groupId, isTyping: t.length > 0 });
              }
            }}
            placeholder="Message group…"
            placeholderTextColor={tc('#888', 'fg')}
            style={styles.input}
            multiline
            maxLength={4000}
          />
          <TouchableOpacity
            style={[styles.sendBtn, (!input.trim() || sending) && { opacity: 0.45 }]}
            onPress={() => void onSend()}
            disabled={!input.trim() || sending}
          >
            <Ionicons name="send" size={18} color={btnFg()} />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      <Modal visible={!!reactTarget} transparent animationType="fade" onRequestClose={() => setReactTarget(null)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setReactTarget(null)}>
          <View style={styles.actionCard}>
            <View style={styles.emojiStrip}>
              {QUICK_REACTIONS.map((emoji) => (
                <TouchableOpacity key={emoji} onPress={() => reactTarget && void onReact(reactTarget, emoji)}>
                  <Text style={styles.emoji}>{emoji}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity style={styles.actionBtn} onPress={() => reactTarget && void onPin(reactTarget)}>
              <Ionicons name="pin-outline" size={18} color={tc('#111', 'fg')} />
              <Text style={styles.actionText}>Pin message</Text>
            </TouchableOpacity>
          </View>
        </Pressable>
      </Modal>

      <Modal visible={infoOpen} transparent animationType="slide" onRequestClose={() => setInfoOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setInfoOpen(false)}>
          <Pressable style={styles.infoSheet} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.infoTitle}>{group?.name}</Text>
            <Text style={styles.infoSub}>
              {group?.members.length || 0} members · Sender Key v{group?.senderKeyVersion || 1}
            </Text>
            {group?.myRole === 'admin' ? (
              <View style={styles.timerRow}>
                {TIMER_OPTIONS.map((t) => (
                  <TouchableOpacity
                    key={t.sec}
                    style={[
                      styles.timerChip,
                      group.disappearingTtlSec === t.sec && styles.timerChipActive,
                    ]}
                    onPress={() => void onSetTimer(t.sec)}
                  >
                    <Text
                      style={[
                        styles.timerChipText,
                        group.disappearingTtlSec === t.sec && { color: btnFg() },
                      ]}
                    >
                      {t.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
            <View style={{ gap: 8, marginTop: 10 }}>
              {group?.members.map((m) => (
                <View key={m.userId} style={styles.memberRow}>
                  <WhatsAppAvatar name={m.name} photo={m.photo} size={36} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.memberName}>{m.name}{m.userId === myUid ? ' (You)' : ''}</Text>
                    <Text style={styles.sub}>{m.role}</Text>
                  </View>
                  {group.myRole === 'admin' && m.userId !== myUid ? (
                    <TouchableOpacity onPress={() => void onRemoveMember(m.userId)}>
                      <Text style={{ color: '#C62839', fontWeight: '600', fontSize: 13 }}>Remove</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ))}
            </View>
            <TouchableOpacity
              style={[styles.sendBtn, { width: '100%', borderRadius: 12, marginTop: 14, height: 42 }]}
              onPress={() => setInfoOpen(false)}
            >
              <Text style={{ color: btnFg(), fontWeight: '700' }}>Close</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: tc('#FFFFFF', 'bg') },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: tc('#E5E5EA', 'line'),
    },
    headerCenter: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    title: { fontSize: 16, fontWeight: '700', color: tc('#111', 'fg') },
    sub: { fontSize: 12, color: tc('#666', 'fg') },
    pinnedBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: tc('#F5F2FA', 'bg'),
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: tc('#E5E5EA', 'line'),
    },
    pinnedText: { flex: 1, fontSize: 13, color: tc('#333', 'fg') },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 },
    emptyText: { textAlign: 'center', fontSize: 13, color: tc('#666', 'fg') },
    listContent: { padding: 12, gap: 8 },
    row: { flexDirection: 'row', width: '100%' },
    rowRight: { justifyContent: 'flex-end' },
    rowLeft: { justifyContent: 'flex-start' },
    bubble: {
      maxWidth: '80%',
      paddingLeft: 13,
      paddingRight: 11,
      paddingTop: 8,
      paddingBottom: 7,
      borderRadius: 18,
    },
    myBubble: { backgroundColor: btnBg(), borderBottomRightRadius: 4 },
    otherBubble: { backgroundColor: tc('#F2F2F7', 'bg'), borderBottomLeftRadius: 4 },
    senderName: { fontSize: 11, fontWeight: '700', color: tc('#370372', 'fg'), marginBottom: 2 },
    msgText: { fontSize: 15, lineHeight: 20 },
    myText: { color: btnFg() },
    otherText: { color: tc('#111', 'fg') },
    metaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 3 },
    time: { fontSize: 10 },
    myTime: { color: 'rgba(255,255,255,0.7)' },
    otherTime: { color: tc('#777', 'fg') },
    reactRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 3, marginTop: 4 },
    reactPill: {
      fontSize: 12,
      backgroundColor: tc('#fff', 'bg'),
      borderRadius: 10,
      paddingHorizontal: 5,
      paddingVertical: 1,
      overflow: 'hidden',
    },
    composer: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      padding: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: tc('#E5E5EA', 'line'),
      backgroundColor: tc('#fff', 'bg'),
    },
    input: {
      flex: 1,
      minHeight: 40,
      maxHeight: 110,
      borderRadius: 20,
      paddingHorizontal: 14,
      paddingVertical: 9,
      fontSize: 15,
      backgroundColor: tc('#F2F2F7', 'bg'),
      color: tc('#111', 'fg'),
    },
    sendBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: btnBg(),
      alignItems: 'center',
      justifyContent: 'center',
    },
    modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 },
    actionCard: { backgroundColor: tc('#fff', 'bg'), borderRadius: 18, padding: 16, gap: 12 },
    emojiStrip: { flexDirection: 'row', justifyContent: 'space-around' },
    emoji: { fontSize: 26 },
    actionBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
    actionText: { fontSize: 15, fontWeight: '600', color: tc('#111', 'fg') },
    infoSheet: { backgroundColor: tc('#fff', 'bg'), borderRadius: 20, padding: 20 },
    infoTitle: { fontSize: 18, fontWeight: '700', color: tc('#111', 'fg') },
    infoSub: { fontSize: 13, color: tc('#666', 'fg'), marginTop: 2 },
    timerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
    timerChip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: tc('#F2F2F7', 'bg'),
    },
    timerChipActive: { backgroundColor: btnBg() },
    timerChipText: { fontSize: 12, fontWeight: '600', color: tc('#111', 'fg') },
    memberRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    memberName: { fontSize: 14, fontWeight: '600', color: tc('#111', 'fg') },
  }),
);
