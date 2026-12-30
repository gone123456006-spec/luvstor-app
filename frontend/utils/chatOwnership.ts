/**
 * Centralized, strict message ownership & bubble alignment utility.
 *
 * CRITICAL SECURITY & UX INVARIANT:
 *   - Ownership is ALWAYS determined by comparing authenticated user IDs.
 *   - NEVER compares usernames, display names, emails, or avatars.
 *   - My messages ALWAYS align RIGHT (`sender: 'me'`, `alignment: 'right'`).
 *   - Received messages ALWAYS align LEFT (`sender: 'other'`, `alignment: 'left'`).
 *   - Fails closed (returns `'other'` / `'left'`) when IDs are missing or ambiguous.
 *
 * Kept pure & dependency-free so Node.js test runners and React Native share it verbatim.
 */

export type MessageOwnershipResult = {
  isMine: boolean;
  sender: 'me' | 'other';
  alignment: 'right' | 'left';
  senderId: string;
};

/**
 * Safely extracts a normalized ID string from:
 *   - raw string IDs
 *   - MongoDB ObjectId instances (with `toHexString()` or custom `toString()`)
 *   - populated user documents (`{ _id, name, ... }` or `{ id, ... }`)
 * Returns `''` when absent or invalid — NEVER returns `"[object Object]"`.
 */
export function extractUserId(input: unknown): string {
  if (input == null) return '';
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed || trimmed === '[object Object]' || trimmed === 'undefined' || trimmed === 'null') {
      return '';
    }
    return trimmed;
  }
  if (typeof input === 'number') {
    return Number.isFinite(input) ? String(input) : '';
  }
  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    if (typeof obj.toHexString === 'function') {
      const hex = String(obj.toHexString()).trim();
      return hex && hex !== '[object Object]' ? hex : '';
    }
    if (obj._id !== undefined && obj._id !== input) {
      const nested = extractUserId(obj._id);
      if (nested) return nested;
    }
    if (obj.id !== undefined && obj.id !== input) {
      const nested = extractUserId(obj.id);
      if (nested) return nested;
    }
    if (typeof obj.toString === 'function' && obj.toString !== Object.prototype.toString) {
      const s = String(obj.toString()).trim();
      if (s && s !== '[object Object]') return s;
    }
  }
  return '';
}

/**
 * Single source of truth for bubble ownership & direction.
 * Checks `msg.senderId` strictly against `authenticatedUserId`.
 */
export function resolveMessageOwnership(
  msg: { senderId?: unknown; from?: unknown; sender?: unknown } | null | undefined,
  authenticatedUserId: unknown,
): MessageOwnershipResult {
  const myUid = extractUserId(authenticatedUserId);
  const rawSenderId = msg ? extractUserId(msg.senderId ?? msg.from) : '';

  if (myUid && rawSenderId) {
    const isMine = rawSenderId === myUid;
    return {
      isMine,
      sender: isMine ? 'me' : 'other',
      alignment: isMine ? 'right' : 'left',
      senderId: rawSenderId,
    };
  }

  // Fail closed — never guess ownership from display names or stale booleans
  return {
    isMine: false,
    sender: 'other',
    alignment: 'left',
    senderId: rawSenderId,
  };
}

/**
 * Re-evaluates `sender` on every message and nested `replyTo` using
 * `authenticatedUserId`. Used after cache hydration, refresh, reconnect,
 * or account switching so stale/inverted bubble directions are impossible.
 */
export function reconcileMessageListOwnership<
  T extends { senderId?: unknown; sender?: 'me' | 'other'; replyTo?: unknown },
>(messages: T[], authenticatedUserId: unknown): T[] {
  const myUid = extractUserId(authenticatedUserId);
  if (!Array.isArray(messages) || !messages.length || !myUid) return messages || [];

  return messages.map((msg) => {
    const own = resolveMessageOwnership(msg, myUid);
    const hasSenderId = own.senderId.length > 0;
    const nextSender: 'me' | 'other' = hasSenderId ? own.sender : msg.sender || 'other';

    let nextReplyTo = msg.replyTo;
    if (msg.replyTo && typeof msg.replyTo === 'object') {
      const rt = msg.replyTo as { senderId?: unknown; sender?: 'me' | 'other' };
      const rtOwn = resolveMessageOwnership(rt, myUid);
      if (rtOwn.senderId.length > 0) {
        nextReplyTo = {
          ...rt,
          senderId: rtOwn.senderId,
          sender: rtOwn.sender,
        };
      }
    }

    return {
      ...msg,
      ...(hasSenderId ? { senderId: own.senderId } : {}),
      sender: nextSender,
      ...(msg.replyTo !== undefined ? { replyTo: nextReplyTo } : {}),
    };
  });
}
