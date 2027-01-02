import AsyncStorage from '@react-native-async-storage/async-storage';

export type ChatCategory = 'friend' | 'request' | 'stranger';

export type ConversationItem = {
  otherId: string;
  name: string;
  photo: string;
  gender: string;
  isOnline: boolean;
  lastMessage: string;
  lastMessageAt: number;
  lastMessageId?: string;
  lastMessageFromMe?: boolean;
  lastMessageDelivered?: boolean;
  lastMessageRead?: boolean;
  lastMessageUndelivered?: boolean;
  unread: number;
  category: ChatCategory;
  relationshipStatus?: string;
  requestType?: 'incoming_like' | 'mutual_match' | 'outgoing_like';
  areFriends?: boolean;
  iLiked?: boolean;
  theyLiked?: boolean;
  privacyHidden?: boolean;
  iBlocked?: boolean;
  theyBlocked?: boolean;
  discoverPremiumLocked?: boolean;
  pinned?: boolean;
  pinnedAt?: string | null;
  muted?: boolean;
  disappearingTtlSec?: number;
};

export type ChatFilterKey =
  | 'All'
  | 'Unread'
  | 'Friend'
  | 'Request'
  | 'Groups'
  | 'Online'
  | 'Archive';

export type ChatListSnapshot = {
  conversations: ConversationItem[];
  friendRows: ConversationItem[];
  requestRows: ConversationItem[];
  onlineRows: ConversationItem[];
  archiveRows: ConversationItem[];
  activeFilter: ChatFilterKey;
  searchQuery: string;
  loaded: boolean;
  sessionVersion: number;
  at: number;
};

type ChatListSnapshotPersisted = ChatListSnapshot & {
  accountEmail?: string;
};

const empty = (sessionVersion = -1): ChatListSnapshot => ({
  conversations: [],
  friendRows: [],
  requestRows: [],
  onlineRows: [],
  archiveRows: [],
  activeFilter: 'All',
  searchQuery: '',
  loaded: false,
  sessionVersion,
  at: 0,
});

let snapshot: ChatListSnapshot = empty();
let persistEmail: string | null = null;

function storageKey(email: string) {
  return `chat_list_cache:${String(email || '').trim().toLowerCase()}`;
}

export function getChatListCache(sessionVersion: number): ChatListSnapshot {
  if (snapshot.sessionVersion !== sessionVersion) {
    if (snapshot.sessionVersion >= 0) {
      snapshot = empty(sessionVersion);
    } else {
      snapshot = { ...snapshot, sessionVersion };
    }
  }
  return snapshot;
}

export function setChatListCache(partial: Partial<ChatListSnapshot>) {
  snapshot = {
    ...snapshot,
    ...partial,
    loaded:
      partial.loaded ??
      (snapshot.loaded ||
        (partial.conversations?.length ?? 0) > 0 ||
        (partial.friendRows?.length ?? 0) > 0 ||
        (partial.requestRows?.length ?? 0) > 0 ||
        (partial.archiveRows?.length ?? 0) > 0),
    at: Date.now(),
  };

  if (persistEmail && snapshot.loaded) {
    void AsyncStorage.setItem(
      storageKey(persistEmail),
      JSON.stringify({ ...snapshot, accountEmail: persistEmail }),
    ).catch(() => {});
  }
}

export function clearChatListCache() {
  // Clear memory only — keep per-email disk cache so chats restore on next login
  snapshot = empty();
  persistEmail = null;
}

function mergeFreshRows(
  diskRows: ConversationItem[],
  liveRows: ConversationItem[],
): ConversationItem[] {
  if (!liveRows.length) return diskRows;
  if (!diskRows.length) return liveRows;
  const byId = new Map<string, ConversationItem>();
  for (const r of diskRows) {
    if (r?.otherId) byId.set(r.otherId, r);
  }
  for (const r of liveRows) {
    if (!r?.otherId) continue;
    const prev = byId.get(r.otherId);
    if (!prev || (r.lastMessageAt || 0) >= (prev.lastMessageAt || 0)) {
      byId.set(r.otherId, {
        ...prev,
        ...r,
        unread: Math.max(prev?.unread || 0, r.unread || 0),
      });
    } else {
      byId.set(r.otherId, {
        ...prev,
        unread: Math.max(prev.unread || 0, r.unread || 0),
      });
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const ap = !!a.pinned;
    const bp = !!b.pinned;
    if (ap !== bp) return ap ? -1 : 1;
    if (ap && bp) {
      const pa = a.pinnedAt ? new Date(a.pinnedAt).getTime() : 0;
      const pb = b.pinnedAt ? new Date(b.pinnedAt).getTime() : 0;
      if (pa !== pb) return pb - pa;
    }
    return (b.lastMessageAt || 0) - (a.lastMessageAt || 0);
  });
}

/** Load last chat list for this account from disk (instant restore without clobbering live patches). */
export async function hydrateChatListCache(
  email: string,
  sessionVersion: number,
): Promise<ChatListSnapshot> {
  persistEmail = String(email || '').trim().toLowerCase() || null;
  if (!persistEmail) {
    snapshot = empty(sessionVersion);
    return snapshot;
  }

  const liveSameSession =
    snapshot.sessionVersion === sessionVersion
      ? snapshot
      : empty(sessionVersion);

  try {
    const raw = await AsyncStorage.getItem(storageKey(persistEmail));
    if (raw) {
      const parsed = JSON.parse(raw) as ChatListSnapshotPersisted;
      const conversations = mergeFreshRows(
        Array.isArray(parsed.conversations) ? parsed.conversations : [],
        liveSameSession.conversations,
      );
      const friendRows = mergeFreshRows(
        Array.isArray(parsed.friendRows) ? parsed.friendRows : [],
        liveSameSession.friendRows,
      );
      const requestRows = mergeFreshRows(
        Array.isArray(parsed.requestRows) ? parsed.requestRows : [],
        liveSameSession.requestRows,
      );
      const archiveRows = mergeFreshRows(
        Array.isArray(parsed.archiveRows) ? parsed.archiveRows : [],
        liveSameSession.archiveRows,
      );
      snapshot = {
        conversations,
        friendRows,
        requestRows,
        onlineRows: Array.isArray(parsed.onlineRows) ? parsed.onlineRows : [],
        archiveRows,
        activeFilter:
          liveSameSession.activeFilter ||
          (parsed.activeFilter as ChatFilterKey) ||
          'All',
        searchQuery: liveSameSession.searchQuery || parsed.searchQuery || '',
        loaded:
          conversations.length > 0 ||
          friendRows.length > 0 ||
          requestRows.length > 0 ||
          archiveRows.length > 0,
        sessionVersion,
        at: Math.max(parsed.at || 0, liveSameSession.at || 0) || Date.now(),
      };
      return snapshot;
    }
  } catch {
    /* ignore corrupt cache */
  }

  if (
    liveSameSession.conversations.length > 0 ||
    liveSameSession.friendRows.length > 0 ||
    liveSameSession.requestRows.length > 0 ||
    liveSameSession.archiveRows.length > 0
  ) {
    snapshot = { ...liveSameSession, sessionVersion, loaded: true };
    return snapshot;
  }

  snapshot = empty(sessionVersion);
  return snapshot;
}
