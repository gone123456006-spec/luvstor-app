import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  AppState,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { io, Socket } from 'socket.io-client';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from './AuthContext';
import { apiRequest, getApiBase } from '../utils/api';
import {
  subscribeRemoteServerChange,
  tryFailoverOnNetworkError,
} from '../utils/remoteServerConfig';
import { getAuthToken } from '../utils/auth';
import { fetchNotificationUnread } from '../utils/notifications';
import {
  getChatListCache,
  setChatListCache,
} from '../utils/chatListCache';
import {
  applyChatListPreviewPatch,
  applyChatListReceiptPatch,
  isArchivedInChatCache,
  messagePreviewText,
} from '../utils/chatListPreviewPatch';
import type { ChatListSnapshot } from '../utils/chatListCache';
import { canonicalRoomId } from '../utils/chatIsolation';
import { resolveMessageOwnership } from '../utils/chatOwnership';
import {
  isUsableName,
  isUsablePhoto,
  mergePeerProfile,
  rememberPeerProfile,
} from '../utils/peerProfile';
import {
  decryptDirectMessage,
  ensureE2EEReady,
  resetPeerRatchetSession,
} from '../utils/e2ee/sessionManager';
import { flushOutbox } from '../utils/messageOutbox';
import {
  appendMessageToThreadCache,
  markThreadReceiptsInCache,
  setThreadCacheAccount,
  type CachedChatMsg,
} from '../utils/threadCache';
import { resolveMediaUrl } from '../utils/media';
import WhatsAppAvatar from '../components/WhatsAppAvatar';
import { isPushTrayReady, presentChatMessageNotification } from '../utils/push';
import { refreshOnReconnect as refreshNearbyOnReconnect } from '../utils/nearbyStore';
import {
  loadNetwork,
  setConnectionRetryHandler,
  setSocketLinkState,
  startConnectivity,
} from '../utils/connectivity';

/** Away at least this long → verify the socket instead of trusting `connected`. */
const RESUME_PROBE_AFTER_MS = 8_000;
const RESUME_PROBE_TIMEOUT_MS = 4_000;
const REJECT_RETRY_BASE_MS = 2_000;
const REJECT_RETRY_MAX_MS = 30_000;

type ToastKind = 'message' | 'like' | 'unlike' | 'friends';

type ToastPayload = {
  id: string;
  kind: ToastKind;
  title: string;
  body: string;
  photo?: string;
  fromUserId?: string;
  gender?: string;
};

type ProfileUpdatePayload = {
  userId: string;
  publicId?: string;
  name?: string;
  bio?: string;
  photo?: string;
  coverPhoto?: string;
  photos?: string[];
  age?: number | null;
  gender?: string;
  height?: number | null;
  interests?: string[];
  relationshipGoal?: string;
  privacyHidden?: boolean;
};

export type FriendUpdatePayload = {
  fromUserId: string;
  fromName?: string;
  fromPhoto?: string;
  fromGender?: string;
  otherUserId?: string;
  action:
    | 'like'
    | 'unlike'
    | 'friends'
    | 'decline'
    | 'block'
    | 'unblock'
    | 'sync';
  status: string;
  silent?: boolean;
  privacyHidden?: boolean;
};

export type PresenceUpdatePayload = {
  userId: string;
  isOnline: boolean;
  lastSeen?: string | null;
};

export type ConversationDeletedPayload = {
  otherUserId: string;
};

export type ChatListPreviewPayload = {
  otherUserId: string;
  lastMessage?: string;
  lastMessageAt?: number;
  lastMessageId?: string;
  delivered?: boolean;
  read?: boolean;
  undelivered?: boolean;
  incrementUnread?: boolean;
  resetUnread?: boolean;
  fromMe?: boolean;
  name?: string;
  photo?: string;
  gender?: string;
};

type SocketContextValue = {
  socket: Socket | null;
  unreadCount: number;
  refreshUnread: () => Promise<void>;
  notifUnreadCount: number;
  refreshNotifUnread: (force?: boolean) => Promise<void>;
  /** Optimistic badge update (e.g. 0 right after "Clear all"). */
  setNotifUnreadLocal: (count: number) => void;
  notifTick: number;
  chatListTick: number;
  chatPreviewTick: number;
  lastChatListPreview: ChatListPreviewPayload | null;
  friendTick: number;
  lastFriendUpdate: FriendUpdatePayload | null;
  conversationDeletedTick: number;
  lastConversationDeleted: ConversationDeletedPayload | null;
  profileTick: number;
  lastProfileUpdate: ProfileUpdatePayload | null;
  /**
   * Presence arrives for every user constantly — a subscription instead of
   * context state, so it doesn't re-render every useSocket() consumer.
   */
  /**
   * Synchronous subscription fired immediately when SocketContext patches chatListCache.
   * Prevents double-incrementing unread counts and eliminates React batching lag on Chats list.
   */
  subscribeChatPreview: (
    listener: (
      next: Pick<
        ChatListSnapshot,
        'conversations' | 'friendRows' | 'requestRows' | 'onlineRows' | 'archiveRows'
      >,
      payload: ChatListPreviewPayload,
    ) => void,
  ) => () => void;
  /**
   * Synchronous subscription fired for every incoming/echoed chat:message event.
   * Allows the open conversation screen to render immediately without binding its
   * own delayed async socket listener.
   */
  subscribeChatMessage: (listener: (msg: any) => void) => () => void;
  /** Subscribe to live messaging events (reactions, edits, pins, disappearing, groups). */
  subscribeChatEvent: (
    listener: (event: string, payload: any) => void,
  ) => () => void;
  /** Explicitly register the peer ID currently open in messages/[id].tsx. */
  setActiveChatPeer: (peerId: string | null) => void;
  /** Keep nav badge strictly derived from the reconciled Chats list total. */
  syncUnreadFromChats: (totalUnread: number) => void;
  subscribePresence: (listener: (p: PresenceUpdatePayload) => void) => () => void;
  bumpProfileLocal: (payload: ProfileUpdatePayload) => void;
  bumpChatPreview: (payload: ChatListPreviewPayload) => void;
  /** WhatsApp: clear row + tab badge the moment a chat is opened / read */
  markChatAsRead: (otherUserId: string) => void;
};

const SocketContext = createContext<SocketContextValue | null>(null);

function socketBaseUrl() {
  // Resolved at connect time — an import-time snapshot can still be localhost on device
  const base = getApiBase();
  return base.replace(/\/api\/?$/, '') || base;
}

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { user, sessionVersion } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();

  const [socket, setSocket] = useState<Socket | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const prevUnreadRef = useRef(0);
  prevUnreadRef.current = unreadCount;
  const [notifUnreadCount, setNotifUnreadCount] = useState(0);
  const [notifTick, setNotifTick] = useState(0);
  const [chatListTick, setChatListTick] = useState(0);
  const [chatPreviewTick, setChatPreviewTick] = useState(0);
  const [lastChatListPreview, setLastChatListPreview] =
    useState<ChatListPreviewPayload | null>(null);
  const [friendTick, setFriendTick] = useState(0);
  const [lastFriendUpdate, setLastFriendUpdate] =
    useState<FriendUpdatePayload | null>(null);
  const [conversationDeletedTick, setConversationDeletedTick] = useState(0);
  const [lastConversationDeleted, setLastConversationDeleted] =
    useState<ConversationDeletedPayload | null>(null);
  const [profileTick, setProfileTick] = useState(0);
  const [lastProfileUpdate, setLastProfileUpdate] =
    useState<ProfileUpdatePayload | null>(null);
  const chatPreviewListenersRef = useRef(
    new Set<
      (
        next: Pick<
          ChatListSnapshot,
          'conversations' | 'friendRows' | 'requestRows' | 'onlineRows' | 'archiveRows'
        >,
        payload: ChatListPreviewPayload,
      ) => void
    >(),
  );
  const subscribeChatPreview = useCallback(
    (
      listener: (
        next: Pick<
          ChatListSnapshot,
          'conversations' | 'friendRows' | 'requestRows' | 'onlineRows' | 'archiveRows'
        >,
        payload: ChatListPreviewPayload,
      ) => void,
    ) => {
      chatPreviewListenersRef.current.add(listener);
      return () => {
        chatPreviewListenersRef.current.delete(listener);
      };
    },
    [],
  );
  const chatMessageListenersRef = useRef(new Set<(msg: any) => void>());
  const chatEventListenersRef = useRef(
    new Set<(event: string, payload: any) => void>(),
  );
  const subscribeChatMessage = useCallback(
    (listener: (msg: any) => void) => {
      chatMessageListenersRef.current.add(listener);
      return () => {
        chatMessageListenersRef.current.delete(listener);
      };
    },
    [],
  );
  const subscribeChatEvent = useCallback(
    (listener: (event: string, payload: any) => void) => {
      chatEventListenersRef.current.add(listener);
      return () => {
        chatEventListenersRef.current.delete(listener);
      };
    },
    [],
  );
  const activeChatPeerRef = useRef<string | null>(null);
  const lastSessionResetEmitRef = useRef<Map<string, number>>(new Map());
  const setActiveChatPeer = useCallback((peerId: string | null) => {
    const clean = peerId ? String(peerId).split(/[/?#]/)[0].trim() : null;
    activeChatPeerRef.current = clean || null;
  }, []);
  const syncUnreadFromChats = useCallback((totalUnread: number) => {
    const safe = Math.max(0, Number(totalUnread) || 0);
    prevUnreadRef.current = safe;
    setUnreadCount(safe);
  }, []);
  const authEmailRef = useRef<string | null>(user?.email ?? null);
  authEmailRef.current = user?.email ?? null;
  const presenceListenersRef = useRef(
    new Set<(p: PresenceUpdatePayload) => void>(),
  );
  const subscribePresence = useCallback(
    (listener: (p: PresenceUpdatePayload) => void) => {
      presenceListenersRef.current.add(listener);
      return () => {
        presenceListenersRef.current.delete(listener);
      };
    },
    [],
  );
  const presenceMapRef = useRef(new Map<string, boolean>());
  const [toast, setToast] = useState<ToastPayload | null>(null);

  const toastAnim = useRef(new Animated.Value(-120)).current;
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  const bumpChatList = useCallback(() => {
    setChatListTick((n) => n + 1);
  }, []);

  const bumpChatPreview = useCallback(
    (payload: ChatListPreviewPayload): Pick<
      ChatListSnapshot,
      'conversations' | 'friendRows' | 'requestRows' | 'onlineRows' | 'archiveRows'
    > | null => {
      let patched: Pick<
        ChatListSnapshot,
        'conversations' | 'friendRows' | 'requestRows' | 'onlineRows' | 'archiveRows'
      > | null = null;
      // Persist into chat cache immediately (even if Chat tab is not focused)
      try {
        const current = getChatListCache(sessionVersion);
        const next = applyChatListPreviewPatch(current, payload);
        patched = next;
        setChatListCache({ ...next, sessionVersion, loaded: true });
        chatPreviewListenersRef.current.forEach((listener) => {
          try {
            listener(next, payload);
          } catch (err) {
            console.warn('[Socket] chatPreview listener failed:', err);
          }
        });
      } catch {
        /* ignore cache write errors */
      }
      setLastChatListPreview(payload);
      setChatPreviewTick((n) => n + 1);
      return patched;
    },
    [sessionVersion],
  );

  const markChatAsRead = useCallback(
    (otherUserId: string) => {
      const id = String(otherUserId || '');
      if (!id) return;
      const snap = getChatListCache(sessionVersion);
      const row =
        snap.conversations.find((r) => r.otherId === id) ||
        snap.friendRows.find((r) => r.otherId === id) ||
        snap.requestRows.find((r) => r.otherId === id) ||
        (snap.archiveRows || []).find((r) => r.otherId === id) ||
        snap.onlineRows.find((r) => r.otherId === id);
      const cleared = Math.max(0, Number(row?.unread) || 0);

      const patched = bumpChatPreview({
        otherUserId: id,
        resetUnread: true,
        name: row?.name,
        photo: row?.photo,
        gender: row?.gender,
      });

      if (patched && patched.conversations.length > 0) {
        const derived = patched.conversations.reduce(
          (sum, r) => sum + Math.max(0, Number(r.unread) || 0),
          0,
        );
        prevUnreadRef.current = derived;
        setUnreadCount(derived);
      } else if (cleared > 0) {
        setUnreadCount((n) => {
          const next = Math.max(0, n - cleared);
          prevUnreadRef.current = next;
          return next;
        });
      }
    },
    [sessionVersion, bumpChatPreview],
  );

  const bumpFriends = useCallback(() => {
    setFriendTick((n) => n + 1);
  }, []);

  const applyProfileUpdate = useCallback(
    (payload: ProfileUpdatePayload) => {
      if (!payload?.userId) return;
      const uid = String(payload.userId);
      const clearPhoto =
        !!payload.privacyHidden ||
        (payload.photo !== undefined &&
          payload.photo !== null &&
          !String(payload.photo || '').trim());

      // Keep global peer memory & chat list cache synchronized even when Chat tab isn't mounted
      if (
        clearPhoto ||
        isUsableName(payload.name) ||
        isUsablePhoto(payload.photo)
      ) {
        rememberPeerProfile(uid, {
          name: payload.name,
          photo: payload.photo,
          gender: payload.gender,
          clearPhoto,
        });
      }

      const cached = getChatListCache(sessionVersion);
      if (cached.loaded) {
        const patchRow = (item: any) => {
          if (String(item?.otherId || '') !== uid) return item;
          const privacy =
            !!item.privacyHidden || !!item.theyBlocked || !!payload.privacyHidden;
          const peer = mergePeerProfile(uid, item, uid, {
            name: payload.name,
            photo: payload.photo,
            gender: payload.gender,
            clearPhoto: privacy || clearPhoto,
          });
          return {
            ...item,
            name: peer.name || item.name,
            photo: privacy || clearPhoto ? '' : peer.photo || item.photo,
            gender: peer.gender || item.gender,
          };
        };
        setChatListCache({
          ...cached,
          conversations: cached.conversations.map(patchRow),
          friendRows: cached.friendRows.map(patchRow),
          requestRows: cached.requestRows.map(patchRow),
          onlineRows: cached.onlineRows.map(patchRow),
          archiveRows: (cached.archiveRows || []).map(patchRow),
          sessionVersion,
          loaded: true,
        });
      }

      setLastProfileUpdate(payload);
      setProfileTick((n) => n + 1);
    },
    [sessionVersion],
  );

  const bumpProfileLocal = useCallback(
    (payload: ProfileUpdatePayload) => {
      applyProfileUpdate(payload);
    },
    [applyProfileUpdate],
  );

  const unreadGateRef = useRef({ at: 0, inflight: false });
  const notifGateRef = useRef({ at: 0, inflight: false });

  const refreshUnread = useCallback(async () => {
    const g = unreadGateRef.current;
    if (g.inflight) return;
    if (Date.now() - g.at < 10_000) return;
    g.inflight = true;
    g.at = Date.now();
    try {
      const token = await getAuthToken();
      if (!token) {
        setUnreadCount(0);
        return;
      }
      const data: any = await apiRequest('/api/chat/unread-count', token);
      if (typeof data?.unread === 'number') {
        const changed = data.unread !== prevUnreadRef.current;
        prevUnreadRef.current = data.unread;
        setUnreadCount(data.unread);
        // Whenever the server badge differs, tell the Chats list to reconcile immediately
        if (changed) bumpChatList();
      }
    } catch {
      /* ignore */
    } finally {
      g.inflight = false;
    }
  }, [bumpChatList]);

  /** `force` skips the 8s throttle — use right after the user changes the list. */
  const refreshNotifUnread = useCallback(async (force = false) => {
    const g = notifGateRef.current;
    if (g.inflight) return;
    if (!force && Date.now() - g.at < 8_000) return;
    g.inflight = true;
    g.at = Date.now();
    try {
      const token = await getAuthToken();
      if (!token) {
        setNotifUnreadCount(0);
        return;
      }
      const count = await fetchNotificationUnread(token);
      setNotifUnreadCount(count);
    } catch {
      /* ignore */
    } finally {
      g.inflight = false;
    }
  }, []);

  const hideToast = useCallback(() => {
    Animated.timing(toastAnim, {
      toValue: -120,
      duration: 180,
      useNativeDriver: true,
    }).start(() => setToast(null));
  }, [toastAnim]);

  const showToast = useCallback(
    (payload: Omit<ToastPayload, 'id'>) => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
      const next = { ...payload, id: `${Date.now()}` };
      setToast(next);
      toastAnim.setValue(-120);
      Animated.spring(toastAnim, {
        toValue: 0,
        useNativeDriver: true,
        friction: 9,
        tension: 80,
      }).start();
      toastTimer.current = setTimeout(hideToast, 3500);
    },
    [hideToast, toastAnim],
  );

  /**
   * Only the id matters for the socket session. Depending on the whole user
   * object tore down and reconnected the socket on unrelated profile/token
   * updates, which delayed messages and duplicated listeners.
   */
  const rawUid = user?.id || (user as { _id?: string } | null)?._id;
  const authUserId = rawUid ? String(rawUid).trim() : null;
  const authUserIdRef = useRef<string | null>(authUserId);
  authUserIdRef.current = authUserId;
  /** Track when the latest handshake started so force-connect won't abort it. */
  const connectAttemptAtRef = useRef(0);
  /** The server answers presence:ping acks — older backends don't, so no probe. */
  const pingAckSupportedRef = useRef(false);
  /** Incremented whenever dynamic remote server config switches backend URLs. */
  const [serverSwitchTick, setServerSwitchTick] = useState(0);

  useEffect(() => {
    startConnectivity();
  }, []);

  useEffect(() => {
    return subscribeRemoteServerChange(() => {
      setServerSwitchTick((n) => n + 1);
    });
  }, []);

  // Keep global authenticated socket alive
  useEffect(() => {
    let cancelled = false;
    let active: Socket | null = null;
    /** This effect's user — used on cleanup to detect logout / account switch */
    const effectUserId = authUserId;

    (async () => {
      if (!authUserId) {
        setSocketLinkState('none');
        presenceMapRef.current.clear();
        setSocket(null);
        setUnreadCount(0);
        setNotifUnreadCount(0);
        return;
      }
      presenceMapRef.current.clear();
      const token = await getAuthToken();
      if (!token || cancelled) return;

      let lastTokenUsed = token;
      connectAttemptAtRef.current = Date.now();
      setSocketLinkState('connecting');
      active = io(socketBaseUrl(), {
        // Read on every (re)connect — the API renews the token in the background
        auth: (cb) => {
          void getAuthToken().then((latest) => {
            const resolved = latest || token;
            lastTokenUsed = resolved;
            cb({ token: resolved });
          });
        },
        // Prefer WebSocket, gracefully fall back to HTTP long-polling on networks/proxies that block WS upgrades
        transports: ['websocket', 'polling'],
        upgrade: true,
        rememberUpgrade: true,
        timeout: 15_000,
        reconnection: true,
        reconnectionDelay: 500,
        reconnectionDelayMax: 5_000,
        reconnectionAttempts: Infinity,
        // Single shared socket. Presence = server connection + heartbeat TTL,
        // not AppState. Short network blips reconnect without marking Offline.
        autoConnect: true,
      });

      // A server-side rejection stops socket.io's own reconnect loop; retry
      // with backoff unless the session itself is bad (the API signs out).
      let rejectAttempts = 0;
      let tokenRetryAttempts = 0;
      let rejectTimer: ReturnType<typeof setTimeout> | null = null;
      let everConnected = false;
      active.on('disconnect', (reason: string) => {
        if (cancelled || reason === 'io client disconnect') return;
        setSocketLinkState('disconnected');
      });
      active.on('connect_error', (err: Error) => {
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
          console.warn('[Socket] connect_error:', err?.message || err);
        }
        if (!cancelled) setSocketLinkState('disconnected');
        const s = active;
        if (!s || s.active || cancelled) return;
        if (/device mismatch|invalid token|no token/i.test(err?.message || '')) {
          // If the token was refreshed since our last attempt (e.g. device sync), retry once with the fresh token
          if (tokenRetryAttempts < 2) {
            void getAuthToken().then((latest) => {
              if (cancelled || !latest || latest === lastTokenUsed || s.connected) return;
              tokenRetryAttempts += 1;
              connectAttemptAtRef.current = Date.now();
              s.connect();
            });
          }
          return;
        }
        if (rejectAttempts >= 2) {
          void tryFailoverOnNetworkError(socketBaseUrl());
        }
        if (rejectTimer) clearTimeout(rejectTimer);
        const delay = Math.min(
          REJECT_RETRY_MAX_MS,
          REJECT_RETRY_BASE_MS * 2 ** Math.min(rejectAttempts, 5),
        );
        rejectAttempts += 1;
        rejectTimer = setTimeout(() => {
          rejectTimer = null;
          if (!cancelled && !s.connected) {
            connectAttemptAtRef.current = Date.now();
            s.connect();
          }
        }, delay);
      });
      active.on('connect', () => {
        setSocketLinkState('connected');
        rejectAttempts = 0;
        tokenRetryAttempts = 0;
        if (rejectTimer) {
          clearTimeout(rejectTimer);
          rejectTimer = null;
        }
        refreshUnread();
        refreshNotifUnread();
        // Bootstrap E2EE public keys + replenish one-time prekeys
        void getAuthToken().then((tk) => {
          if (tk && authUserId) {
            void ensureE2EEReady(authUserId, tk);
          }
        });
        // Flush queued outgoing messages with exponential backoff
        const s = active;
        void flushOutbox(async (item) => {
          if (!s?.connected) return { ok: false, error: 'Offline' };
          if (item.conversationType === 'direct') {
            return new Promise((resolve) => {
              s.timeout(10_000).emit('chat:message', item.payload, (err: Error | null, ack: any) => {
                if (err || !ack?.ok) resolve({ ok: false, error: err?.message || ack?.error });
                else resolve({ ok: true });
              });
            });
          }
          const tk = await getAuthToken();
          if (!tk) return { ok: false, error: 'No auth' };
          try {
            await apiRequest(`/api/groups/${item.targetId}/messages`, tk, {
              method: 'POST',
              body: JSON.stringify(item.payload),
            });
            return { ok: true };
          } catch (e: any) {
            return { ok: false, error: e?.message || 'Send failed' };
          }
        }, { userId: authUserId }).catch(() => {});
        // Server reachable again → retry a failed / stale Nearby load now
        refreshNearbyOnReconnect();
        // Chat events emitted while we were disconnected were lost — resync the list
        if (everConnected) bumpChatList();
        everConnected = true;
        try {
          s?.timeout(RESUME_PROBE_TIMEOUT_MS).emit('presence:ping', (err: Error | null) => {
            if (!err) pingAckSupportedRef.current = true;
          });
        } catch {
          /* ignore */
        }
      });

      active.on('notification:new', () => {
        setNotifTick((n) => n + 1);
        refreshNotifUnread();
      });

      // Server-side read state changed (e.g. a chat was opened elsewhere)
      active.on('notification:sync', () => {
        setNotifTick((n) => n + 1);
        refreshNotifUnread();
      });

      active.on('chat:notification', (payload: any) => {
        const fromId = String(payload?.from || '');
        if (!fromId || fromId === authUserId) return;
        const preview = payload.isEncrypted
          ? payload.preview ||
            (payload.type === 'image'
              ? '📷 Photo'
              : payload.type === 'video'
                ? '🎥 Video'
                : payload.type === 'audio'
                  ? '🎤 Voice message'
                  : payload.type === 'document'
                    ? '📄 Document'
                    : 'New message')
          : payload.preview ||
            (payload.type === 'image'
              ? '📷 Photo'
              : payload.type === 'video'
                ? '🎬 Video'
                : payload.type === 'audio'
                  ? '🎵 Voice message'
                  : payload.type === 'document'
                    ? '📎 Document'
                    : payload.text || 'New message');
        const onThatChat =
          activeChatPeerRef.current === fromId ||
          pathnameRef.current === `/messages/${fromId}` ||
          pathnameRef.current?.includes(`/messages/${fromId}`);

        // Archived chats: chat:message handles decrypted preview + single unread increment
        if (isArchivedInChatCache(sessionVersion, fromId)) {
          return;
        }

        // Main chats: chat:message owns preview + unread badge (avoids race that
        // wiped badges when this event arrived last with incrementUnread:false)
        if (onThatChat) return;

        // WhatsApp: while app is open + notifications allowed, post to the
        // system panel (local). FCM covers background / killed / locked.
        if (AppState.currentState === 'active' && isPushTrayReady()) {
          void presentChatMessageNotification({
            senderId: fromId,
            senderName: payload.fromName || 'New message',
            body: preview,
            senderPhoto: payload.fromPhoto || '',
            senderGender: payload.fromGender || '',
            roomId: payload.roomId ? String(payload.roomId) : undefined,
            messageId: payload.messageId
              ? String(payload.messageId)
              : undefined,
          });
          return;
        }

        // Fallback in-app toast when notification permission isn't granted
        showToast({
          kind: 'message',
          title: payload.fromName || 'New message',
          body: preview,
          photo: payload.fromPhoto || '',
          fromUserId: String(payload.from || ''),
          gender: payload.fromGender || '',
        });
      });

      // Forward rich messaging & group events synchronously
      for (const evtName of [
        'chat:reacted',
        'chat:edited',
        'chat:pinned',
        'chat:disappearing',
        'chat:pending-sync',
        'group:created',
        'group:updated',
        'group:removed',
        'group:rekey-required',
        'group:message',
        'group:sender-key',
        'group:typing',
      ]) {
        active.on(evtName, (evtPayload: any) => {
          if (evtName === 'chat:pending-sync') {
            bumpChatList();
            refreshUnread();
          }
          if (evtName === 'group:message' || evtName === 'group:created' || evtName === 'group:removed') {
            bumpChatList();
          }
          chatEventListenersRef.current.forEach((listener) => {
            try {
              listener(evtName, evtPayload);
            } catch (err) {
              console.warn(`[Socket] ${evtName} listener failed:`, err);
            }
          });
        });
      }

      const notifyPeerSessionReset = (peerUserId: string) => {
        if (!peerUserId || peerUserId === authUserId) return;
        const now = Date.now();
        const prev = lastSessionResetEmitRef.current.get(peerUserId) || 0;
        if (now - prev < 15_000) return;
        lastSessionResetEmitRef.current.set(peerUserId, now);
        try {
          active?.emit('e2ee:session-reset', { toUserId: peerUserId });
        } catch {
          /* ignore */
        }
        void getAuthToken().then((tk) => {
          if (tk && authUserId) {
            void ensureE2EEReady(authUserId, tk, { force: true });
          }
        });
      };

      active.on('e2ee:session-reset', (payload: any) => {
        const fromUserId = String(payload?.fromUserId || '').trim();
        if (!fromUserId || fromUserId === authUserId) return;
        const deviceId = payload?.deviceId ? String(payload.deviceId).trim() : null;
        void resetPeerRatchetSession(authUserId, fromUserId, deviceId);
      });

      active.on('chat:message', (msg: any) => {
        if (msg?.undelivered && String(msg.receiverId) === authUserId) {
          return;
        }
        const myId = authUserId;
        const own = resolveMessageOwnership(msg, myId);
        const senderId = own.senderId;
        const receiverId = String(msg?.receiverId || '').trim();
        if (!myId || !senderId || !receiverId) return;
        if (senderId !== myId && receiverId !== myId) return;
        const otherId = own.isMine ? receiverId : senderId;
        if (!otherId || otherId === myId) return;
        const expectedRoom = canonicalRoomId(myId, otherId);
        if (msg?.roomId && String(msg.roomId).trim() !== expectedRoom) return;

        const fromMe = own.isMine;

        // Honest delivery receipt: send ack ONLY after recipient device received the event!
        if (!fromMe && msg?._id && active?.connected) {
          try {
            active.emit('chat:delivered-ack', {
              messageIds: [String(msg._id)],
              roomId: expectedRoom,
            });
          } catch {
            /* best-effort */
          }
        }

        const handleDecrypted = (resolvedText: string, resolvedMsg: any) => {
          const onThatChat =
            activeChatPeerRef.current === otherId ||
            pathnameRef.current === `/messages/${otherId}` ||
            pathnameRef.current?.includes(`/messages/${otherId}`);
          const archived = isArchivedInChatCache(sessionVersion, otherId);
          const createdMs = Number.isFinite(new Date(resolvedMsg.createdAt).getTime())
            ? new Date(resolvedMsg.createdAt).getTime()
            : Date.now();

          try {
            const email = authEmailRef.current;
            if (email && resolvedMsg?._id) {
              setThreadCacheAccount(email);
              const isDeleted = Boolean(resolvedMsg.isDeleted);
              const mediaUrl = isDeleted
                ? null
                : resolveMediaUrl(resolvedMsg.mediaUrl) || resolvedMsg.mediaUrl || null;
              const cachedMsg: CachedChatMsg = {
                _id: String(resolvedMsg._id),
                roomId: expectedRoom,
                senderId,
                receiverId,
                sender: own.sender,
                text: isDeleted ? '' : resolvedText,
                type: resolvedMsg.type || 'text',
                mediaUrl,
                mediaThumb:
                  !isDeleted && !resolvedMsg.viewOnce && typeof resolvedMsg.mediaThumb === 'string'
                    ? resolvedMsg.mediaThumb
                    : undefined,
                localVoiceUri:
                  !isDeleted && resolvedMsg.type === 'audio' && mediaUrl
                    ? mediaUrl
                    : undefined,
                encryptedMedia: !!resolvedMsg.encryptedMedia,
                fileName: resolvedMsg.fileName || null,
                fileSize: resolvedMsg.fileSize ?? null,
                mimeType: resolvedMsg.mimeType || null,
                durationSec: resolvedMsg.durationSec ?? null,
                isEncrypted: !!resolvedMsg.isEncrypted,
                reactions: Array.isArray(resolvedMsg.reactions) ? resolvedMsg.reactions : [],
                editedAt: resolvedMsg.editedAt || null,
                forwarded: !!resolvedMsg.forwarded,
                expiresAt: resolvedMsg.expiresAt || null,
                viewOnce: !!resolvedMsg.viewOnce,
                viewOnceOpened: !!resolvedMsg.viewOnceOpened,
                callMeta: resolvedMsg.callMeta || undefined,
                createdAt: createdMs,
                pending: false,
                undelivered: !!resolvedMsg.undelivered,
                delivered: resolvedMsg.undelivered
                  ? false
                  : resolvedMsg.delivered === true || resolvedMsg.read === true,
                read: !!resolvedMsg.read && !resolvedMsg.undelivered,
                isDeleted,
              };
              appendMessageToThreadCache(
                otherId,
                cachedMsg,
                expectedRoom,
                email,
                resolvedMsg.clientMsgId ? String(resolvedMsg.clientMsgId) : null,
              );
            }
          } catch {
            /* thread cache is best-effort */
          }

          const enriched = {
            ...resolvedMsg,
            text: resolvedText,
            senderId,
          };
          chatMessageListenersRef.current.forEach((listener) => {
            try {
              listener(enriched);
            } catch (err) {
              console.warn('[Socket] chatMessage listener failed:', err);
            }
          });

          const peerProfile = fromMe
            ? {}
            : {
                name: resolvedMsg.fromName || resolvedMsg.senderName,
                photo: resolvedMsg.fromPhoto || resolvedMsg.senderPhoto,
                gender: resolvedMsg.fromGender || resolvedMsg.senderGender,
              };
          const patched = bumpChatPreview({
            otherUserId: otherId,
            lastMessage: messagePreviewText(enriched),
            lastMessageAt: createdMs,
            lastMessageId: String(resolvedMsg._id || ''),
            delivered: !resolvedMsg.undelivered && (resolvedMsg.delivered === true || resolvedMsg.read === true),
            read: !!resolvedMsg.read && !resolvedMsg.undelivered,
            undelivered: !!resolvedMsg.undelivered,
            incrementUnread: !fromMe && !onThatChat,
            resetUnread: fromMe || onThatChat,
            fromMe,
            ...peerProfile,
          });

          if (patched && patched.conversations.length > 0) {
            const derivedUnread = patched.conversations.reduce(
              (sum, r) => sum + Math.max(0, Number(r.unread) || 0),
              0,
            );
            prevUnreadRef.current = derivedUnread;
            setUnreadCount(derivedUnread);
          } else if (!archived && !fromMe && receiverId === myId && !onThatChat) {
            setUnreadCount((n) => {
              const next = n + 1;
              prevUnreadRef.current = next;
              return next;
            });
          }
        };

        const handleUndecryptableText = () => {
          if (!fromMe) notifyPeerSessionReset(senderId);
          const onThatChat =
            activeChatPeerRef.current === otherId ||
            pathnameRef.current === `/messages/${otherId}` ||
            pathnameRef.current?.includes(`/messages/${otherId}`);
          const archived = isArchivedInChatCache(sessionVersion, otherId);
          const createdMs = Number.isFinite(new Date(msg?.createdAt).getTime())
            ? new Date(msg.createdAt).getTime()
            : Date.now();
          const currentCache = getChatListCache(sessionVersion);
          const existingRow =
            currentCache.conversations.find((r) => r.otherId === otherId) ||
            currentCache.friendRows.find((r) => r.otherId === otherId) ||
            currentCache.requestRows.find((r) => r.otherId === otherId) ||
            (currentCache.archiveRows || []).find((r) => r.otherId === otherId);
          const hasRealExisting =
            !!existingRow?.lastMessage &&
            existingRow.lastMessage !== 'Message' &&
            existingRow.lastMessage !== 'New message' &&
            existingRow.lastMessage !== 'Tap to chat' &&
            existingRow.lastMessage !== 'Message unavailable' &&
            !/^you:\s*(message|new message|tap to chat|message unavailable)$/i.test(
              existingRow.lastMessage.trim(),
            );
          const peerProfile = fromMe
            ? {}
            : {
                name: msg?.fromName || msg?.senderName,
                photo: msg?.fromPhoto || msg?.senderPhoto,
                gender: msg?.fromGender || msg?.senderGender,
              };
          const patched = bumpChatPreview({
            otherUserId: otherId,
            ...(hasRealExisting ? {} : { lastMessage: 'Tap to chat' }),
            lastMessageAt: createdMs,
            lastMessageId: String(msg?._id || ''),
            delivered: !msg?.undelivered && (msg?.delivered === true || msg?.read === true),
            read: !!msg?.read && !msg?.undelivered,
            undelivered: !!msg?.undelivered,
            incrementUnread: !fromMe && !onThatChat,
            resetUnread: fromMe || onThatChat,
            fromMe,
            ...peerProfile,
          });
          if (patched && patched.conversations.length > 0) {
            const derivedUnread = patched.conversations.reduce(
              (sum, r) => sum + Math.max(0, Number(r.unread) || 0),
              0,
            );
            prevUnreadRef.current = derivedUnread;
            setUnreadCount(derivedUnread);
          } else if (!archived && !fromMe && receiverId === myId && !onThatChat) {
            setUnreadCount((n) => {
              const next = n + 1;
              prevUnreadRef.current = next;
              return next;
            });
          }
        };

        const isMediaType =
          msg?.type === 'image' ||
          msg?.type === 'video' ||
          msg?.type === 'audio' ||
          msg?.type === 'document';

        if (msg?.isEncrypted) {
          void decryptDirectMessage(myId, {
            _id: msg._id,
            senderId,
            receiverId,
            roomId: expectedRoom,
            senderDeviceId: msg.senderDeviceId,
            clientMsgId: msg.clientMsgId ? String(msg.clientMsgId) : null,
            editedAt: msg.editedAt || null,
            isEncrypted: true,
            encryptedPayloads: Array.isArray(msg?.encryptedPayloads) ? msg.encryptedPayloads : [],
          })
            .then((pt) => {
              if (pt != null) {
                let displayText = pt;
                let extra: Record<string, any> = {};
                try {
                  const parsed = JSON.parse(pt);
                  if (parsed && typeof parsed === 'object' && ('text' in parsed || 'mediaKey' in parsed || 'mediaDescriptor' in parsed)) {
                    displayText = String(parsed.text || '');
                    extra = parsed;
                  }
                } catch {
                  /* plain decrypted string */
                }
                handleDecrypted(displayText, { ...msg, ...extra });
                return;
              }
              if (isMediaType) {
                handleDecrypted(
                  messagePreviewText({ type: msg?.type, viewOnce: msg?.viewOnce }),
                  msg,
                );
                return;
              }
              handleUndecryptableText();
            })
            .catch(() => {
              if (isMediaType) {
                handleDecrypted(
                  messagePreviewText({ type: msg?.type, viewOnce: msg?.viewOnce }),
                  msg,
                );
                return;
              }
              handleUndecryptableText();
            });
        } else {
          handleDecrypted(msg.text || '', msg);
        }
      });

      active.on('chat:delivered', (payload: any) => {
        const by = String(payload?.by || '').trim();
        if (!by || by === authUserId) return;
        const messageIds = Array.isArray(payload?.messageIds)
          ? payload.messageIds.map(String).filter(Boolean)
          : undefined;
        markThreadReceiptsInCache(
          by,
          { deliveredIds: messageIds },
          authEmailRef.current,
        );
        try {
          const current = getChatListCache(sessionVersion);
          const next = applyChatListReceiptPatch(current, {
            otherUserId: by,
            messageIds,
            delivered: true,
          });
          setChatListCache({ ...next, sessionVersion, loaded: true });
          const receiptPatch: ChatListPreviewPayload = { otherUserId: by };
          chatPreviewListenersRef.current.forEach((listener) => {
            try {
              listener(next, receiptPatch);
            } catch (err) {
              console.warn('[Socket] chatPreview receipt listener failed:', err);
            }
          });
          setChatPreviewTick((n) => n + 1);
        } catch {
          /* ignore */
        }
      });

      active.on('chat:read', (payload: any) => {
        const by = String(payload?.by || '').trim();
        if (!by || by === authUserId) return;
        const messageIds = Array.isArray(payload?.messageIds)
          ? payload.messageIds.map(String).filter(Boolean)
          : undefined;
        markThreadReceiptsInCache(
          by,
          messageIds?.length ? { readIds: messageIds } : { markAllRead: true },
          authEmailRef.current,
        );
        try {
          const current = getChatListCache(sessionVersion);
          const next = applyChatListReceiptPatch(current, {
            otherUserId: by,
            messageIds,
            delivered: true,
            read: true,
          });
          setChatListCache({ ...next, sessionVersion, loaded: true });
          const receiptPatch: ChatListPreviewPayload = { otherUserId: by };
          chatPreviewListenersRef.current.forEach((listener) => {
            try {
              listener(next, receiptPatch);
            } catch (err) {
              console.warn('[Socket] chatPreview read listener failed:', err);
            }
          });
          setChatPreviewTick((n) => n + 1);
        } catch {
          /* ignore */
        }
      });

      active.on('friend:update', (payload: FriendUpdatePayload) => {
        setLastFriendUpdate(payload);
        bumpFriends();
        // Instant friend/request patch via friendTick — skip full chatList reload

        if (payload.silent || payload.action === 'sync') {
          return;
        }

        const openChatPath = `/messages/${payload.fromUserId}`;
        const onThatChat =
          pathnameRef.current === openChatPath ||
          pathnameRef.current?.includes(`/messages/${payload.fromUserId}`);

        if (onThatChat && payload.action === 'unlike') {
          // still toast lightly for unlike? skip if in that chat
        }

        if (payload.action === 'like') {
          showToast({
            kind: 'like',
            title: payload.fromName || 'Someone',
            body: 'liked you',
            photo: payload.fromPhoto || '',
            fromUserId: String(payload.fromUserId || ''),
            gender: payload.fromGender || '',
          });
        } else if (payload.action === 'unlike') {
          showToast({
            kind: 'unlike',
            title: payload.fromName || 'Someone',
            body: 'unliked you',
            photo: payload.fromPhoto || '',
            fromUserId: String(payload.fromUserId || ''),
            gender: payload.fromGender || '',
          });
        } else if (payload.action === 'friends') {
          showToast({
            kind: 'friends',
            title: payload.fromName || 'Someone',
            body: 'You are now friends!',
            photo: payload.fromPhoto || '',
            fromUserId: String(payload.fromUserId || ''),
            gender: payload.fromGender || '',
          });
        }
      });

      active.on('conversation:deleted', (payload: ConversationDeletedPayload) => {
        const otherUserId = String(payload?.otherUserId || '');
        if (!otherUserId) return;
        setLastConversationDeleted({ otherUserId });
        setConversationDeletedTick((n) => n + 1);
        refreshUnread();
      });

      active.on('profile:update', (payload: any) => {
        const uid = String(payload.userId || '');
        if (!uid) return;
        applyProfileUpdate({
          userId: uid,
          publicId: payload.publicId || '',
          // Only pass fields that were actually present — avoid wiping DP with ''
          ...(payload.name != null ? { name: String(payload.name) } : {}),
          ...(payload.bio != null ? { bio: String(payload.bio) } : {}),
          ...(payload.photo !== undefined
            ? { photo: payload.photo ? String(payload.photo) : '' }
            : {}),
          ...(payload.coverPhoto !== undefined
            ? { coverPhoto: payload.coverPhoto ? String(payload.coverPhoto) : '' }
            : {}),
          ...(Array.isArray(payload.photos) ? { photos: payload.photos } : {}),
          ...(payload.age !== undefined ? { age: payload.age ?? null } : {}),
          ...(payload.gender != null ? { gender: String(payload.gender) } : {}),
          ...(payload.height !== undefined
            ? { height: payload.height ?? null }
            : {}),
          ...(Array.isArray(payload.interests)
            ? { interests: payload.interests }
            : {}),
          ...(payload.relationshipGoal !== undefined
            ? { relationshipGoal: payload.relationshipGoal }
            : {}),
          ...(payload.privacyHidden !== undefined
            ? { privacyHidden: !!payload.privacyHidden }
            : {}),
        });
      });

      const applyPresence = (
        userId: any,
        isOnline: boolean,
        lastSeen?: string | null,
      ) => {
        const id = String(userId || '');
        if (!id) return;
        const online = !!isOnline;
        const prev = presenceMapRef.current.get(id);
        if (prev === online && lastSeen == null) return;
        presenceMapRef.current.set(id, online);
        const next = {
          userId: id,
          isOnline: online,
          ...(lastSeen != null ? { lastSeen: String(lastSeen) } : {}),
        };
        presenceListenersRef.current.forEach((listener) => {
          try {
            listener(next);
          } catch (err) {
            console.warn('[Socket] presence listener failed:', err);
          }
        });
      };

      active.on('user:online', (payload: any) => {
        applyPresence(payload?.userId, true, payload?.lastSeen);
      });

      active.on('user:offline', (payload: any) => {
        applyPresence(payload?.userId, false, payload?.lastSeen);
      });

      if (!cancelled) setSocket(active);
      refreshUnread();
      refreshNotifUnread();
    })();

    return () => {
      cancelled = true;
      if (toastTimer.current) clearTimeout(toastTimer.current);
      // Logout / account switch → immediate Offline. Same-user recreate
      // (sessionVersion) → disconnect only; server grace + reconnect avoids flicker.
      const stillSameUser = authUserIdRef.current === effectUserId;
      if (effectUserId && !stillSameUser && active?.connected) {
        try {
          active.emit('presence:away');
        } catch {
          /* ignore */
        }
      }
      active?.disconnect();
      setSocket(null);
    };
  }, [
    authUserId,
    sessionVersion,
    serverSwitchTick,
    bumpChatList,
    bumpChatPreview,
    bumpFriends,
    applyProfileUpdate,
    refreshUnread,
    refreshNotifUnread,
    showToast,
  ]);

  // Presence = server connection + heartbeat. Not AppState.
  // Network blips: do NOT emit away / disconnect — socket.io reconnects; server
  // grace TTL prevents Offline flicker. Logout uses presence:away (socket cleanup).
  useEffect(() => {
    if (!user) return;

    refreshUnread();
    refreshNotifUnread();

    let iv: ReturnType<typeof setInterval> | null = null;
    let presenceIv: ReturnType<typeof setInterval> | null = null;
    let networkSub: { remove: () => void } | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const start = () => {
      if (iv) return;
      iv = setInterval(() => {
        refreshUnread();
        refreshNotifUnread();
      }, 90_000);
    };
    const stop = () => {
      if (!iv) return;
      clearInterval(iv);
      iv = null;
    };

    const startPresence = () => {
      if (presenceIv) return;
      const sock = socket;
      if (sock?.connected) {
        try {
          sock.emit('presence:ping');
        } catch {
          /* ignore */
        }
      }
      // Keep pinging in background while JS is alive — server TTL covers kill.
      presenceIv = setInterval(() => {
        const s = socket;
        if (s?.connected) {
          try {
            s.emit('presence:ping');
          } catch {
            /* ignore */
          }
        }
      }, 35_000);
    };
    const stopPresence = () => {
      if (!presenceIv) return;
      clearInterval(presenceIv);
      presenceIv = null;
    };

    /**
     * After a background stint the socket can report `connected` over a TCP
     * connection the OS already dropped; heartbeats would only notice ~45 s
     * later. An unanswered ping drops the transport so socket.io reconnects now.
     */
    const probeConnection = (s: Socket) => {
      try {
        s.timeout(RESUME_PROBE_TIMEOUT_MS).emit('presence:ping', (err: Error | null) => {
          if (!err || cancelled || !s.connected) return;
          s.io.engine?.close();
        });
      } catch {
        /* ignore */
      }
    };

    /**
     * Network / app resume — reconnect + heartbeat (never marks Offline).
     * `force` skips socket.io's pending backoff wait and dials immediately.
     */
    const ensureConnected = (opts: { force?: boolean; awayMs?: number } = {}) => {
      if (cancelled) return;
      refreshUnread();
      refreshNotifUnread();
      start();
      const s = socket;
      if (s && !s.connected) {
        try {
          // Don't abort a fresh in-flight handshake started < 4s ago
          const handshakeInFlight =
            s.active && Date.now() - connectAttemptAtRef.current < 4_000;
          if (opts.force && !handshakeInFlight) {
            s.disconnect();
          }
          if (!handshakeInFlight) {
            connectAttemptAtRef.current = Date.now();
            s.connect();
          }
        } catch {
          /* ignore */
        }
      } else if (
        s &&
        pingAckSupportedRef.current &&
        (opts.awayMs ?? 0) >= RESUME_PROBE_AFTER_MS
      ) {
        probeConnection(s);
      }
      startPresence();
    };

    let pendingOpts: { force?: boolean; awayMs?: number } = {};
    const scheduleEnsureConnected = (opts: { force?: boolean; awayMs?: number } = {}) => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      pendingOpts = {
        force: pendingOpts.force || opts.force,
        awayMs: Math.max(pendingOpts.awayMs ?? 0, opts.awayMs ?? 0),
      };
      // Debounce Wi‑Fi ↔ cellular flaps so we don't thrash connect()
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        const run = pendingOpts;
        pendingOpts = {};
        ensureConnected(run);
      }, 400);
    };

    // Banner "Retry": dial now instead of waiting for the backoff timer
    setConnectionRetryHandler(() => {
      ensureConnected({ force: true });
      refreshNearbyOnReconnect();
    });

    let wasOffline = false;
    const applyNetworkState = (
      state: { isConnected?: boolean | null },
      opts: { force?: boolean; awayMs?: number } = {},
    ) => {
      if (state.isConnected === false) {
        // Do not stop heartbeats or emit away — brief Wi‑Fi↔cellular flaps
        // must not flicker Offline. Server TTL / disconnect grace decide Offline.
        wasOffline = true;
        return;
      }
      const back = wasOffline;
      wasOffline = false;
      scheduleEnsureConnected({ ...opts, force: opts.force || back });
    };

    void (async () => {
      try {
        const Network = loadNetwork();
        if (!Network) {
          if (!cancelled) ensureConnected();
          return;
        }
        const state = await Network.getNetworkStateAsync();
        if (cancelled) return;
        applyNetworkState(state);
      } catch {
        if (!cancelled) ensureConnected();
      }
    })();

    try {
      const Network = loadNetwork();
      if (Network) {
        networkSub = Network.addNetworkStateListener((state) => {
          applyNetworkState(state);
        });
      } else {
        ensureConnected();
      }
    } catch {
      ensureConnected();
    }

    // Foreground resume: restore Online ASAP when internet is back
    let backgroundAt = 0;
    const appSub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        const awayMs = backgroundAt ? Date.now() - backgroundAt : 0;
        backgroundAt = 0;
        const resume = { force: true, awayMs };
        void (async () => {
          try {
            const Network = loadNetwork();
            if (!Network) {
              ensureConnected(resume);
              return;
            }
            const state = await Network.getNetworkStateAsync();
            applyNetworkState(state, resume);
          } catch {
            ensureConnected(resume);
          }
        })();
        return;
      }
      if (next === 'background' && !backgroundAt) backgroundAt = Date.now();
      // background / inactive: keep socket + pings if the OS allows; no offline
      if (socket?.connected) startPresence();
    });

    const onDisconnect = (reason: string) => {
      if (reason === 'io client disconnect') return;
      stopPresence();
      // Transport drop (kill, server down, network): server grace TTL → Offline.
    };
    const onConnect = () => {
      startPresence();
    };
    socket?.on('disconnect', onDisconnect);
    socket?.on('connect', onConnect);
    if (socket?.connected) startPresence();

    return () => {
      cancelled = true;
      stop();
      stopPresence();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      networkSub?.remove();
      setConnectionRetryHandler(null);
      appSub.remove();
      socket?.off('disconnect', onDisconnect);
      socket?.off('connect', onConnect);
    };
  }, [user, sessionVersion, socket, refreshUnread, refreshNotifUnread]);

  const openToast = () => {
    if (!toast?.fromUserId) {
      hideToast();
      return;
    }
    const id = toast.fromUserId;
    const name = toast.title;
    const photo = toast.photo || '';
    const gender = toast.gender || '';
    hideToast();
    markChatAsRead(id);
    router.push({
      pathname: '/messages/[id]',
      params: {
        id,
        name,
        photo,
        gender,
        isOnline: 'false',
      },
    });
  };

  const value = useMemo(
    () => ({
      socket,
      unreadCount,
      refreshUnread,
      notifUnreadCount,
      refreshNotifUnread,
      setNotifUnreadLocal: setNotifUnreadCount,
      notifTick,
      chatListTick,
      chatPreviewTick,
      lastChatListPreview,
      friendTick,
      lastFriendUpdate,
      conversationDeletedTick,
      lastConversationDeleted,
      profileTick,
      lastProfileUpdate,
      subscribeChatPreview,
      subscribeChatMessage,
      subscribeChatEvent,
      setActiveChatPeer,
      syncUnreadFromChats,
      subscribePresence,
      bumpProfileLocal,
      bumpChatPreview,
      markChatAsRead,
    }),
    [
      socket,
      unreadCount,
      refreshUnread,
      notifUnreadCount,
      refreshNotifUnread,
      notifTick,
      chatListTick,
      chatPreviewTick,
      lastChatListPreview,
      friendTick,
      lastFriendUpdate,
      conversationDeletedTick,
      lastConversationDeleted,
      profileTick,
      lastProfileUpdate,
      subscribeChatPreview,
      subscribeChatMessage,
      subscribeChatEvent,
      setActiveChatPeer,
      syncUnreadFromChats,
      subscribePresence,
      bumpProfileLocal,
      bumpChatPreview,
      markChatAsRead,
    ],
  );

  return (
    <SocketContext.Provider value={value}>
      {children}
      {toast && (
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.toastWrap,
            { paddingTop: Math.max(insets.top, 8), transform: [{ translateY: toastAnim }] },
          ]}
        >
          <Pressable style={styles.toastCard} onPress={openToast}>
            <View style={styles.toastAvatarWrap}>
              <WhatsAppAvatar
                photo={toast.photo}
                name={toast.title}
                gender={toast.gender}
                size={44}
              />
              {toast.kind === 'like' || toast.kind === 'friends' ? (
                <View style={styles.toastBadge}>
                  <Ionicons name="heart" size={10} color="#fff" />
                </View>
              ) : toast.kind === 'unlike' ? (
                <View style={[styles.toastBadge, { backgroundColor: '#999' }]}>
                  <Ionicons name="heart-dislike" size={10} color="#fff" />
                </View>
              ) : null}
            </View>
            <View style={styles.toastTextWrap}>
              <Text style={styles.toastTitle} numberOfLines={1}>
                {toast.title}
              </Text>
              <Text style={styles.toastBody} numberOfLines={1}>
                {toast.body}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color="#BBB" />
          </Pressable>
        </Animated.View>
      )}
    </SocketContext.Provider>
  );
}

export function useSocket() {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error('useSocket must be used within SocketProvider');
  return ctx;
}

const styles = StyleSheet.create({
  toastWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 9999,
    paddingHorizontal: 10,
  },
  toastCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#EEE',
  },
  toastAvatarWrap: { position: 'relative' },
  toastBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FF4B6E',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#fff',
  },
  toastTextWrap: { flex: 1, minWidth: 0 },
  toastTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#111',
  },
  toastBody: {
    fontSize: 13,
    color: '#666',
    marginTop: 1,
  },
});
