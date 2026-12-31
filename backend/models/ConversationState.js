const mongoose = require('mongoose');

/**
 * ConversationState model
 * Tracks per-conversation message limits and reply states for anti-spam system.
 * Each user has separate state for each conversation they're in.
 */
const conversationStateSchema = new mongoose.Schema({
  // The user who is sending messages (the one being tracked)
  userId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User', 
    required: true, 
    index: true 
  },
  // The other party in the conversation
  otherUserId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User', 
    required: true 
  },
  // Room ID for easy lookup (consistent with Message model)
  roomId: { 
    type: String, 
    required: true, 
    index: true 
  },
  // Number of consecutive messages sent without a reply from the other user
  consecutiveMessages: { 
    type: Number, 
    default: 0, 
    min: 0 
  },
  // Whether this user is waiting for a reply (hit 10 message limit)
  waitingForReply: { 
    type: Boolean, 
    default: false, 
    index: true 
  },
  // Timestamp of the last message sent in this conversation
  lastMessageAt: { 
    type: Date, 
    default: null 
  },
  // Timestamp of the last reply received from other user
  lastReplyReceivedAt: { 
    type: Date, 
    default: null 
  },
  /** WhatsApp-style: mute push notifications for this conversation */
  muted: {
    type: Boolean,
    default: false,
    index: true,
  },
  mutedAt: {
    type: Date,
    default: null,
  },
  /** WhatsApp-style: hide chat from main list */
  archived: {
    type: Boolean,
    default: false,
    index: true,
  },
  archivedAt: {
    type: Date,
    default: null,
  },
  /** WhatsApp-style: pin conversation to top of chat list (max 5 per user) */
  pinned: {
    type: Boolean,
    default: false,
    index: true,
  },
  pinnedAt: {
    type: Date,
    default: null,
  },
  /** User deleted this chat — hidden until a new message arrives */
  clearedAt: {
    type: Date,
    default: null,
  },
  /**
   * Free-tier: per-conversation 2h chat session (10 tokens).
   * Both the initiator AND the replier pay for their own window with this person.
   */
  chatSessionStartedAt: {
    type: Date,
    default: null,
  },
  chatSessionExpiresAt: {
    type: Date,
    default: null,
    index: true,
  },
  /** Race-safe claim marker when opening a paid conversation session */
  sessionClaimId: {
    type: mongoose.Schema.Types.ObjectId,
    default: null,
  },
  /** WhatsApp-style pinned messages (max 3 per conversation) */
  pinnedMessageIds: {
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Message' }],
    default: [],
  },
  /** Disappearing message timer in seconds (0 = off, 86400 = 24h, 604800 = 7d, 7776000 = 90d) */
  disappearingTtlSec: {
    type: Number,
    default: 0,
    min: 0,
  },
}, { timestamps: true });

// Compound index for efficient lookups by user and conversation
conversationStateSchema.index({ userId: 1, otherUserId: 1 }, { unique: true });
conversationStateSchema.index({ userId: 1, waitingForReply: 1 });

// Archive / unarchive moves unread out of the main badge → same version as messages
conversationStateSchema.plugin(require('../utils/cacheVersionPlugin'), {
  scope: 'msg',
  fields: ['userId'],
  relevant: (update, op) => {
    if (op.startsWith('delete') || op === 'findOneAndDelete') return true;
    if (!update) return false;
    const touchesVisibility = (obj) =>
      !!obj && ('archived' in obj || 'clearedAt' in obj);
    return (
      touchesVisibility(update) ||
      touchesVisibility(update.$set) ||
      touchesVisibility(update.$setOnInsert)
    );
  },
});

module.exports = mongoose.model('ConversationState', conversationStateSchema);
