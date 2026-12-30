const express = require('express');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const router = express.Router();
const auth = require('../middleware/auth');
const GroupConversation = require('../models/GroupConversation');
const Message = require('../models/Message');
const User = require('../models/User');
const { notifyUser } = require('../utils/realtime');
const { signMediaUrl } = require('../utils/mediaSign');
const { toPersistentMediaUrl } = require('../utils/mediaUrl');
const { markMediaPrivate } = require('../services/mediaStore');

const groupLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => (req.userId ? `grp:${req.userId}` : ipKeyGenerator(req.ip || '')),
});

const ALLOWED_TTL = new Set([0, 86400, 604800, 7776000]);

function isValidObjectId(id) {
  return typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id);
}

function groupRoomId(groupId) {
  return `group:${String(groupId)}`;
}

async function requireGroupMember(groupId, userId) {
  if (!isValidObjectId(String(groupId || ''))) {
    return { ok: false, status: 400, error: 'Invalid groupId' };
  }
  const group = await GroupConversation.findById(groupId);
  if (!group) {
    return { ok: false, status: 404, error: 'Group not found' };
  }
  const member = group.members.find((m) => String(m.userId) === String(userId));
  if (!member) {
    return { ok: false, status: 403, error: 'Not a member of this group' };
  }
  return { ok: true, group, member };
}

async function hydrateGroupSummary(group, viewerId) {
  const memberIds = group.members.map((m) => m.userId);
  const users = await User.find({ _id: { $in: memberIds } })
    .select('name photo gender isOnline lastSeen publicId')
    .lean();
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  return {
    _id: String(group._id),
    roomId: groupRoomId(group._id),
    conversationType: 'group',
    name: group.name,
    description: group.description || '',
    avatar: group.avatar || '',
    createdBy: String(group.createdBy),
    pinnedMessageIds: (group.pinnedMessageIds || []).map(String),
    disappearingTtlSec: group.disappearingTtlSec || 0,
    senderKeyVersion: group.senderKeyVersion || 1,
    lastMessageAt: group.lastMessageAt,
    members: group.members.map((m) => {
      const u = userMap.get(String(m.userId));
      return {
        userId: String(m.userId),
        role: m.role,
        joinedAt: m.joinedAt,
        muted: !!m.muted,
        name: u?.name || 'User',
        photo: u?.photo || '',
        gender: u?.gender || '',
        isOnline: !!u?.isOnline,
        lastSeen: u?.lastSeen || null,
        publicId: u?.publicId || '',
      };
    }),
    myRole:
      group.members.find((m) => String(m.userId) === String(viewerId))?.role || 'member',
  };
}

// POST /api/groups — create a new group conversation
router.post('/', auth, groupLimiter, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const description = String(req.body?.description || '').trim().slice(0, 300);
    const rawMembers = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];
    if (!name) return res.status(400).json({ error: 'Group name is required' });

    const myId = String(req.userId);
    const uniqueMemberIds = new Set([myId]);
    for (const id of rawMembers.slice(0, 100)) {
      const s = String(id || '').trim();
      if (isValidObjectId(s)) uniqueMemberIds.add(s);
    }
    if (uniqueMemberIds.size < 2) {
      return res.status(400).json({ error: 'Add at least 1 other member to create a group' });
    }

    const existingUsers = await User.find({ _id: { $in: [...uniqueMemberIds] } })
      .select('_id')
      .lean();
    const validSet = new Set(existingUsers.map((u) => String(u._id)));
    if (!validSet.has(myId) || validSet.size < 2) {
      return res.status(400).json({ error: 'Invalid group members' });
    }

    const members = [...validSet].map((id) => ({
      userId: new mongoose.Types.ObjectId(id),
      role: id === myId ? 'admin' : 'member',
      joinedAt: new Date(),
    }));

    const group = await GroupConversation.create({
      name,
      description,
      createdBy: req.userId,
      members,
      lastMessageAt: new Date(),
    });

    const summary = await hydrateGroupSummary(group, req.userId);
    const io = req.app.get('io');
    if (io) {
      for (const m of members) {
        notifyUser(io, m.userId, 'group:created', summary);
      }
    }

    res.status(201).json({ group: summary });
  } catch (err) {
    console.error('groups create error:', err);
    res.status(500).json({ error: 'Failed to create group' });
  }
});

// GET /api/groups — list caller's groups with last message & unread count
router.get('/', auth, groupLimiter, async (req, res) => {
  try {
    const myObjId = new mongoose.Types.ObjectId(req.userId);
    const groups = await GroupConversation.find({ 'members.userId': myObjId })
      .sort({ lastMessageAt: -1 })
      .limit(100)
      .lean();

    if (!groups.length) return res.json({ groups: [] });

    const groupIds = groups.map((g) => g._id);
    const [lastMsgs, unreadAgg] = await Promise.all([
      Message.aggregate([
        {
          $match: {
            conversationType: 'group',
            groupId: { $in: groupIds },
            isDeleted: { $ne: true },
            deletedFor: { $nin: [myObjId] },
          },
        },
        { $sort: { createdAt: -1 } },
        { $group: { _id: '$groupId', lastMessage: { $first: '$$ROOT' } } },
      ]),
      Message.aggregate([
        {
          $match: {
            conversationType: 'group',
            groupId: { $in: groupIds },
            senderId: { $ne: myObjId },
            isDeleted: { $ne: true },
            deletedFor: { $nin: [myObjId] },
            'readBy.userId': { $ne: myObjId },
          },
        },
        { $group: { _id: '$groupId', unread: { $sum: 1 } } },
      ]),
    ]);

    const lastMap = new Map(lastMsgs.map((r) => [String(r._id), r.lastMessage]));
    const unreadMap = new Map(unreadAgg.map((r) => [String(r._id), r.unread]));

    const summaries = await Promise.all(
      groups.map(async (g) => {
        const s = await hydrateGroupSummary(g, req.userId);
        const lm = lastMap.get(String(g._id)) || null;
        return {
          ...s,
          unreadCount: unreadMap.get(String(g._id)) || 0,
          lastMessage: lm
            ? {
                _id: String(lm._id),
                senderId: String(lm.senderId),
                text: lm.isEncrypted ? '' : lm.text || '',
                type: lm.type || 'text',
                isEncrypted: !!lm.isEncrypted,
                senderKeyEnvelope: lm.senderKeyEnvelope || undefined,
                createdAt: lm.createdAt,
              }
            : null,
        };
      }),
    );

    res.json({ groups: summaries });
  } catch (err) {
    console.error('groups list error:', err);
    res.status(500).json({ error: 'Failed to load groups' });
  }
});

// GET /api/groups/:groupId
router.get('/:groupId', auth, groupLimiter, async (req, res) => {
  try {
    const check = await requireGroupMember(req.params.groupId, req.userId);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
    const summary = await hydrateGroupSummary(check.group, req.userId);
    res.json({ group: summary });
  } catch (err) {
    console.error('group detail error:', err);
    res.status(500).json({ error: 'Failed to load group' });
  }
});

// PATCH /api/groups/:groupId — admin only
router.patch('/:groupId', auth, groupLimiter, async (req, res) => {
  try {
    const check = await requireGroupMember(req.params.groupId, req.userId);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
    if (check.member.role !== 'admin') {
      return res.status(403).json({ error: 'Only group admins can update group settings' });
    }
    const { group } = check;
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      group.name = req.body.name.trim().slice(0, 80);
    }
    if (typeof req.body?.description === 'string') {
      group.description = req.body.description.trim().slice(0, 300);
    }
    if (req.body?.disappearingTtlSec !== undefined) {
      const ttl = Number(req.body.disappearingTtlSec);
      if (!ALLOWED_TTL.has(ttl)) return res.status(400).json({ error: 'Invalid disappearing timer' });
      group.disappearingTtlSec = ttl;
    }
    await group.save();
    const summary = await hydrateGroupSummary(group, req.userId);
    const io = req.app.get('io');
    if (io) {
      for (const m of group.members) {
        notifyUser(io, m.userId, 'group:updated', summary);
      }
    }
    res.json({ ok: true, group: summary });
  } catch (err) {
    console.error('group update error:', err);
    res.status(500).json({ error: 'Failed to update group' });
  }
});

// POST /api/groups/:groupId/members — admin only
router.post('/:groupId/members', auth, groupLimiter, async (req, res) => {
  try {
    const check = await requireGroupMember(req.params.groupId, req.userId);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
    if (check.member.role !== 'admin') {
      return res.status(403).json({ error: 'Only group admins can add members' });
    }
    const memberIds = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];
    const existing = new Set(check.group.members.map((m) => String(m.userId)));
    const toAdd = memberIds
      .map((id) => String(id || '').trim())
      .filter((id) => isValidObjectId(id) && !existing.has(id))
      .slice(0, 50);
    if (!toAdd.length) return res.json({ ok: true, added: 0 });

    const users = await User.find({ _id: { $in: toAdd } }).select('_id').lean();
    for (const u of users) {
      check.group.members.push({ userId: u._id, role: 'member', joinedAt: new Date() });
    }
    await check.group.save();
    const summary = await hydrateGroupSummary(check.group, req.userId);
    const io = req.app.get('io');
    if (io) {
      for (const m of check.group.members) {
        notifyUser(io, m.userId, 'group:updated', summary);
      }
    }
    res.json({ ok: true, added: users.length, group: summary });
  } catch (err) {
    console.error('group add members error:', err);
    res.status(500).json({ error: 'Failed to add members' });
  }
});

// DELETE /api/groups/:groupId/members/:memberId — admin or self-leave
router.delete('/:groupId/members/:memberId', auth, groupLimiter, async (req, res) => {
  try {
    const check = await requireGroupMember(req.params.groupId, req.userId);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
    const targetId = String(req.params.memberId || '').trim();
    const isSelf = targetId === String(req.userId);
    if (!isSelf && check.member.role !== 'admin') {
      return res.status(403).json({ error: 'Only group admins can remove members' });
    }

    const before = check.group.members.length;
    check.group.members = check.group.members.filter((m) => String(m.userId) !== targetId);
    if (check.group.members.length === before) {
      return res.status(404).json({ error: 'Member not found' });
    }
    // Forward secrecy: member removal mandates Sender Key rotation
    check.group.senderKeyVersion = (check.group.senderKeyVersion || 1) + 1;
    check.group.pendingSenderKeys = check.group.pendingSenderKeys.filter(
      (k) => String(k.recipientUserId) !== targetId,
    );
    await check.group.save();

    const io = req.app.get('io');
    if (io) {
      for (const m of check.group.members) {
        notifyUser(io, m.userId, 'group:rekey-required', {
          groupId: String(check.group._id),
          senderKeyVersion: check.group.senderKeyVersion,
          removedUserId: targetId,
        });
      }
      notifyUser(io, targetId, 'group:removed', { groupId: String(check.group._id) });
    }

    res.json({ ok: true, senderKeyVersion: check.group.senderKeyVersion });
  } catch (err) {
    console.error('group remove member error:', err);
    res.status(500).json({ error: 'Failed to remove member' });
  }
});

// POST /api/groups/:groupId/sender-key — distribute pairwise E2EE Sender Keys
router.post('/:groupId/sender-key', auth, groupLimiter, async (req, res) => {
  try {
    const check = await requireGroupMember(req.params.groupId, req.userId);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
    const envelopes = Array.isArray(req.body?.envelopes) ? req.body.envelopes : [];
    const memberSet = new Set(check.group.members.map((m) => String(m.userId)));
    const io = req.app.get('io');
    let delivered = 0;

    for (const env of envelopes.slice(0, 150)) {
      const recipientUserId = String(env?.recipientUserId || '').trim();
      if (!memberSet.has(recipientUserId) || !env?.ciphertext || !env?.nonce || !env?.senderKeyId) {
        continue;
      }
      const record = {
        senderUserId: req.userId,
        senderDeviceId: String(req.deviceId || env.senderDeviceId || ''),
        recipientUserId: new mongoose.Types.ObjectId(recipientUserId),
        recipientDeviceId: String(env.recipientDeviceId || ''),
        senderKeyId: String(env.senderKeyId),
        protocolVersion: Number(env.protocolVersion) || 1,
        header: env.header || { dh: '', pn: 0, n: 0 },
        ciphertext: String(env.ciphertext),
        nonce: String(env.nonce),
        x3dh: env.x3dh || {},
        createdAt: new Date(),
      };
      check.group.pendingSenderKeys.push(record);
      delivered += 1;
      if (io) {
        notifyUser(io, recipientUserId, 'group:sender-key', {
          groupId: String(check.group._id),
          ...record,
          senderUserId: String(req.userId),
          recipientUserId,
        });
      }
    }
    if (check.group.pendingSenderKeys.length > 500) {
      check.group.pendingSenderKeys = check.group.pendingSenderKeys.slice(-500);
    }
    await check.group.save();
    res.json({ ok: true, distributed: delivered });
  } catch (err) {
    console.error('group sender-key error:', err);
    res.status(500).json({ error: 'Failed to distribute sender keys' });
  }
});

// GET /api/groups/:groupId/sender-keys — fetch pending Sender Key envelopes for caller
router.get('/:groupId/sender-keys', auth, groupLimiter, async (req, res) => {
  try {
    const check = await requireGroupMember(req.params.groupId, req.userId);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
    const myId = String(req.userId);
    const mine = check.group.pendingSenderKeys.filter(
      (k) => String(k.recipientUserId) === myId,
    );
    res.json({
      envelopes: mine.map((k) => ({
        groupId: String(check.group._id),
        senderUserId: String(k.senderUserId),
        senderDeviceId: k.senderDeviceId,
        recipientUserId: String(k.recipientUserId),
        recipientDeviceId: k.recipientDeviceId,
        senderKeyId: k.senderKeyId,
        protocolVersion: k.protocolVersion,
        header: k.header,
        ciphertext: k.ciphertext,
        nonce: k.nonce,
        x3dh: k.x3dh,
        createdAt: k.createdAt,
      })),
    });
  } catch (err) {
    console.error('group sender-keys fetch error:', err);
    res.status(500).json({ error: 'Failed to fetch sender keys' });
  }
});

// GET /api/groups/:groupId/messages — paginated group history (members only)
router.get('/:groupId/messages', auth, groupLimiter, async (req, res) => {
  try {
    const check = await requireGroupMember(req.params.groupId, req.userId);
    if (!check.ok) return res.status(check.status).json({ error: check.error });

    const myObjId = new mongoose.Types.ObjectId(req.userId);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 40, 1), 150);
    const query = {
      conversationType: 'group',
      groupId: check.group._id,
      deletedFor: { $nin: [myObjId] },
    };
    if (req.query.before) {
      const d = new Date(req.query.before);
      if (!Number.isNaN(d.getTime())) query.createdAt = { $lt: d };
    }

    const rows = await Message.find(query)
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('senderId', 'name photo gender')
      .populate({ path: 'replyTo', select: 'senderId text type mediaUrl isDeleted isEncrypted createdAt' })
      .lean();

    const shaped = rows.reverse().map((m) => ({
      ...m,
      _id: String(m._id),
      groupId: String(m.groupId),
      roomId: groupRoomId(m.groupId),
      mediaUrl: m.isDeleted ? null : signMediaUrl(toPersistentMediaUrl(m.mediaUrl)),
      senderName: m.senderId?.name || 'User',
      senderPhoto: m.senderId?.photo || '',
      senderId: String(m.senderId?._id || m.senderId),
    }));

    res.json({ messages: shaped });

    if (req.query.markRead === '1' || req.query.markRead === 'true') {
      const unreadIds = shaped
        .filter((m) => m.senderId !== String(req.userId))
        .map((m) => new mongoose.Types.ObjectId(m._id));
      if (unreadIds.length) {
        setImmediate(() => {
          Message.updateMany(
            { _id: { $in: unreadIds }, 'readBy.userId': { $ne: myObjId } },
            { $addToSet: { readBy: { userId: myObjId, at: new Date() } } },
          ).catch(() => {});
        });
      }
    }
  } catch (err) {
    console.error('group messages error:', err);
    res.status(500).json({ error: 'Failed to load group messages' });
  }
});

// POST /api/groups/:groupId/messages — send group message (E2EE Sender Key or legacy)
router.post('/:groupId/messages', auth, groupLimiter, async (req, res) => {
  try {
    const check = await requireGroupMember(req.params.groupId, req.userId);
    if (!check.ok) return res.status(check.status).json({ error: check.error });

    const {
      text = '',
      type = 'text',
      mediaUrl = null,
      clientMsgId = null,
      replyTo = null,
      isEncrypted = false,
      encryptionVersion = 0,
      senderKeyEnvelope = null,
      encryptedMedia = false,
      fileName = null,
      fileSize = null,
      mimeType = null,
      durationSec = null,
      forwarded = false,
    } = req.body || {};

    if (!isEncrypted && !text && !mediaUrl) {
      return res.status(400).json({ error: 'Message content required' });
    }
    if (isEncrypted && (!senderKeyEnvelope?.ciphertext || !senderKeyEnvelope?.nonce)) {
      return res.status(400).json({ error: 'senderKeyEnvelope is required for encrypted group messages' });
    }

    const persistentMediaUrl = mediaUrl ? toPersistentMediaUrl(mediaUrl) : null;
    const room = groupRoomId(check.group._id);
    const expiresAt =
      check.group.disappearingTtlSec > 0
        ? new Date(Date.now() + check.group.disappearingTtlSec * 1000)
        : null;

    const safeClientMsgId =
      typeof clientMsgId === 'string' && clientMsgId.trim()
        ? clientMsgId.trim().slice(0, 100)
        : null;

    let message;
    try {
      message = await Message.create({
        roomId: room,
        conversationType: 'group',
        groupId: check.group._id,
        senderId: req.userId,
        receiverId: null,
        text: isEncrypted ? '' : String(text || '').slice(0, 4000),
        type: ['text', 'image', 'video', 'audio', 'document'].includes(type) ? type : 'text',
        mediaUrl: persistentMediaUrl,
        encryptedMedia: !!encryptedMedia,
        fileName: fileName ? String(fileName).slice(0, 200) : null,
        fileSize: fileSize != null ? Math.max(0, Number(fileSize) || 0) : null,
        mimeType: mimeType ? String(mimeType).slice(0, 120) : null,
        durationSec: durationSec != null ? Math.max(0, Number(durationSec) || 0) : null,
        isEncrypted: !!isEncrypted,
        encryptionVersion: isEncrypted ? Number(encryptionVersion) || 1 : 0,
        senderDeviceId: req.deviceId || null,
        senderKeyEnvelope: isEncrypted ? senderKeyEnvelope : undefined,
        delivered: false,
        deliveredAt: null,
        read: false,
        replyTo: replyTo && isValidObjectId(String(replyTo)) ? replyTo : null,
        clientMsgId: safeClientMsgId,
        forwarded: !!forwarded,
        expiresAt,
      });
    } catch (createErr) {
      if (createErr?.code === 11000 && safeClientMsgId) {
        const dup = await Message.findOne({
          roomId: room,
          senderId: req.userId,
          clientMsgId: safeClientMsgId,
        }).lean();
        if (dup) return res.json({ message: { ...dup, _id: String(dup._id) }, duplicate: true });
      }
      throw createErr;
    }

    if (persistentMediaUrl) void markMediaPrivate(persistentMediaUrl);

    check.group.lastMessageAt = new Date();
    await check.group.save();

    const senderDoc = await User.findById(req.userId).select('name photo gender').lean();
    const payload = {
      _id: String(message._id),
      roomId: room,
      conversationType: 'group',
      groupId: String(check.group._id),
      senderId: String(req.userId),
      senderName: senderDoc?.name || 'User',
      senderPhoto: senderDoc?.photo || '',
      text: message.text,
      type: message.type,
      mediaUrl: signMediaUrl(message.mediaUrl),
      encryptedMedia: !!message.encryptedMedia,
      fileName: message.fileName,
      fileSize: message.fileSize,
      mimeType: message.mimeType,
      durationSec: message.durationSec,
      isEncrypted: !!message.isEncrypted,
      encryptionVersion: message.encryptionVersion,
      senderKeyEnvelope: message.senderKeyEnvelope,
      forwarded: !!message.forwarded,
      expiresAt: message.expiresAt,
      reactions: [],
      delivered: false,
      deliveredTo: [],
      readBy: [],
      clientMsgId: safeClientMsgId,
      createdAt: message.createdAt.toISOString(),
    };

    const io = req.app.get('io');
    if (io) {
      for (const m of check.group.members) {
        notifyUser(io, m.userId, 'group:message', payload);
      }
    }

    res.status(201).json({ message: payload });
  } catch (err) {
    console.error('group send error:', err);
    res.status(500).json({ error: 'Failed to send group message' });
  }
});

module.exports = router;
module.exports.requireGroupMember = requireGroupMember;
module.exports.groupRoomId = groupRoomId;
