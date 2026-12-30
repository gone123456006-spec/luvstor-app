const mongoose = require('mongoose');

const groupMemberSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    role: {
      type: String,
      enum: ['admin', 'member'],
      default: 'member',
    },
    joinedAt: { type: Date, default: Date.now },
    muted: { type: Boolean, default: false },
    archived: { type: Boolean, default: false },
    clearedAt: { type: Date, default: null },
    lastReadAt: { type: Date, default: null },
  },
  { _id: false },
);

/**
 * Pending Sender Key distribution envelopes for offline group members.
 * Each entry is pairwise E2EE encrypted for recipientUserId/recipientDeviceId.
 */
const pendingSenderKeySchema = new mongoose.Schema(
  {
    senderUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    senderDeviceId: { type: String, required: true },
    recipientUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    recipientDeviceId: { type: String, required: true },
    senderKeyId: { type: String, required: true },
    protocolVersion: { type: Number, default: 1 },
    header: {
      dh: { type: String, default: '' },
      pn: { type: Number, default: 0 },
      n: { type: Number, default: 0 },
    },
    ciphertext: { type: String, required: true },
    nonce: { type: String, required: true },
    x3dh: {
      identityKeyPub: { type: String, default: '' },
      ephemeralKeyPub: { type: String, default: '' },
      signedPreKeyId: { type: Number, default: null },
      oneTimePreKeyId: { type: Number, default: null },
    },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const groupConversationSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 80,
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: 300,
    },
    avatar: {
      type: String,
      default: '',
      trim: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    members: {
      type: [groupMemberSchema],
      default: [],
    },
    pinnedMessageIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Message' }],
      default: [],
    },
    disappearingTtlSec: {
      type: Number,
      default: 0,
      min: 0,
    },
    senderKeyVersion: {
      type: Number,
      default: 1,
      min: 1,
    },
    pendingSenderKeys: {
      type: [pendingSenderKeySchema],
      default: [],
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  { timestamps: true },
);

groupConversationSchema.index({ 'members.userId': 1, lastMessageAt: -1 });
groupConversationSchema.index({ 'pendingSenderKeys.recipientUserId': 1 });

module.exports = mongoose.model('GroupConversation', groupConversationSchema);
