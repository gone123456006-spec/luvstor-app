import AsyncStorage from '@react-native-async-storage/async-storage';
import { runWhenIdle } from './idle';
import { chatHistoryKey } from './accountStorage';
import { apiRequest } from './api';
import { belongsToConversation, canonicalRoomId } from './chatIsolation';
import { reconcileMessageListOwnership } from './chatOwnership';
import { sealJsonForStorage, unsealJsonFromStorage } from './e2ee/keyStore';
import { normalizeEmail } from './normalizeEmail';

/** Serializable chat row — matches messages/[id].tsx ChatMsg */
export type CachedChatMsg = {
  _id: string;
  roomId?: string;
  /** Authenticated sender ID — single source of truth for bubble alignment */
  senderId?: string;
  receiverId?: string;
  sender: 'me' | 'other';
  text: string;
  type: 'text' | 'image' | 'video' | 'audio' | 'document' | 'call';
  mediaUrl?: string | null;
  mediaThumb?: string | null;
  localImageUri?: string;
  localVoiceUri?: string;
  encryptedMedia?: boolean;
  fileName?: string | null;
  fileSize?: number | null;
  mimeType?: string | null;
  durationSec?: number | null;
  isEncrypted?: boolean;
  reactions?: { userId: string; emoji: string; createdAt?: string }[];
  editedAt?: string | null;
  forwarded?: boolean;
  expiresAt?: string | null;
  replyTo?: CachedChatMsg;
  isDeleted?: boolean;
  createdAt: number;
  pending?: boolean;
  undelivered?: boolean;
  delivered?: boolean;
  read?: boolean;
  viewOnce?: boolean;
  viewOnceOpened?: boolean;
  failed?: boolean;
  callMeta?: Record<string, unknown>;
};

const THREAD_CACHE_VERSION = 3;

type StoredThread =
  | { v: number; roomId?: string; kind: 'mapped'; messages: CachedChatMsg[]; at: number }
  | { v: number; roomId?: string; kind: 'raw'; raw: unknown[]; at: number }
  | { v: number; roomId?: string; kind: 'encrypted'; blob: string; at: number };

type PendingThreadWrite = {
  email: string;
  chatId: string;
  roomId?: string;
  messages: CachedChatMsg[];
};

const memory = new Map<string, CachedChatMsg[]>();
/** Preloaded server rows not yet mapped (mapping needs the screen's mapper). */
const rawMemory = new Map<string, unknown[]>();
let persistEmail: string | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
const pendingWrites = new Map<string, PendingThreadWrite>();

function accountEmailOrNull(email?: string | null): string | null {
  const normalized = normalizeEmail(String(email || persistEmail || ''));
  return normalized || null;
}

function memKey(email: string | null | undefined, chatId: string): string | null {
  const acct = accountEmailOrNull(email);
  const id = String(chatId || '').trim();
  if (!acct || !id) return null;
  return `${acct}:${id}`;
}

export function clearAllThreadMemoryCache() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  pendingWrites.clear();
  memory.clear();
  rawMemory.clear();
  persistEmail = null;
}

export function setThreadCacheAccount(email: string | null | undefined) {
  const next = normalizeEmail(String(email || '')) || null;
  if (next !== persistEmail) {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    pendingWrites.clear();
    memory.clear();
    rawMemory.clear();
    persistEmail = next;
  }
}

export function isCorruptedPlaceholderBubble(
  m: Pick<CachedChatMsg, 'type' | 'text' | 'isEncrypted' | 'isDeleted'>,
): boolean {
  if (m.isDeleted) return false;
  if (m.type && m.type !== 'text') return false;
  const t = String(m.text || '').trim();
  if (m.isEncrypted && !t) return true;
  return (
    t === 'Message unavailable' ||
    t === 'New message' ||
    t === 'Waiting for this message' ||
    t === '🔒 Encrypted message'
  );
}

export function getThreadFromMemory(
  chatId: string,
  expectedRoomId?: string,
  email?: string | null,
): CachedChatMsg[] | undefined {
  const key = memKey(email, chatId);
  if (!key) return undefined;
  const rows = memory.get(key);
  if (!rows?.length) return undefined;
  const scoped = expectedRoomId
    ? rows.filter((m) => m.roomId === expectedRoomId)
    : rows;
  const clean = scoped.filter((m) => !isCorruptedPlaceholderBubble(m));
  return clean.length ? clean : undefined;
}

export function setThreadInMemory(
  chatId: string,
  messages: CachedChatMsg[],
  expectedRoomId?: string,
  email?: string | null,
) {
  const key = memKey(email, chatId);
  if (!key) return;
  const scoped = expectedRoomId
    ? messages.filter((m) => m.roomId === expectedRoomId)
    : messages;
  if (expectedRoomId && scoped.length !== messages.length) return;
  memory.set(key, scoped);
}

/** Raw preloaded rows for a thread, so the chat can paint on its first frame. */
export function getRawThreadFromMemory(
  chatId: string,
  email?: string | null,
): unknown[] | undefined {
  const key = memKey(email, chatId);
  if (!key) return undefined;
  const rows = rawMemory.get(key);
  return rows?.length ? rows : undefined;
}

async function decodeStoredThread(raw: string | null): Promise<StoredThread | null> {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredThread;
    if (parsed?.v !== THREAD_CACHE_VERSION) return null;
    if (parsed.kind === 'encrypted' && typeof parsed.blob === 'string') {
      const inner = await unsealJsonFromStorage<StoredThread>(parsed.blob);
      return inner || null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function rememberStored(email: string, chatId: string, raw: string | null) {
  if (!raw) return;
  const key = memKey(email, chatId);
  if (!key) return;
  void decodeStoredThread(raw).then((parsed) => {
    if (!parsed) return;
    if (parsed.kind === 'mapped' && Array.isArray(parsed.messages)) {
      if (!memory.has(key)) memory.set(key, parsed.messages);
    } else if (parsed.kind === 'raw' && Array.isArray(parsed.raw)) {
      rawMemory.set(key, parsed.raw);
    }
  });
}

export async function warmThreadsFromDisk(
  email: string | null | undefined,
  chatIds: string[],
): Promise<void> {
  const normalized = accountEmailOrNull(email);
  if (!normalized) return;
  const ids = [...new Set(chatIds.map(String).filter(Boolean))].filter((id) => {
    const key = memKey(normalized, id);
    return key != null && !memory.has(key) && !rawMemory.has(key);
  });
  if (!ids.length) return;
  try {
    const pairs = await AsyncStorage.multiGet(
      ids.map((id) => chatHistoryKey(normalized, id)),
    );
    pairs.forEach(([, value], i) => rememberStored(normalized, ids[i], value));
  } catch {
    /* storage unavailable */
  }
}

export async function hydrateThreadFromDisk(
  chatId: string,
  mapRaw?: (raw: unknown[], myUid: string) => CachedChatMsg[],
  myUid?: string,
  email?: string | null,
): Promise<CachedChatMsg[] | null> {
  const id = String(chatId);
  const normalized = accountEmailOrNull(email);
  if (!normalized) return null;

  const expectedRoom = myUid ? canonicalRoomId(myUid, id) : undefined;
  const cached = getThreadFromMemory(id, expectedRoom, normalized);
  if (cached?.length) {
    return myUid ? reconcileMessageListOwnership(cached, myUid) : cached;
  }

  const storageKey = chatHistoryKey(normalized, id);
  const key = memKey(normalized, id);
  if (!key) return null;

  try {
    const raw = await AsyncStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = await decodeStoredThread(raw);
    if (!parsed) {
      await AsyncStorage.removeItem(storageKey).catch(() => {});
      return null;
    }
    if (expectedRoom && parsed.roomId && parsed.roomId !== expectedRoom) {
      await AsyncStorage.removeItem(storageKey).catch(() => {});
      return null;
    }
    if (parsed.kind === 'mapped' && Array.isArray(parsed.messages)) {
      const scoped = (expectedRoom
        ? parsed.messages.filter((m) => m.roomId === expectedRoom)
        : parsed.messages
      ).filter((m) => !isCorruptedPlaceholderBubble(m));
      if (!scoped.length) {
        await AsyncStorage.removeItem(storageKey).catch(() => {});
        return null;
      }
      // Strictly recompute bubble ownership from senderId on every hydration
      const reconciled = myUid ? reconcileMessageListOwnership(scoped, myUid) : scoped;
      memory.set(key, reconciled);
      return reconciled;
    }
    if (parsed.kind === 'raw' && Array.isArray(parsed.raw) && mapRaw && myUid) {
      const filteredRaw = parsed.raw.filter((r) =>
        belongsToConversation(r as Record<string, unknown>, myUid, id),
      );
      if (!filteredRaw.length) {
        await AsyncStorage.removeItem(storageKey).catch(() => {});
        return null;
      }
      const mapped = reconcileMessageListOwnership(
        mapRaw(filteredRaw, myUid).map((m) => ({
          ...m,
          roomId: expectedRoom,
        })),
        myUid,
      );
      memory.set(key, mapped);
      return mapped;
    }
  } catch {
    /* corrupt cache */
  }
  return null;
}

const PERSIST_MAX_MESSAGES = 120;
const PERSIST_DEBOUNCE_MS = 1800;

export function schedulePersistThread(
  chatId: string,
  messages: CachedChatMsg[],
  email?: string | null,
  expectedRoomId?: string,
) {
  const id = String(chatId);
  const acct = accountEmailOrNull(email);
  if (!acct) return;
  if (persistEmail && acct !== persistEmail) return;

  if (expectedRoomId) {
    const filtered = messages.filter((m) => m.roomId === expectedRoomId);
    if (!filtered.length || filtered.length !== messages.length) {
      return;
    }
  } else if (!messages.length) {
    return;
  }

  const key = memKey(acct, id);
  if (!key) return;
  memory.set(key, messages);
  rawMemory.delete(key);
  pendingWrites.set(key, {
    email: acct,
    chatId: id,
    roomId: expectedRoomId,
    messages,
  });
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    void flushThreadWrites();
  }, PERSIST_DEBOUNCE_MS);
}

function stripOversizedThumbsForDisk(messages: CachedChatMsg[]): CachedChatMsg[] {
  return messages.map((m) => {
    if (typeof m.mediaThumb === 'string' && m.mediaThumb.length > 4096) {
      return { ...m, mediaThumb: undefined };
    }
    return m;
  });
}

async function flushThreadWrites() {
  persistTimer = null;
  const entries = Array.from(pendingWrites.values());
  pendingWrites.clear();
  if (!entries.length) return;
  runWhenIdle(() => {
    void Promise.all(
      entries.map(async (entry) => {
        try {
          const inner: StoredThread = {
            v: THREAD_CACHE_VERSION,
            roomId: entry.roomId,
            kind: 'mapped',
            messages: stripOversizedThumbsForDisk(entry.messages.slice(-PERSIST_MAX_MESSAGES)),
            at: Date.now(),
          };
          const sealed = await sealJsonForStorage(inner);
          const envelope: StoredThread = {
            v: THREAD_CACHE_VERSION,
            roomId: entry.roomId,
            kind: 'encrypted',
            blob: sealed,
            at: Date.now(),
          };
          await AsyncStorage.setItem(
            chatHistoryKey(entry.email, entry.chatId),
            JSON.stringify(envelope),
          );
        } catch {
          /* non-fatal */
        }
      }),
    );
  });
}

export async function preloadThreadRaw(
  email: string,
  chatId: string,
  token: string,
  myUserId?: string,
): Promise<void> {
  const normalized = accountEmailOrNull(email);
  const id = String(chatId);
  if (!normalized || !id) return;

  const key = memKey(normalized, id);
  if (!key || memory.has(key)) return;

  try {
    const existing = await AsyncStorage.getItem(chatHistoryKey(normalized, id));
    if (existing) {
      const parsed = await decodeStoredThread(existing);
      if (parsed) {
        rememberStored(normalized, id, existing);
        return;
      }
      await AsyncStorage.removeItem(chatHistoryKey(normalized, id)).catch(() => {});
    }
  } catch {
    /* continue */
  }

  try {
    const history: unknown[] = await apiRequest(`/api/chat/history/${id}`, token);
    if (persistEmail && normalized !== persistEmail) return;
    if (!Array.isArray(history) || !history.length) return;

    const scoped = history.filter((m) => {
      if (!m || typeof m !== 'object') return false;
      if (myUserId) {
        return belongsToConversation(m as Record<string, unknown>, myUserId, id);
      }
      const row = m as Record<string, unknown>;
      return String(row.senderId) === id || String(row.receiverId) === id;
    });
    if (!scoped.length) return;

    if (!memory.has(key)) rawMemory.set(key, scoped);
    const roomId = myUserId ? canonicalRoomId(myUserId, id) : undefined;
    const sealed = await sealJsonForStorage({
      v: THREAD_CACHE_VERSION,
      roomId,
      kind: 'raw',
      raw: scoped,
      at: Date.now(),
    });
    await AsyncStorage.setItem(
      chatHistoryKey(normalized, id),
      JSON.stringify({
        v: THREAD_CACHE_VERSION,
        roomId,
        kind: 'encrypted',
        blob: sealed,
        at: Date.now(),
      } satisfies StoredThread),
    );
  } catch {
    /* offline / error */
  }
}

export async function preloadRecentThreads(
  email: string,
  otherIds: string[],
  token: string,
  limit = 8,
  myUserId?: string,
): Promise<void> {
  const unique = [...new Set(otherIds.map(String).filter(Boolean))].slice(0, limit);
  await Promise.allSettled(
    unique.map((id) => preloadThreadRaw(email, id, token, myUserId)),
  );
}

export function appendMessageToThreadCache(
  chatId: string,
  msg: CachedChatMsg,
  expectedRoomId: string,
  email?: string | null,
  clientMsgId?: string | null,
) {
  const id = String(chatId || '').trim();
  const acct = accountEmailOrNull(email);
  if (!acct || !id || !expectedRoomId) return;
  if (persistEmail && acct !== persistEmail) return;
  if (msg.roomId !== expectedRoomId) return;
  if (isCorruptedPlaceholderBubble(msg)) return;

  const key = memKey(acct, id);
  if (!key) return;

  const existing = (memory.get(key) || []).filter(
    (m) => m.roomId === expectedRoomId && !isCorruptedPlaceholderBubble(m),
  );
  if (existing.some((m) => m._id === msg._id)) return;

  let next: CachedChatMsg[];
  if (clientMsgId) {
    const idx = existing.findIndex((m) => m._id === String(clientMsgId));
    if (idx !== -1) {
      next = [...existing];
      next[idx] = { ...existing[idx], ...msg };
    } else {
      next = [...existing, msg];
    }
  } else {
    next = [...existing, msg];
  }

  next.sort((a, b) => {
    const diff = (a.createdAt || 0) - (b.createdAt || 0);
    return diff !== 0 ? diff : String(a._id).localeCompare(String(b._id));
  });
  if (next.length > PERSIST_MAX_MESSAGES) {
    next = next.slice(-PERSIST_MAX_MESSAGES);
  }

  memory.set(key, next);
  rawMemory.delete(key);
  pendingWrites.set(key, {
    email: acct,
    chatId: id,
    roomId: expectedRoomId,
    messages: next,
  });
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    void flushThreadWrites();
  }, PERSIST_DEBOUNCE_MS);
}

/**
 * Monotonically update delivery/read ticks on cached outgoing messages so
 * reopening a chat thread shows double gray / double blue immediately.
 */
export function markThreadReceiptsInCache(
  chatId: string,
  receipt: {
    deliveredIds?: string[];
    readIds?: string[];
    markAllRead?: boolean;
  },
  email?: string | null,
) {
  const id = String(chatId || '').trim();
  const acct = accountEmailOrNull(email);
  if (!acct || !id) return;
  const key = memKey(acct, id);
  if (!key) return;
  const rows = memory.get(key);
  if (!rows?.length) return;

  const delSet =
    Array.isArray(receipt.deliveredIds) && receipt.deliveredIds.length
      ? new Set(receipt.deliveredIds.map(String))
      : null;
  const readSet =
    Array.isArray(receipt.readIds) && receipt.readIds.length
      ? new Set(receipt.readIds.map(String))
      : null;

  let changed = false;
  const next = rows.map((m) => {
    if (m.sender !== 'me' || m.undelivered) return m;
    const hitRead = !!receipt.markAllRead || !!(readSet && readSet.has(m._id));
    const hitDel = hitRead || !!(delSet && delSet.has(m._id));
    if (!hitDel && !hitRead) return m;
    const nextRead = !!(m.read || hitRead);
    const nextDelivered = !!(m.delivered || m.read || hitDel);
    const nextPending = nextDelivered || nextRead ? false : m.pending;
    if (
      nextRead === !!m.read &&
      nextDelivered === !!m.delivered &&
      nextPending === m.pending
    ) {
      return m;
    }
    changed = true;
    return {
      ...m,
      pending: nextPending,
      delivered: nextDelivered,
      read: nextRead,
      undelivered: false,
    };
  });

  if (!changed) return;
  memory.set(key, next);
  pendingWrites.set(key, {
    email: acct,
    chatId: id,
    roomId: next[0]?.roomId,
    messages: next,
  });
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    void flushThreadWrites();
  }, PERSIST_DEBOUNCE_MS);
}

export async function clearThreadCache(
  email: string | null | undefined,
  chatId: string,
): Promise<void> {
  const id = String(chatId);
  const normalized = accountEmailOrNull(email);
  const key = normalized ? `${normalized}:${id}` : null;
  if (key) {
    memory.delete(key);
    rawMemory.delete(key);
    pendingWrites.delete(key);
  }
  if (!normalized) return;
  try {
    const { chatHistoryKey: keyFn } = await import('./accountStorage');
    await AsyncStorage.removeItem(keyFn(normalized, id));
  } catch {
    /* ignore */
  }
}
