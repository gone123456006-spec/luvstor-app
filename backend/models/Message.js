const mongoose = require('mongoose');

const x3dhSchema = new mongoose.Schema(
  {
    identityKeyPub: { type: String, required: true },
    ephemeralKeyPub: { type: String, required: true },
    signedPreKeyId: { type: Number, required: true },
    oneTimePreKeyId: { type: Number, default: null },
  },
  { _id: false },
);

const encryptedPayloadSchema = new mongoose.Schema(
  {
    recipientUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    recipientDeviceId: { type: String, required: true, trim: true },
    protocolVersion: { type: Number, default: 1 },
    header: {
      dh: { type: String, default: '' },
      pn: { type: Number, default: 0 },
      n: { type: Number, default: 0 },
    },
    ciphertext: { type: String, required: true },
    nonce: { type: String, required: true },
    x3dh: { type: x3dhSchema, default: undefined },
  },
  { _id: false },
);

const senderKeyEnvelopeSchema = new mongoose.Schema(
  {
    senderKeyId: { type: String, required: true },
    iteration: { type: Number, required: true, min: 0 },
    ciphertext: { type: String, required: true },
    nonce: { type: String, required: true },
    signature: { type: String, default: '' },
  },
  { _id: false },
);

const reactionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    emoji: { type: String, required: true, trim: true, maxlength: 16 },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const receiptEntrySchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const messageSchema = new mongoose.Schema({
  roomId: { type: String, required: true, index: true }, // "userId1_userId2" (sorted) or "group:<groupId>"
  conversationType: {
    type: String,
    enum: ['direct', 'group'],
    default: 'direct',
    index: true,
  },
  groupId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupConversation',
    default: null,
    index: true,
  },
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  receiverId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: function () {
      return this.conversationType !== 'group';
    },
    default: null,
    index: true,
  },
  text: { type: String, default: '' },
  type: {
    type: String,
    enum: ['text', 'image', 'video', 'audio', 'document', 'call'],
    default: 'text',
  },
  mediaUrl: { type: String, default: null },
  /** Encrypted attachment metadata (opaque/verified on client) */
  encryptedMedia: { type: Boolean, default: false },
  fileName: { type: String, default: null, maxlength: 200 },
  fileSize: { type: Number, default: null, min: 0 },
  mimeType: { type: String, default: null, maxlength: 120 },
  durationSec: { type: Number, default: null, min: 0 },
  /** Genuine End-to-End Encryption (Signal X3DH + Double Ratchet / Sender Keys) */
  isEncrypted: { type: Boolean, default: false, index: true },
  encryptionVersion: { type: Number, default: 0 },
  senderDeviceId: { type: String, default: null },
  encryptedPayloads: {
    type: [encryptedPayloadSchema],
    default: [],
  },
  senderKeyEnvelope: {
    type: senderKeyEnvelopeSchema,
    default: undefined,
  },
  /** WhatsApp-style call event embedded in the chat thread */
  callMeta: {
    callId: { type: String, default: '' },
    callType: { type: String, enum: ['voice', 'video', ''], default: '' },
    status: { type: String, default: '' },
    endReason: { type: String, default: '' },
    durationSec: { type: Number, default: 0 },
  },
  /** WhatsApp ticks: delivered → double gray (ONLY on real recipient ack), read → blue */
  delivered: { type: Boolean, default: false, index: true },
  deliveredAt: { type: Date, default: null },
  deliveredTo: { type: [receiptEntrySchema], default: [] },
  read: { type: Boolean, default: false, index: true },
  readAt: { type: Date, default: null },
  readBy: { type: [receiptEntrySchema], default: [] },
  /**
   * Blocked path — message is kept for the sender only.
   * Never delivered / shown to the other person (single tick forever).
   */
  undelivered: { type: Boolean, default: false, index: true },
  /** Reactions (emoji per user) */
  reactions: { type: [reactionSchema], default: [] },
  /** Edited timestamp (sender-only within 15 min) */
  editedAt: { type: Date, default: null },
  /** Forwarded badge */
  forwarded: { type: Boolean, default: false },
  /** Disappearing message expiration (TTL purged automatically by MongoDB) */
  expiresAt: { type: Date, default: null },
  /** Soft-delete for everyone (sender + receiver) */
  isDeleted: { type: Boolean, default: false, index: true },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  /** WhatsApp "delete for me" — hidden only for these users */
  deletedFor: {
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    default: [],
    index: true,
  },
  /** Instagram/WhatsApp-style reply target */
  replyTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message',
    default: null,
    index: true,
  },
  /** Client-generated idempotency key to prevent duplicates on retry / rapid send */
  clientMsgId: { type: String, default: null },
  /** WhatsApp-style view-once photo */
  viewOnce: { type: Boolean, default: false, index: true },
  viewOnceOpened: { type: Boolean, default: false, index: true },
  viewOnceOpenedAt: { type: Date, default: null },
}, { timestamps: true });

// Compound index for efficient room queries and sender/receiver queries
messageSchema.index({ roomId: 1, createdAt: -1 });
messageSchema.index({ groupId: 1, createdAt: -1 });
messageSchema.index({ senderId: 1, createdAt: -1 });
messageSchema.index({ receiverId: 1, createdAt: -1 });
messageSchema.index({ receiverId: 1, delivered: 1, undelivered: 1 });
// Unread badge counts per room / per user
messageSchema.index({ receiverId: 1, read: 1, createdAt: -1 });
messageSchema.index({ roomId: 1, senderId: 1, isDeleted: 1 });
messageSchema.index({ roomId: 1, receiverId: 1, read: 1 });
messageSchema.index({ roomId: 1, senderId: 1, receiverId: 1, read: 1 });
messageSchema.index({ roomId: 1, deletedFor: 1, createdAt: -1 });
// Auto-purge disappearing messages once expiresAt passes
messageSchema.index(
  { expiresAt: 1 },
  {
    expireAfterSeconds: 0,
    partialFilterExpression: { expiresAt: { $type: 'date' } },
  },
);
messageSchema.index(
  { roomId: 1, senderId: 1, clientMsgId: 1 },
  {
    unique: true,
    partialFilterExpression: { clientMsgId: { $type: 'string', $gt: '' } },
  },
);

// Validation: senderId cannot equal receiverId for direct conversations
// Mongoose 9: pre hooks are async/sync without next() callback
messageSchema.pre('save', function () {
  if (
    this.conversationType !== 'group' &&
    this.senderId &&
    this.receiverId &&
    this.senderId.equals(this.receiverId)
  ) {
    throw new Error('Cannot send messages to yourself');
  }
});

// Unread counts / conversation list cache is keyed on this version
messageSchema.plugin(require('../utils/cacheVersionPlugin'), {
  scope: 'msg',
  fields: ['senderId', 'receiverId'],
  roomField: 'roomId',
});

module.exports = mongoose.model('Message', messageSchema);
