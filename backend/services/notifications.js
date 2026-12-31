/**
 * Notification service.
 *
 * Single entry point used by every feature in the app. It:
 *   1. persists the notification (history / notification center)
 *   2. emits it over the socket for instant in-app delivery
 *   3. enqueues an FCM push so offline users still get it
 *
 * Chat notifications from the same sender are coalesced into one row so the
 * notification center mirrors the chat list instead of listing every message.
 */
const Notification = require('../models/Notification');
const { TYPE_CHANNEL } = require('../models/Notification');
const User = require('../models/User');
const ConversationState = require('../models/ConversationState');
const { notifyUser, actorPayload } = require('../utils/realtime');
const { isViewingChat } = require('../utils/activeChat');
const deviceTokens = require('./deviceTokens');
const pushQueue = require('./pushQueue');
const { absoluteMediaUrl } = require('../utils/absoluteUrl');
const cache = require('../utils/cache');
const {
  buildMatchCopy,
  buildLikeCopy,
  buildProfileViewCopy,
} = require('./tinderNotificationCopy');

/**
 * Per-type push defaults.
 *
 * Custom sounds are opt-in via PUSH_CUSTOM_SOUNDS=true: on Android 8+ the sound
 * is owned by the notification channel, so the matching raw resources must be
 * bundled in the app first (see PUSH_NOTIFICATIONS.md). Until then every type
 * falls back to the system default.
 */
const CUSTOM_SOUNDS = process.env.PUSH_CUSTOM_SOUNDS === 'true';

const TYPE_DEFAULTS = {
  chat: { priority: 'high', sound: 'message' },
  call: { priority: 'high', sound: 'call' },
  match: { priority: 'high', sound: 'match' },
  like: { priority: 'high', sound: 'default' },
  friend_request: { priority: 'high', sound: 'default' },
  friends: { priority: 'high', sound: 'match' },
  token: { priority: 'normal', sound: 'default' },
  token_purchase: { priority: 'normal', sound: 'default' },
  token_low: { priority: 'normal', sound: 'default' },
  spin: { priority: 'normal', sound: 'default' },
  subscription: { priority: 'normal', sound: 'default' },
  security: { priority: 'high', sound: 'default' },
  system: { priority: 'normal', sound: 'default' },
  promo: { priority: 'low', sound: 'default' },
  suggestion: { priority: 'normal', sound: 'default' },
  profile_view: { priority: 'normal', sound: 'default' },
};

/** Pref keys on User.notificationPrefs (separate from Android channel ids). */
const TYPE_PREF = {
  chat: 'chat',
  call: 'calls',
  match: 'social',
  like: 'social',
  friend_request: 'social',
  friends: 'social',
  token: 'wallet',
  token_purchase: 'wallet',
  token_low: 'wallet',
  spin: 'wallet',
  subscription: 'wallet',
  security: null, // always on
  system: 'system',
  promo: 'promotions',
  // The daily digest is a nudge, not a real-time event: it shares the
  // promotions opt-out so muting it never silences an actual like or match.
  suggestion: 'promotions',
  profile_view: 'social',
};

const SOCIAL_TYPES = new Set([
  'friend_request',
  'friends',
  'like',
  'match',
  'chat',
  'call',
  'profile_view',
]);

/** Personal DMs belong in Chats — never the Notification Center (WhatsApp-style). */
const HIDE_FROM_CENTER = new Set(['chat']);

function defaultsFor(type) {
  const base = TYPE_DEFAULTS[type] || TYPE_DEFAULTS.system;
  return CUSTOM_SOUNDS ? base : { ...base, sound: 'default' };
}

/** Where tapping the notification should land the user. */
function resolveDeepLink(type, data = {}, actorId = null) {
  const userId = data.userId || (actorId ? String(actorId) : null);
  switch (type) {
    case 'chat':
    case 'call':
    case 'match':
    case 'friends':
      return userId ? `/messages/${userId}` : '/(tabs)/chat';
    case 'friend_request':
    case 'like':
      return '/(tabs)/chat?filter=Request';
    case 'profile_view':
      if (data.locked) return '/notifications?filter=Profile%20View';
      if (data.actorPublicId) return `/u/${String(data.actorPublicId).toUpperCase()}`;
      return userId ? `/profile/${userId}` : '/notifications?filter=Profile%20View';
    case 'token':
    case 'token_purchase':
    case 'token_low':
    case 'spin':
    case 'subscription':
      return '/(tabs)/token';
    case 'security':
      return '/settings/account';
    case 'suggestion':
      // The digest is about people to discover, so it lands on Discover unless
      // the job overrides it with something more specific.
      return '/(tabs)';
    default:
      return '/notifications';
  }
}

/** Titles/bodies that read naturally once we know who triggered them. */
function applyActorCopy(type, title, body, actorName, data = {}) {
  if (!actorName) return { title, body };
  switch (type) {
    case 'friend_request':
    case 'like':
      if (Number(data?.todayCount) > 1) return { title, body };
      return buildLikeCopy({ actorName, todayCount: 1 });
    case 'friends':
      return {
        title: `You're friends with ${actorName}!`,
        body: body || 'Say hi and start chatting.',
      };
    case 'match': {
      const first = String(actorName).trim().split(/\s+/)[0];
      if (title && (/match/i.test(title) || (first && title.includes(first)))) {
        return { title, body };
      }
      return buildMatchCopy(actorName);
    }
    case 'profile_view':
      return buildProfileViewCopy({
        actorName,
        viewsToday: Number(data?.viewsToday) || 1,
        locked: false,
      });
    case 'chat':
      return { title: actorName, body };
    case 'call':
      // Keep server copy (Incoming / Missed …). Do not rewrite missed as "is calling".
      return {
        title: actorName || title,
        body: body || 'Incoming call',
      };
    default:
      return { title, body };
  }
}

function serialize(doc, actor = {}) {
  return {
    _id: String(doc._id),
    type: doc.type,
    title: doc.title,
    body: doc.body || '',
    imageUrl: doc.imageUrl || '',
    deepLink: doc.deepLink || '',
    groupKey: doc.groupKey || null,
    priority: doc.priority || 'normal',
    data: doc.data || {},
    actorId: doc.actorId ? String(doc.actorId) : null,
    actorName: doc.actorName || actor.actorName || '',
    actorPhoto: doc.actorPhoto || actor.actorPhoto || '',
    actorGender: doc.actorGender || actor.actorGender || '',
    read: !!doc.read,
    createdAt: doc.createdAt,
    locked: false,
  };
}

/**
 * Hide viewer identity until Gold / Platinum / Black.
 * Photo is kept so the client can show a blurred DP (name/id stay hidden).
 * Full row stays in DB so unlock reveals the real person later.
 */
function redactProfileViewPayload(payload) {
  if (!payload || payload.type !== 'profile_view') return payload;
  const viewsToday = Number(payload?.data?.viewsToday) || 1;
  const copy = buildProfileViewCopy({ viewsToday, locked: true });
  return {
    ...payload,
    title: copy.title,
    body: copy.body,
    // Keep photo for blurred DP preview — strip identity fields
    actorId: null,
    actorName: '',
    actorGender: '',
    groupKey: 'profile_view:locked',
    data: {
      locked: true,
      action: 'profile_view',
      filter: 'Profile View',
      viewsToday: String(viewsToday),
    },
    deepLink: '/notifications?filter=Profile%20View',
    locked: true,
  };
}

/**
 * Whether the user still wants pushes for this type.
 * Security alerts always go through — they are not opt-outable.
 */
async function pushAllowed(userId, type, { actorId } = {}) {
  const prefKey = Object.prototype.hasOwnProperty.call(TYPE_PREF, type)
    ? TYPE_PREF[type]
    : 'system';
  if (prefKey === null) return true; // security

  try {
    const user = await User.findById(userId).select('notificationPrefs').lean();
    const prefs = user?.notificationPrefs;
    if (prefs && prefKey && prefs[prefKey] === false) return false;

    // Per-conversation mute + archived (WhatsApp keep-archived: no pushes)
    if (type === 'chat' && actorId) {
      const state = await ConversationState.findOne({
        userId,
        otherUserId: actorId,
      })
        .select('muted archived')
        .lean();
      if (state?.muted || state?.archived) return false;
    }

    return true;
  } catch {
    return true;
  }
}

/** Apply WhatsApp-style "hide message content" for chat pushes. */
async function applyPreviewPrivacy(userId, type, title, body) {
  if (type !== 'chat') return { title, body };
  try {
    const user = await User.findById(userId).select('notificationPrefs').lean();
    if (user?.notificationPrefs?.showMessagePreview === false) {
      return { title, body: 'New message' };
    }
  } catch {
    /* keep original */
  }
  return { title, body };
}

/**
 * Counts are cached per user and keyed on the cache version that
 * utils/cacheVersionPlugin bumps on every Message / Notification write.
 * The TTL is only a backstop for writes the plugin can't attribute.
 */
const UNREAD_TTL_SEC = 30;

function cachedCount(kind, scope, userId, compute) {
  return cache
    .version(scope, userId)
    .then((v) => cache.getOrSet(`unread:${kind}:${userId}:${v}`, UNREAD_TTL_SEC, compute));
}

async function unreadCountFor(userId) {
  try {
    return await cachedCount('notif', 'notif', userId, () =>
      Notification.countDocuments({
        userId,
        read: false,
        deletedAt: null,
        type: { $nin: [...HIDE_FROM_CENTER] },
      }),
    );
  } catch {
    return 0;
  }
}

/** Unread DM count for launcher badge (WhatsApp-style — chats drive the badge). */
async function chatUnreadCountFor(userId) {
  try {
    return await cachedChatUnread(userId);
  } catch {
    return 0;
  }
}

/** Same as chatUnreadCountFor but throws, for routes that report errors */
function cachedChatUnread(userId) {
  return cachedCount('chat', 'msg', userId, () => computeChatUnread(userId));
}

async function computeChatUnread(userId) {
  const mongoose = require('mongoose');
  const Message = require('../models/Message');
  const myObjId = new mongoose.Types.ObjectId(userId);

  const hidden = await ConversationState.find({
    userId,
    $or: [{ archived: true }, { clearedAt: { $ne: null } }],
  })
    .select('otherUserId')
    .lean();
  const hiddenIds = hidden.map((s) => String(s.otherUserId));

  const match = {
    receiverId: myObjId,
    read: false,
    isDeleted: { $ne: true },
    undelivered: { $ne: true },
    deletedFor: { $nin: [myObjId] },
  };
  if (hiddenIds.length) {
    match.senderId = {
      $nin: hiddenIds.map((id) => new mongoose.Types.ObjectId(id)),
    };
  }

  return Message.countDocuments(match);
}

/** Notification Center badge (excludes chat + Profile View tabs) */
function centerUnreadCount(userId) {
  return cachedCount('center', 'notif', userId, () =>
    Notification.countDocuments({
      userId,
      read: false,
      deletedAt: null,
      type: { $nin: ['chat', 'profile_view'] },
    }),
  );
}

const CHAT_STACK_MAX_LINES = 6;
const CHAT_STACK_LINE_MAX = 120;

function chatLinePreview(m) {
  if (m.viewOnce) return '📷 View once photo';
  if (m.type === 'image') return '📷 Photo';
  if (m.type === 'audio') return '🎵 Voice message';
  const text = String(m.text || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'New message';
  return text.length > CHAT_STACK_LINE_MAX
    ? `${text.slice(0, CHAT_STACK_LINE_MAX - 1)}…`
    : text;
}

/**
 * WhatsApp-style stacked chat tray: the push for the newest message carries
 * every unread line from that sender. The tray tag / FCM collapse key is per
 * conversation, so each push replaces the previous one — and offline phones
 * only receive the last collapsed push — so it must include the older lines.
 */
async function stackedChatContent(userId, actorId, roomId) {
  if (!actorId) return null;
  const Message = require('../models/Message');
  const filter = {
    receiverId: userId,
    senderId: actorId,
    read: false,
    isDeleted: false,
    undelivered: { $ne: true },
    deletedFor: { $ne: userId },
    type: { $ne: 'call' },
    ...(roomId ? { roomId } : {}),
  };
  const [recent, count] = await Promise.all([
    Message.find(filter)
      .sort({ createdAt: -1 })
      .limit(CHAT_STACK_MAX_LINES)
      .select('text type viewOnce')
      .lean(),
    Message.countDocuments(filter),
  ]);
  if (!recent.length) return null;
  return {
    count,
    lines: recent.reverse().map(chatLinePreview),
  };
}

/**
 * Queue the FCM push for a persisted notification.
 * Never throws — push failure must not break the caller's flow.
 */
async function queuePush(userId, notification, { badge } = {}) {
  try {
    const isChat = notification.type === 'chat';
    const opts = defaultsFor(notification.type);

    // Fast chat path: fewer sequential DB hits → WhatsApp-like push latency
    if (isChat) {
      const actorId = notification.actorId || null;
      const [tokens, user, muteState, unreadBadge, stack] = await Promise.all([
        deviceTokens.getActiveTokens(userId),
        User.findById(userId).select('notificationPrefs').lean(),
        actorId
          ? ConversationState.findOne({
              userId,
              otherUserId: actorId,
            })
              .select('muted archived')
              .lean()
          : Promise.resolve(null),
        typeof badge === 'number'
          ? Promise.resolve(badge)
          : chatUnreadCountFor(userId),
        stackedChatContent(userId, actorId, notification.data?.roomId).catch(
          () => null,
        ),
      ]);

      if (!tokens.length) {
        console.warn(
          `[Notifications] chat push skipped — no device tokens for user ${userId}`,
        );
        return;
      }
      const prefs = user?.notificationPrefs;
      if (prefs?.chat === false) return;
      if (muteState?.muted || muteState?.archived) return;

      const hidePreview = prefs?.showMessagePreview === false;
      const stacked = stack && stack.count > 1 ? stack : null;
      const baseTitle = notification.title || 'New message';
      const title = stacked
        ? `${baseTitle} (${stacked.count} messages)`
        : baseTitle;
      const body = hidePreview
        ? stacked
          ? `${stacked.count} new messages`
          : 'New message'
        : stacked
          ? stacked.lines.join('\n')
          : notification.body || 'New message';
      const badgeCount = unreadBadge || 0;

      const pushId =
        notification._id != null
          ? String(notification._id)
          : `chat:${notification.groupKey || ''}:${notification.data?.messageId || Date.now()}`;

      const photoAbs = absoluteMediaUrl(
        notification.imageUrl || notification.actorPhoto || '',
      );

      pushQueue.enqueue({
        userId: String(userId),
        notificationId: notification._id,
        tokens,
        payload: {
          title,
          body,
          imageUrl: photoAbs || undefined,
          channelId: TYPE_CHANNEL.chat || 'messages',
          priority: notification.priority || opts.priority,
          sound: opts.sound,
          groupKey: notification.groupKey || undefined,
          collapseKey: notification.groupKey || undefined,
          badge: badgeCount,
          data: {
            notificationId: pushId,
            type: 'chat',
            deepLink: notification.deepLink || '',
            groupKey: notification.groupKey || '',
            actorId: actorId ? String(actorId) : '',
            actorName: notification.actorName || '',
            actorPhoto: photoAbs || notification.actorPhoto || '',
            actorGender: notification.actorGender || '',
            badge: String(badgeCount),
            ...(notification.data || {}),
          },
        },
      });
      return;
    }

    if (
      !(await pushAllowed(userId, notification.type, {
        actorId: notification.actorId,
      }))
    ) {
      return;
    }

    const [tokens, computedBadge, preview] = await Promise.all([
      deviceTokens.getActiveTokens(userId),
      typeof badge === 'number'
        ? Promise.resolve(badge)
        : unreadCountFor(userId),
      applyPreviewPrivacy(
        userId,
        notification.type,
        notification.title,
        notification.body,
      ),
    ]);

    if (!tokens.length) {
      console.warn(
        `[Notifications] ${notification.type} push skipped — no device tokens for user ${userId}`,
      );
      return;
    }

    const badgeCount = computedBadge || 0;

    const pushId =
      notification._id != null
        ? String(notification._id)
        : `chat:${notification.groupKey || ''}:${notification.data?.messageId || Date.now()}`;

    const photoAbs = absoluteMediaUrl(
      notification.imageUrl || notification.actorPhoto || '',
    );

    pushQueue.enqueue({
      userId: String(userId),
      notificationId: notification._id,
      tokens,
      payload: {
        title: preview.title,
        body: preview.body,
        imageUrl: photoAbs || undefined,
        channelId: TYPE_CHANNEL[notification.type] || 'system',
        priority: notification.priority || opts.priority,
        sound: opts.sound,
        groupKey: notification.groupKey || undefined,
        collapseKey: notification.groupKey || undefined,
        badge: badgeCount,
        data: {
          notificationId: pushId,
          type: notification.type,
          deepLink: notification.deepLink || '',
          groupKey: notification.groupKey || '',
          actorId: notification.actorId ? String(notification.actorId) : '',
          actorName: notification.actorName || '',
          actorPhoto: photoAbs || notification.actorPhoto || '',
          actorGender: notification.actorGender || '',
          badge: String(badgeCount),
          ...(notification.data || {}),
        },
      },
    });
  } catch (err) {
    console.error('[Notifications] queuePush failed:', err.message);
  }
}

/**
 * Create a notification for a single user.
 *
 * @param {import('socket.io').Server|null} io
 * @param {object} opts
 * @param {string} opts.userId       recipient
 * @param {string} opts.type         one of NOTIFICATION_TYPES
 * @param {string} opts.title
 * @param {string} [opts.body]
 * @param {object} [opts.data]       extra payload merged into the push data
 * @param {string} [opts.actorId]    who triggered it (fills name/photo)
 * @param {string} [opts.imageUrl]
 * @param {string} [opts.deepLink]   overrides the type default
 * @param {string} [opts.groupKey]   groups related notifications
 * @param {string} [opts.dedupeKey]  idempotency key — repeats are ignored
 * @param {'low'|'normal'|'high'} [opts.priority]
 * @param {boolean} [opts.push=true] set false for silent/in-app-only
 */
async function createNotification(io, opts = {}) {
  const {
    userId,
    type,
    data = {},
    actorId = null,
    imageUrl = '',
    dedupeKey = null,
  } = opts;

  if (!userId || !type || !opts.title) return null;

  try {
    // Caller may already decide push (socket/HTTP hot path) — trust boolean
    let push = opts.push !== false;
    if (
      push &&
      type === 'chat' &&
      actorId &&
      typeof opts.push !== 'boolean' &&
      (await isViewingChat(userId, actorId))
    ) {
      push = false;
    }

    // Chat mute/archive is enforced in queuePush (one round-trip with prefs)

    let actorName = String(opts.actorName || '');
    let actorPhoto = String(opts.actorPhoto || '');
    let actorGender = String(opts.actorGender || '');

    if (actorId && !actorName) {
      try {
        const actor = await actorPayload(User, actorId);
        actorName = actor.fromName || '';
        actorPhoto = actor.fromPhoto || '';
        actorGender = actor.fromGender || '';
      } catch {
        /* actor details are cosmetic */
      }
    }

    const copy = applyActorCopy(type, opts.title, opts.body || '', actorName, data);
    const title = copy.title;
    const body = copy.body;

    const deepLink = opts.deepLink || resolveDeepLink(type, data, actorId);
    const groupKey =
      opts.groupKey ||
      ((type === 'friend_request' || type === 'like') && data?.pushGroupKey
        ? String(data.pushGroupKey)
        : SOCIAL_TYPES.has(type) && actorId
          ? `${type}:${actorId}`
          : type);
    const priority = opts.priority || defaultsFor(type).priority;

    // Personal messages: FCM/tray only — never Notification Center / badge
    if (HIDE_FROM_CENTER.has(type)) {
      if (push) {
        // Fire-and-forget so callers (socket) don't await FCM pipeline
        void queuePush(userId, {
          _id: null,
          type,
          title: title || 'New message',
          body,
          imageUrl: imageUrl || actorPhoto || '',
          deepLink,
          groupKey,
          priority,
          data,
          actorId: actorId || null,
          actorName,
          actorPhoto,
          actorGender,
        });
      }
      return null;
    }

    let doc;
    try {
      // Soft-deleted rows with the same dedupeKey must stay gone — never revive
      if (dedupeKey) {
        const gone = await Notification.findOne({
          userId,
          dedupeKey,
          deletedAt: { $ne: null },
        })
          .select('_id')
          .lean();
        if (gone) return null;
      }

      doc = await Notification.create({
        userId,
        type,
        title,
        body,
        imageUrl,
        deepLink,
        groupKey,
        dedupeKey,
        priority,
        data,
        actorId: actorId || null,
        actorName,
        actorPhoto,
        actorGender,
        read: false,
        pushStatus: push ? 'pending' : 'skipped',
      });
    } catch (err) {
      // Duplicate dedupeKey — the notification already exists (or was cleared)
      if (err.code === 11000) return null;
      throw err;
    }

    const payload = serialize(doc);

    // Profile views: store full identity, but only deliver it to paid plans
    let deliver = payload;
    if (type === 'profile_view') {
      try {
        const { canSeeProfileViews } = require('./subscriptions');
        const recipient = await User.findById(userId)
          .select('subscriptionPlan subscriptionExpiresAt')
          .lean();
        if (!canSeeProfileViews(recipient)) {
          deliver = redactProfileViewPayload(payload);
        }
      } catch {
        deliver = redactProfileViewPayload(payload);
      }
    }

    if (io) notifyUser(io, userId, 'notification:new', deliver);
    if (push) {
      // Push tray shows sharp images — never attach the DP when locked.
      const pushDoc = {
        ...(doc.toObject?.() || doc),
        title: deliver.title,
        body: deliver.body,
        imageUrl: deliver.locked ? '' : deliver.imageUrl || '',
        actorName: deliver.actorName || '',
        actorPhoto: deliver.locked ? '' : deliver.actorPhoto || '',
        actorId: deliver.actorId,
        deepLink: deliver.deepLink,
        data: deliver.data,
      };
      await queuePush(userId, pushDoc);
    }

    return deliver;
  } catch (err) {
    console.error('[Notifications] createNotification failed:', err.message);
    return null;
  }
}

/**
 * Fan out the same notification to many users (matches, announcements…).
 * Uses insertMany + a single token lookup instead of N round trips.
 */
async function createBulkNotifications(io, userIds = [], opts = {}) {
  const ids = [...new Set(userIds.map(String))].filter(Boolean);
  if (!ids.length || !opts.type || !opts.title) {
    return { created: 0, pushed: 0 };
  }

  const {
    type,
    title,
    body = '',
    data = {},
    imageUrl = '',
    priority,
    push = true,
  } = opts;

  const deepLink = opts.deepLink || resolveDeepLink(type, data);
  const groupKey = opts.groupKey || type;
  const resolvedPriority = priority || defaultsFor(type).priority;

  const docs = ids.map((userId) => ({
    userId,
    type,
    title,
    body,
    imageUrl,
    deepLink,
    groupKey,
    priority: resolvedPriority,
    data,
    read: false,
    pushStatus: push ? 'pending' : 'skipped',
  }));

  // ordered:false → one bad doc (e.g. dedupe clash) doesn't abort the batch
  const inserted = await Notification.insertMany(docs, { ordered: false }).catch(
    (err) => err.insertedDocs || [],
  );

  for (const doc of inserted) {
    if (io) notifyUser(io, doc.userId, 'notification:new', serialize(doc));
  }

  let pushed = 0;
  if (push) {
    const tokenMap = await deviceTokens.getTokensByUser(ids);
    const opt = defaultsFor(type);

    // Respect per-category opt-outs in a single lookup for the whole batch
    const prefKey = Object.prototype.hasOwnProperty.call(TYPE_PREF, type)
      ? TYPE_PREF[type]
      : 'system';
    const optedOut = new Set();
    if (prefKey) {
      const rows = await User.find({
        _id: { $in: ids },
        [`notificationPrefs.${prefKey}`]: false,
      })
        .select('_id')
        .lean();
      rows.forEach((r) => optedOut.add(String(r._id)));
    }

    for (const doc of inserted) {
      if (optedOut.has(String(doc.userId))) continue;
      const tokens = tokenMap.get(String(doc.userId));
      if (!tokens?.length) continue;
      pushed += 1;
      pushQueue.enqueue({
        userId: String(doc.userId),
        notificationId: doc._id,
        tokens,
        payload: {
          title,
          body,
          imageUrl: imageUrl || undefined,
          channelId: TYPE_CHANNEL[type] || 'system',
          priority: resolvedPriority,
          sound: opt.sound,
          groupKey,
          collapseKey: groupKey,
          data: {
            notificationId: String(doc._id),
            type,
            deepLink,
            groupKey,
            ...data,
          },
        },
      });
    }
  }

  return { created: inserted.length, pushed };
}

/**
 * Send a batch of notifications that share a type but have per-user copy.
 *
 * `createBulkNotifications` reuses one title/body for everyone, and
 * `createNotification` costs three round trips per recipient — neither suits a
 * personalised digest going out to thousands of accounts. This keeps the cost
 * at one insert plus one preference and one token lookup per batch.
 *
 * @param {import('socket.io').Server|null} io
 * @param {Array<{userId: string, title: string, body?: string, data?: object,
 *   deepLink?: string, imageUrl?: string, dedupeKey?: string}>} items
 * @param {{ type: string, priority?: string, groupKey?: string, push?: boolean,
 *   channelId?: string }} opts `channelId` overrides the type's Android channel
 */
async function createPersonalNotifications(io, items = [], opts = {}) {
  const { type, priority, groupKey, push = true, channelId } = opts;
  const valid = items.filter((item) => item?.userId && item?.title);
  if (!type || !valid.length) return { created: 0, pushed: 0 };

  const resolvedPriority = priority || defaultsFor(type).priority;
  const resolvedGroupKey = groupKey || type;

  const docs = valid.map((item) => ({
    userId: item.userId,
    type,
    title: item.title,
    body: item.body || '',
    imageUrl: item.imageUrl || '',
    deepLink: item.deepLink || resolveDeepLink(type, item.data || {}),
    groupKey: resolvedGroupKey,
    dedupeKey: item.dedupeKey || undefined,
    priority: resolvedPriority,
    data: item.data || {},
    read: false,
    pushStatus: push ? 'pending' : 'skipped',
  }));

  // ordered:false → a dedupeKey clash (already sent today) skips just that row.
  const inserted = await Notification.insertMany(docs, { ordered: false }).catch(
    (err) => err.insertedDocs || [],
  );

  for (const doc of inserted) {
    if (io) notifyUser(io, doc.userId, 'notification:new', serialize(doc));
  }
  if (!push || !inserted.length) return { created: inserted.length, pushed: 0 };

  const ids = inserted.map((doc) => String(doc.userId));
  const prefKey = Object.prototype.hasOwnProperty.call(TYPE_PREF, type)
    ? TYPE_PREF[type]
    : 'system';

  const optedOut = new Set();
  if (prefKey) {
    const rows = await User.find({
      _id: { $in: ids },
      [`notificationPrefs.${prefKey}`]: false,
    })
      .select('_id')
      .lean();
    rows.forEach((r) => optedOut.add(String(r._id)));
  }

  const tokenMap = await deviceTokens.getTokensByUser(ids);
  const opt = defaultsFor(type);
  let pushed = 0;

  for (const doc of inserted) {
    const userId = String(doc.userId);
    if (optedOut.has(userId)) continue;
    const tokens = tokenMap.get(userId);
    if (!tokens?.length) continue;
    pushed += 1;
    pushQueue.enqueue({
      userId,
      notificationId: doc._id,
      tokens,
      payload: {
        title: doc.title,
        body: doc.body || '',
        imageUrl: doc.imageUrl || undefined,
        channelId: channelId || TYPE_CHANNEL[type] || 'system',
        priority: resolvedPriority,
        sound: opt.sound,
        groupKey: resolvedGroupKey,
        collapseKey: resolvedGroupKey,
        data: {
          notificationId: String(doc._id),
          type,
          deepLink: doc.deepLink || '',
          groupKey: resolvedGroupKey,
          ...(doc.data || {}),
        },
      },
    });
  }

  return { created: inserted.length, pushed };
}

/** Broadcast to every active (non-deactivated) account. */
async function broadcastNotification(io, opts = {}) {
  const filter = { isDeactivated: { $ne: true } };
  if (opts.filter && typeof opts.filter === 'object') {
    Object.assign(filter, opts.filter);
  }

  const users = await User.find(filter).select('_id').lean();
  const ids = users.map((u) => String(u._id));

  // Chunked so a large user base doesn't build one enormous insertMany
  const CHUNK = 1000;
  let created = 0;
  let pushed = 0;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const res = await createBulkNotifications(io, ids.slice(i, i + CHUNK), opts);
    created += res.created;
    pushed += res.pushed;
  }
  return { created, pushed, audience: ids.length };
}

module.exports = {
  createNotification,
  createBulkNotifications,
  createPersonalNotifications,
  broadcastNotification,
  unreadCountFor,
  resolveDeepLink,
  chatUnreadCountFor,
  cachedChatUnread,
  centerUnreadCount,
  redactProfileViewPayload,
  TYPE_DEFAULTS,
  HIDE_FROM_CENTER,
};
