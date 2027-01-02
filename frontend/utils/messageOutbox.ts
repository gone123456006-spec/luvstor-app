/**
 * Persistent reliable outgoing message queue (WhatsApp-style outbox).
 *  - Deduplicates strictly by `clientMsgId`.
 *  - Retries with exponential backoff (1s → 2s → 4s → 8s → 16s → 30s).
 *  - Automatically flushes on reconnect or network restore.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export type OutboxItem = {
  userId?: string;
  clientMsgId: string;
  conversationType: 'direct' | 'group';
  targetId: string;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: number;
  createdAt: number;
  status: 'sending' | 'failed';
  lastError?: string;
};

const STORAGE_KEY = 'luvstor_msg_outbox_v1';
const BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000];

let cache: OutboxItem[] | null = null;
let flushing = false;

async function load(): Promise<OutboxItem[]> {
  if (cache) return cache;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    cache = Array.isArray(parsed) ? parsed : [];
  } catch {
    cache = [];
  }
  return cache;
}

async function persist(items: OutboxItem[]): Promise<void> {
  cache = items;
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(-150))).catch(() => {});
}

export function backoffDelayMs(attempts: number): number {
  const idx = Math.min(Math.max(0, attempts - 1), BACKOFF_MS.length - 1);
  return BACKOFF_MS[idx];
}

export async function enqueueOutboxMessage(item: Omit<OutboxItem, 'attempts' | 'nextRetryAt' | 'createdAt' | 'status' | 'maxAttempts'>): Promise<void> {
  const list = await load();
  if (list.some((x) => x.clientMsgId === item.clientMsgId)) return;
  const next: OutboxItem = {
    ...item,
    attempts: 0,
    maxAttempts: 6,
    nextRetryAt: Date.now(),
    createdAt: Date.now(),
    status: 'sending',
  };
  await persist([...list, next]);
}

export async function removeOutboxMessage(clientMsgId: string): Promise<void> {
  const list = await load();
  const filtered = list.filter((x) => x.clientMsgId !== clientMsgId);
  if (filtered.length !== list.length) await persist(filtered);
}

export async function getOutboxForTarget(
  targetId: string,
  userId?: string,
): Promise<OutboxItem[]> {
  const list = await load();
  return list.filter(
    (x) =>
      x.targetId === targetId &&
      (!userId || !x.userId || x.userId === userId),
  );
}

export async function flushOutbox(
  sender: (item: OutboxItem) => Promise<{ ok: boolean; error?: string }>,
  opts?: { userId?: string },
): Promise<{ sent: number; failed: number }> {
  if (flushing) return { sent: 0, failed: 0 };
  flushing = true;
  let sent = 0;
  let failed = 0;
  try {
    const list = [...(await load())];
    const now = Date.now();
    const keep: OutboxItem[] = [];
    const activeUserId = opts?.userId ? String(opts.userId) : '';

    for (const item of list) {
      // Never flush another account's queued messages on the current session
      if (activeUserId && item.userId && item.userId !== activeUserId) {
        keep.push(item);
        continue;
      }
      if (
        activeUserId &&
        !item.userId &&
        item.payload?.senderId &&
        String(item.payload.senderId) !== activeUserId
      ) {
        continue;
      }
      if (item.status === 'failed' || item.nextRetryAt > now) {
        keep.push(item);
        continue;
      }
      try {
        const res = await sender(item);
        if (res.ok) {
          sent += 1;
        } else {
          const attempts = item.attempts + 1;
          const isTerminal = attempts >= item.maxAttempts;
          if (isTerminal) failed += 1;
          keep.push({
            ...item,
            attempts,
            status: isTerminal ? 'failed' : 'sending',
            nextRetryAt: now + backoffDelayMs(attempts),
            lastError: res.error,
          });
        }
      } catch (err) {
        const attempts = item.attempts + 1;
        const isTerminal = attempts >= item.maxAttempts;
        if (isTerminal) failed += 1;
        keep.push({
          ...item,
          attempts,
          status: isTerminal ? 'failed' : 'sending',
          nextRetryAt: now + backoffDelayMs(attempts),
          lastError: (err as Error)?.message || 'Network error',
        });
      }
    }
    await persist(keep);
  } finally {
    flushing = false;
  }
  return { sent, failed };
}

export function resetOutboxMemoryCache(): void {
  cache = null;
}

export async function clearOutboxForUser(userId?: string | null): Promise<void> {
  if (!userId) {
    await clearOutbox();
    return;
  }
  const uid = String(userId);
  const list = await load();
  const remaining = list.filter((x) => x.userId && x.userId !== uid);
  await persist(remaining);
}

export async function clearOutbox(): Promise<void> {
  cache = [];
  await AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
}
