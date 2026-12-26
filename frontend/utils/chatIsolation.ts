/**
 * Strict conversation isolation helpers shared by chat screens and caches.
 * Kept dependency-free (pure TypeScript) so Node test runners can import it directly.
 */

export type ConversationScopedMessage = {
  senderId?: unknown;
  receiverId?: unknown;
  roomId?: unknown;
};

/** Canonical sorted room ID for a 1:1 conversation between two user IDs. */
export function canonicalRoomId(userA: string, userB: string): string {
  return [String(userA).trim(), String(userB).trim()].sort().join('_');
}

/**
 * Returns true ONLY when a raw API/socket message belongs strictly to the
 * 1:1 conversation between `myUserId` and `peerUserId`. Fails closed.
 */
export function belongsToConversation(
  msg: ConversationScopedMessage | null | undefined,
  myUserId: string | null | undefined,
  peerUserId: string | null | undefined,
): boolean {
  const me = String(myUserId || '').trim();
  const peer = String(peerUserId || '').trim();
  if (!msg || !me || !peer || me === peer) return false;

  const expectedRoom = canonicalRoomId(me, peer);
  const sender = msg.senderId != null ? String(msg.senderId).trim() : '';
  const receiver = msg.receiverId != null ? String(msg.receiverId).trim() : '';
  const room = msg.roomId != null ? String(msg.roomId).trim() : '';

  if (room && room !== expectedRoom) return false;

  if (sender && receiver) {
    return (
      (sender === me && receiver === peer) ||
      (sender === peer && receiver === me)
    );
  }

  if (room) {
    return room === expectedRoom;
  }

  return false;
}

/**
 * Returns true ONLY when a cached/UI message explicitly carries the
 * canonical `roomId` for `(myUserId, peerUserId)`.
 */
export function belongsToCachedRoom(
  msg: { roomId?: unknown } | null | undefined,
  myUserId: string | null | undefined,
  peerUserId: string | null | undefined,
): boolean {
  const me = String(myUserId || '').trim();
  const peer = String(peerUserId || '').trim();
  if (!msg || !me || !peer || me === peer) return false;
  const room = msg.roomId != null ? String(msg.roomId).trim() : '';
  if (!room) return false;
  return room === canonicalRoomId(me, peer);
}

let clientMsgSeq = 0;

/**
 * Generates a collision-free optimistic client message ID even when sending
 * dozens of messages within the same millisecond.
 */
export function makeClientMsgId(prefix = 'opt'): string {
  clientMsgSeq = (clientMsgSeq + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now()}-${clientMsgSeq}-${rand}`;
}

/**
 * Deterministic chronological sort by server timestamp with ID tie-breaker so
 * both devices always display the exact same message order.
 */
export function compareMessagesChronologically(
  a: { createdAt?: number; _id: string },
  b: { createdAt?: number; _id: string },
): number {
  const diff = (a.createdAt || 0) - (b.createdAt || 0);
  if (diff !== 0) return diff;
  return String(a._id).localeCompare(String(b._id));
}
