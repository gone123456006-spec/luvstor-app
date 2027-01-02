import {
  ChatListSnapshot,
  ConversationItem,
  getChatListCache,
  setChatListCache,
} from './chatListCache';
import {
  getRememberedPeerProfile,
  isUsableName,
  isUsablePhoto,
  mergePeerProfile,
  rememberPeerProfile,
  resolvePeerPhoto,
} from './peerProfile';

export type ChatPreviewPatch = {
  otherUserId: string;
  /** Omit to leave the existing preview text unchanged (e.g. resetUnread only) */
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

export function isGenericChatPreviewPlaceholder(text?: string | null): boolean {
  const raw = String(text || '').trim();
  const t = raw.replace(/^you:\s*/i, '').trim().toLowerCase();
  return (
    !t ||
    t === 'message' ||
    t === 'new message' ||
    t === 'new massage' ||
    t === 'message unavailable' ||
    t === 'waiting for this message' ||
    t === '🔒 encrypted message' ||
    t === 'new encrypted message' ||
    t === 'tap to chat'
  );
}

export function messagePreviewText(msg: {
  type?: string;
  text?: string;
  viewOnce?: boolean;
}): string {
  if (msg.type === 'image') return msg.viewOnce ? '📷 Photo' : '📷 Photo';
  if (msg.type === 'audio') return '🎤 Voice message';
  if (msg.type === 'call') {
    const t = (msg.text || '').trim();
    if (t.toLowerCase().includes('video')) return t || '📹 Video call';
    return t || '📞 Voice call';
  }
  return (msg.text || '').trim() || 'Message';
}

function previewLabel(patch: ChatPreviewPatch): string {
  const text = patch.lastMessage ?? '';
  return patch.fromMe ? `You: ${text}` : text;
}

function bumpRow(
  rows: ConversationItem[],
  otherId: string,
  update: Partial<ConversationItem>,
): ConversationItem[] {
  const idx = rows.findIndex((r) => r.otherId === otherId);
  if (idx < 0) return rows;
  const row = { ...rows[idx], ...update };
  const rest = rows.filter((_, i) => i !== idx);
  return [row, ...rest];
}

/**
 * Returns the original array when the row is absent, so React can bail out of
 * re-rendering lists that did not actually change.
 */
function patchRows(
  rows: ConversationItem[],
  otherId: string,
  update: Partial<ConversationItem>,
): ConversationItem[] {
  if (!rows.some((r) => r.otherId === otherId)) return rows;
  return rows.map((r) => (r.otherId === otherId ? { ...r, ...update } : r));
}

/**
 * WhatsApp keep-archived:
 * - New messages stay in Archive (do not jump to All)
 * - Archive row gets preview + unread badge
 * - Main lists only update when the chat is not archived
 */
export function applyChatListPreviewPatch(
  snapshot: Pick<
    ChatListSnapshot,
    'conversations' | 'friendRows' | 'requestRows' | 'onlineRows' | 'archiveRows'
  >,
  patch: ChatPreviewPatch,
): Pick<
  ChatListSnapshot,
  'conversations' | 'friendRows' | 'requestRows' | 'onlineRows' | 'archiveRows'
> {
  const otherId = String(patch.otherUserId);
  const at = patch.lastMessageAt ?? Date.now();
  const touchPreview = patch.lastMessage !== undefined;
  const rawLastMessage = touchPreview
    ? previewLabel({ ...patch, lastMessage: patch.lastMessage || '' })
    : undefined;

  const archivedExisting = (snapshot.archiveRows || []).find(
    (r) => r.otherId === otherId,
  );

  const existing =
    snapshot.conversations.find((r) => r.otherId === otherId) ||
    snapshot.friendRows.find((r) => r.otherId === otherId) ||
    snapshot.requestRows.find((r) => r.otherId === otherId) ||
    archivedExisting;

  const isIncomingPlaceholder =
    rawLastMessage != null && isGenericChatPreviewPlaceholder(rawLastMessage);
  const hasRealExisting =
    !!existing?.lastMessage &&
    !isGenericChatPreviewPlaceholder(existing.lastMessage);
  const keepExistingPreview = isIncomingPlaceholder && hasRealExisting;
  const lastMessage =
    rawLastMessage == null
      ? undefined
      : keepExistingPreview
        ? existing!.lastMessage
        : !existing && isIncomingPlaceholder
          ? 'Tap to chat'
          : rawLastMessage;

  // Mark-read / profile-only patches must never invent a blank "User · Message" row.
  if (!existing && !(touchPreview && lastMessage)) {
    return snapshot;
  }

  const unreadFor = (prev: number) => {
    if (patch.resetUnread) return 0;
    if (patch.incrementUnread) return prev + 1;
    return prev;
  };

  // Merge peer identity keyed by otherUserId — never wipe good name/DP with empty
  const remembered = getRememberedPeerProfile(otherId);
  const peer = mergePeerProfile(
    otherId,
    {
      name: isUsableName(existing?.name) ? existing?.name : remembered?.name,
      photo: isUsablePhoto(existing?.photo) ? existing?.photo : remembered?.photo,
      gender: existing?.gender || remembered?.gender,
    },
    otherId,
    {
      name: patch.name,
      photo: patch.photo,
      gender: patch.gender,
    },
  );
  if (isUsableName(peer.name) || isUsablePhoto(peer.photo)) {
    rememberPeerProfile(otherId, peer);
  }

  const sameMsgId =
    !!patch.lastMessageId &&
    !!existing?.lastMessageId &&
    patch.lastMessageId === existing.lastMessageId;

  const rowUpdate: Partial<ConversationItem> = {
    unread: unreadFor(existing?.unread ?? 0),
    ...(touchPreview && lastMessage != null
      ? keepExistingPreview
        ? {
            lastMessage: existing!.lastMessage,
            ...(sameMsgId
              ? {
                  lastMessageFromMe:
                    patch.fromMe !== undefined
                      ? !!patch.fromMe
                      : existing!.lastMessageFromMe,
                  lastMessageDelivered:
                    !!existing!.lastMessageDelivered ||
                    !!patch.delivered ||
                    !!patch.read,
                  lastMessageRead: !!existing!.lastMessageRead || !!patch.read,
                  lastMessageUndelivered: !!patch.undelivered,
                }
              : null),
          }
        : {
            lastMessage,
            lastMessageAt: at,
            lastMessageFromMe: !!patch.fromMe,
            ...(patch.lastMessageId ? { lastMessageId: patch.lastMessageId } : null),
            lastMessageDelivered: !!patch.delivered || !!patch.read,
            lastMessageRead: !!patch.read,
            lastMessageUndelivered: !!patch.undelivered,
          }
      : null),
    ...(isUsableName(peer.name) ? { name: peer.name! } : null),
    ...(isUsablePhoto(peer.photo)
      ? { photo: resolvePeerPhoto(peer.photo) }
      : null),
    ...(peer.gender ? { gender: peer.gender } : null),
  };

  // Keep archived — WhatsApp "Keep chats archived"
  if (archivedExisting) {
    return {
      conversations: snapshot.conversations,
      friendRows: snapshot.friendRows,
      requestRows: snapshot.requestRows,
      onlineRows: patchRows(snapshot.onlineRows, otherId, {
        ...(touchPreview
          ? {
              lastMessage: patch.fromMe
                ? 'You sent a message'
                : lastMessage || archivedExisting.lastMessage,
              lastMessageAt: at,
            }
          : null),
        unread: unreadFor(
          snapshot.onlineRows.find((r) => r.otherId === otherId)?.unread ??
            archivedExisting.unread ??
            0,
        ),
      }),
      archiveRows: bumpRow(snapshot.archiveRows || [], otherId, rowUpdate),
    };
  }

  const baseRow: ConversationItem = existing
    ? { ...existing, ...rowUpdate }
    : {
        otherId,
        name: isUsableName(peer.name) ? peer.name! : 'User',
        photo: isUsablePhoto(peer.photo) ? resolvePeerPhoto(peer.photo) : '',
        gender: peer.gender || '',
        isOnline: false,
        lastMessage: lastMessage || 'Message',
        lastMessageAt: at,
        lastMessageFromMe: !!patch.fromMe,
        ...(patch.lastMessageId ? { lastMessageId: patch.lastMessageId } : null),
        lastMessageDelivered: !!patch.delivered || !!patch.read,
        lastMessageRead: !!patch.read,
        lastMessageUndelivered: !!patch.undelivered,
        unread: patch.incrementUnread ? 1 : 0,
        category: 'stranger',
      };

  let conversations = bumpRow(snapshot.conversations, otherId, rowUpdate);
  if (!conversations.some((r) => r.otherId === otherId)) {
    conversations = [baseRow, ...conversations];
  }

  const syncLists = (rows: ConversationItem[]) => {
    if (!rows.some((r) => r.otherId === otherId)) return rows;
    return bumpRow(rows, otherId, rowUpdate);
  };

  return {
    conversations,
    friendRows: syncLists(snapshot.friendRows),
    requestRows: syncLists(snapshot.requestRows),
    onlineRows: patchRows(snapshot.onlineRows, otherId, {
      ...(touchPreview
        ? {
            lastMessage: patch.fromMe
              ? 'You sent a message'
              : lastMessage ||
                existing?.lastMessage ||
                'Message',
            lastMessageAt: at,
          }
        : null),
      unread: unreadFor(
        snapshot.onlineRows.find((r) => r.otherId === otherId)?.unread ??
          existing?.unread ??
          0,
      ),
    }),
    archiveRows: snapshot.archiveRows || [],
  };
}

/**
 * Monotonically upgrade delivery/read receipts for the sender's last message
 * across all chat-list buckets (single gray → double gray → double blue).
 */
export function applyChatListReceiptPatch(
  snapshot: Pick<
    ChatListSnapshot,
    'conversations' | 'friendRows' | 'requestRows' | 'onlineRows' | 'archiveRows'
  >,
  receipt: {
    otherUserId: string;
    messageIds?: string[];
    delivered?: boolean;
    read?: boolean;
  },
): Pick<
  ChatListSnapshot,
  'conversations' | 'friendRows' | 'requestRows' | 'onlineRows' | 'archiveRows'
> {
  const targetId = String(receipt.otherUserId || '').trim();
  if (!targetId) return snapshot;
  const idSet =
    Array.isArray(receipt.messageIds) && receipt.messageIds.length
      ? new Set(receipt.messageIds.map(String))
      : null;

  const updateList = (rows: ConversationItem[]): ConversationItem[] => {
    let changed = false;
    const next = rows.map((row) => {
      if (row.otherId !== targetId) return row;
      if (!row.lastMessageFromMe) return row;
      if (idSet && row.lastMessageId && !idSet.has(row.lastMessageId)) {
        return row;
      }
      const nextRead = !!(row.lastMessageRead || receipt.read);
      const nextDelivered = !!(
        row.lastMessageDelivered ||
        row.lastMessageRead ||
        receipt.delivered ||
        receipt.read
      );
      const nextUndelivered = nextDelivered || nextRead ? false : row.lastMessageUndelivered;
      if (
        nextRead === !!row.lastMessageRead &&
        nextDelivered === !!row.lastMessageDelivered &&
        nextUndelivered === row.lastMessageUndelivered
      ) {
        return row;
      }
      changed = true;
      return {
        ...row,
        lastMessageDelivered: nextDelivered,
        lastMessageRead: nextRead,
        lastMessageUndelivered: nextUndelivered,
      };
    });
    return changed ? next : rows;
  };

  return {
    conversations: updateList(snapshot.conversations),
    friendRows: updateList(snapshot.friendRows),
    requestRows: updateList(snapshot.requestRows),
    onlineRows: updateList(snapshot.onlineRows),
    archiveRows: updateList(snapshot.archiveRows || []),
  };
}

export function pushChatPreviewToCache(
  sessionVersion: number,
  snapshot: Pick<
    ChatListSnapshot,
    'conversations' | 'friendRows' | 'requestRows' | 'onlineRows' | 'archiveRows'
  >,
  patch: ChatPreviewPatch,
) {
  const next = applyChatListPreviewPatch(snapshot, patch);
  setChatListCache({ ...next, sessionVersion, loaded: true });
  return next;
}

/** True if this chat is currently in the Archive list cache */
export function isArchivedInChatCache(
  sessionVersion: number,
  otherUserId: string,
): boolean {
  const id = String(otherUserId || '');
  if (!id) return false;
  const snap = getChatListCache(sessionVersion);
  return (snap.archiveRows || []).some((r) => r.otherId === id);
}
