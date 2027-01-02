/**
 * Typed REST client helpers for enterprise WhatsApp/Instagram chat features:
 * reactions, edits, pins, disappearing timers, honest delivery acks, and groups.
 */
import { apiRequest } from './api';

export type GroupMember = {
  userId: string;
  role: 'admin' | 'member';
  joinedAt?: string;
  muted?: boolean;
  name: string;
  photo: string;
  gender?: string;
  isOnline?: boolean;
  lastSeen?: string | null;
  publicId?: string;
};

export type GroupSummary = {
  _id: string;
  roomId: string;
  conversationType: 'group';
  name: string;
  description: string;
  avatar: string;
  createdBy: string;
  pinnedMessageIds: string[];
  disappearingTtlSec: number;
  senderKeyVersion: number;
  lastMessageAt: string;
  unreadCount?: number;
  members: GroupMember[];
  myRole: 'admin' | 'member';
  lastMessage?: {
    _id: string;
    senderId: string;
    text: string;
    type: string;
    isEncrypted?: boolean;
    senderKeyEnvelope?: Record<string, any>;
    createdAt: string;
  } | null;
};

export async function ackMessagesDelivered(token: string, messageIds: string[]): Promise<void> {
  if (!messageIds.length) return;
  await apiRequest('/api/chat/ack-delivered', token, {
    method: 'POST',
    body: JSON.stringify({ messageIds }),
  }).catch(() => {});
}

export async function toggleMessageReaction(
  token: string,
  messageId: string,
  emoji: string,
): Promise<{ reactions: { userId: string; emoji: string; createdAt?: string }[] }> {
  return apiRequest(`/api/chat/messages/${messageId}/react`, token, {
    method: 'POST',
    body: JSON.stringify({ emoji }),
  });
}

export async function editChatMessage(
  token: string,
  messageId: string,
  body: {
    text?: string;
    isEncrypted?: boolean;
    senderDeviceId?: string | null;
    encryptedPayloads?: unknown[];
    senderKeyEnvelope?: unknown;
  },
): Promise<{ ok: boolean; editedAt: string }> {
  return apiRequest(`/api/chat/messages/${messageId}`, token, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export async function pinMessage(token: string, messageId: string): Promise<{ pinnedMessageIds: string[] }> {
  return apiRequest(`/api/chat/pin/${messageId}`, token, { method: 'POST' });
}

export async function unpinMessage(token: string, messageId: string): Promise<{ pinnedMessageIds: string[] }> {
  return apiRequest(`/api/chat/pin/${messageId}`, token, { method: 'DELETE' });
}

export async function setDisappearingTimer(
  token: string,
  otherUserId: string,
  ttlSec: 0 | 86400 | 604800 | 7776000,
): Promise<{ ttlSec: number }> {
  return apiRequest(`/api/chat/disappearing/${otherUserId}`, token, {
    method: 'POST',
    body: JSON.stringify({ ttlSec }),
  });
}

export async function fetchConversationMeta(
  token: string,
  otherUserId: string,
): Promise<{ pinnedMessageIds: string[]; disappearingTtlSec: number; muted: boolean; archived: boolean; pinned?: boolean }> {
  return apiRequest(`/api/chat/meta/${otherUserId}`, token);
}

export async function pinConversation(
  token: string,
  otherUserId: string,
  pinned: boolean,
): Promise<{ ok: boolean; pinned: boolean; pinnedAt: string | null }> {
  return apiRequest(`/api/chat/pin-conversation/${otherUserId}`, token, {
    method: 'POST',
    body: JSON.stringify({ pinned }),
  });
}

// ── Groups ───────────────────────────────────────────────────────────────

export async function fetchMyGroups(token: string): Promise<GroupSummary[]> {
  const res = (await apiRequest('/api/groups', token)) as { groups?: GroupSummary[] };
  return Array.isArray(res?.groups) ? res.groups : [];
}

export async function createGroup(
  token: string,
  input: { name: string; description?: string; memberIds: string[] },
): Promise<GroupSummary> {
  const res = (await apiRequest('/api/groups', token, {
    method: 'POST',
    body: JSON.stringify(input),
  })) as { group: GroupSummary };
  return res.group;
}

export async function fetchGroupDetail(token: string, groupId: string): Promise<GroupSummary> {
  const res = (await apiRequest(`/api/groups/${groupId}`, token)) as { group: GroupSummary };
  return res.group;
}

export async function updateGroup(
  token: string,
  groupId: string,
  patch: { name?: string; description?: string; disappearingTtlSec?: number },
): Promise<GroupSummary> {
  const res = (await apiRequest(`/api/groups/${groupId}`, token, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })) as { group: GroupSummary };
  return res.group;
}

export async function addGroupMembers(
  token: string,
  groupId: string,
  memberIds: string[],
): Promise<GroupSummary> {
  const res = (await apiRequest(`/api/groups/${groupId}/members`, token, {
    method: 'POST',
    body: JSON.stringify({ memberIds }),
  })) as { group: GroupSummary };
  return res.group;
}

export async function removeGroupMember(
  token: string,
  groupId: string,
  memberId: string,
): Promise<{ ok: boolean; senderKeyVersion: number }> {
  return apiRequest(`/api/groups/${groupId}/members/${memberId}`, token, { method: 'DELETE' });
}

export async function fetchGroupMessages(
  token: string,
  groupId: string,
  params?: { before?: string; limit?: number; markRead?: boolean },
): Promise<any[]> {
  const qs = new URLSearchParams();
  if (params?.before) qs.set('before', params.before);
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.markRead) qs.set('markRead', '1');
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = (await apiRequest(`/api/groups/${groupId}/messages${suffix}`, token)) as {
    messages?: any[];
  };
  return Array.isArray(res?.messages) ? res.messages : [];
}

export async function sendGroupMessage(
  token: string,
  groupId: string,
  body: Record<string, unknown>,
): Promise<{ message: any }> {
  return apiRequest(`/api/groups/${groupId}/messages`, token, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function fetchPendingSenderKeys(token: string, groupId: string): Promise<any[]> {
  const res = (await apiRequest(`/api/groups/${groupId}/sender-keys`, token)) as {
    envelopes?: any[];
  };
  return Array.isArray(res?.envelopes) ? res.envelopes : [];
}

export async function forwardMessage(
  token: string,
  payload: {
    targetUserId?: string;
    targetGroupId?: string;
    text?: string;
    type?: string;
    mediaUrl?: string | null;
    isEncrypted?: boolean;
    encryptionVersion?: number;
    senderDeviceId?: string | null;
    encryptedPayloads?: unknown[];
    senderKeyEnvelope?: unknown;
    encryptedMedia?: boolean;
    fileName?: string | null;
    fileSize?: number | null;
    mimeType?: string | null;
    durationSec?: number | null;
  },
): Promise<{ ok: boolean; message: any }> {
  return apiRequest('/api/chat/forward', token, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
