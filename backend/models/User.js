const mongoose = require('mongoose');
const { MAX_PROFILE_PHOTOS } = require('../config/profileLimits');

const userSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  /**
   * Google / Firebase UID. Only set for Google logins.
   * Must stay unset (not null) for email users — unique sparse index.
   */
  googleUid: { type: String, sparse: true, unique: true },
  authProvider: { type: String, enum: ['google', 'email'], default: 'email' },
  /** Public display ID — format ABCD1234 (unique, random) */
  publicId: {
    type: String,
    unique: true,
    sparse: true,
    uppercase: true,
    trim: true,
    match: [/^[A-Z]{4}[0-9]{4}$/, 'publicId must be ABCD1234 format'],
  },
  name: { type: String, default: '' },
  age: { type: Number, default: null },
  bio: { type: String, default: '' },
  gender: { type: String, default: '' },
  /**
   * Who this user wants to see in Nearby: Man | Woman | Other | All.
   * Empty means "not set yet" — Nearby then defaults to the opposite gender.
   */
  showMe: { type: String, default: '', trim: true },
  interests: { type: [String], default: [] },
  relationshipGoal: { type: String, default: '' },
  photo: { type: String, default: '' },
  /** Banner / cover image — independent from DP and posts gallery */
  coverPhoto: { type: String, default: '' },
  /** Profile posts gallery — up to 6 images (independent from cover + DP) */
  photos: {
    type: [String],
    default: [],
    validate: {
      validator: (arr) => !Array.isArray(arr) || arr.length <= MAX_PROFILE_PHOTOS,
      message: `You can add a maximum of ${MAX_PROFILE_PHOTOS} photos`,
    },
  },
  height: { type: Number, default: null },
  religion: { type: String, default: '', trim: true, maxlength: 60 },
  maritalStatus: { type: String, default: '', trim: true, maxlength: 60 },
  languages: { type: [String], default: [] },
  education: { type: String, default: '', trim: true, maxlength: 80 },
  profession: { type: String, default: '', trim: true, maxlength: 80 },
  distance: { type: Number, default: 10 },
  location: {
    type: { type: String, enum: ['Point'], default: 'Point' },
    coordinates: { type: [Number], default: [0, 0] }, // [longitude, latitude]
  },
  /** First time a real GPS fix was saved — gates the one-time Enable Location screen. */
  locationSetupCompletedAt: { type: Date, default: null },
  isVerified: { type: Boolean, default: false },
  /**
   * Photo / selfie verification (trust badge for Nearby + Explore).
   * Separate from isVerified (email/Google identity) so discovery gating
   * and blue-tick subscription badges stay untouched.
   */
  photoVerification: {
    status: {
      type: String,
      enum: ['none', 'pending', 'approved', 'rejected'],
      default: 'none',
    },
    selfieUrl: { type: String, default: '' },
    submittedAt: { type: Date, default: null },
    reviewedAt: { type: Date, default: null },
    reviewNote: { type: String, default: '', maxlength: 500 },
    /** smile | turn_left | turn_right */
    pose: { type: String, default: '' },
    matchScore: { type: Number, default: null },
    /** Main profile photo URL at approval — used to force re-verify on change */
    verifiedMainPhoto: { type: String, default: '' },
  },
  /** Daily open streak (UTC date key) — retention, does not gate features */
  openStreakDays: { type: Number, default: 0, min: 0 },
  lastOpenDate: { type: String, default: null },
  /** Single-device session: only this installation may use the account */
  activeDeviceId: { type: String, default: null },
  activeDeviceBoundAt: { type: Date, default: null },
  /** Last app build seen on authenticated requests (admin "App versions"); never sent to other users */
  appVersion: { type: String, default: null, select: false },
  appBuild: { type: String, default: null, select: false },
  appPlatform: { type: String, default: null, select: false },
  appVersionSeenAt: { type: Date, default: null, select: false },
  /** Chat access tokens (independent of offers / premiums / trials) */
  tokenBalance: { type: Number, default: 0, min: 0 },
  /**
   * How many times the user bought the 10-token pack.
   * Drives ₹4 → ₹7 → ₹9 progressive pricing (list ₹10).
   */
  tokenPack10PurchaseCount: { type: Number, default: 0, min: 0 },
  /** Last credited Razorpay payment id for token packs (idempotency) */
  lastTokenPaymentId: { type: String, default: null, index: true },
  /**
   * One-time welcome tokens after first profile completion.
   * Null until granted — never grant again.
   */
  welcomeTokensGrantedAt: { type: Date, default: null },
  /**
   * Permanent: set once the user finishes first-time Profile Setup.
   * Never reset — later edits (e.g. clearing bio) must not re-trigger setup.
   */
  profileCompleted: { type: Boolean, default: false },
  profileCompletedAt: { type: Date, default: null },
  /**
   * One-time tokens after photo verification is approved.
   * Null until granted — never grant again.
   */
  photoVerificationTokensGrantedAt: { type: Date, default: null },
  /**
   * Post-gallery first-add tokens (5 each). Count never decreases on remove.
   * New users only — existing galleries are locked out on first init.
   */
  galleryPostRewardCount: { type: Number, default: 0, min: 0 },
  galleryPostRewardInitialized: { type: Boolean, default: false },
  /** Unique invite code for Refer & Earn (e.g. K7M2PQ). Omit until assigned. */
  referralCode: { type: String, sparse: true, unique: true },
  /** Who referred this user (set once on first login) */
  referredBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    index: true,
  },
  referredAt: { type: Date, default: null },
  referralCodeUsed: { type: String, default: null },
  lastSpinDate: { type: String, default: null },
  /** Rolling 24h spin window starts at first spin in the period */
  spinWindowStartedAt: { type: Date, default: null },
  /** 1–7 daily spin reward cycle; wraps back to 1 after day 7 */
  spinCycleDay: { type: Number, default: 0, min: 0, max: 7 },
  spinCycleDate: { type: String, default: null },
  /** Active chat session (server time; duration depends on subscription tier) */
  chatSessionStartedAt: { type: Date, default: null },
  chatSessionExpiresAt: { type: Date, default: null, index: true },
  /** Subscription: free | explore | gold | platinum | black */
  subscriptionPlan: {
    type: String,
    enum: ['free', 'explore', 'gold', 'platinum', 'black'],
    default: 'free',
  },
  subscriptionExpiresAt: { type: Date, default: null, index: true },
  /** Last processed Razorpay payment for subscription (idempotency) */
  lastSubscriptionPaymentId: { type: String, default: null, index: true },
  /** Discover Plus (₹49 / week): unlocks the 50 additional Discover profiles & chat */
  discoverPremiumExpiresAt: { type: Date, default: null, index: true },
  lastDiscoverPremiumPaymentId: { type: String, default: null, index: true },
  /** Extra Discover user IDs currently locked for this viewer (cleared on payment) */
  discoverPremiumLockedIds: { type: [String], default: [] },
  /** Spin allowance within the current 24h window (from first spin) */
  subscriptionSpinsUsedToday: { type: Number, default: 0, min: 0 },
  subscriptionSpinsDate: { type: String, default: null },
  /** Black tier: cap spin token wins per 24h window */
  spinTokensWonToday: { type: Number, default: 0, min: 0 },
  /** Black: daily 40-min discover top spot window */
  discoverTopSpotUntil: { type: Date, default: null },
  discoverTopSpotDate: { type: String, default: null },
  /**
   * Lifetime count of Discover impressions across all viewers. Powers exposure
   * fairness: profiles that have already been served to a lot of people earn
   * less ranking credit, so a handful of popular accounts cannot absorb every
   * impression while newer profiles never surface.
   */
  discoveryExposureCount: { type: Number, default: 0, min: 0 },
  /**
   * The viewer's last-used Discover filters, persisted so the feed can score
   * mutual relevance — "would this person's own filters have shown me?" — and
   * so the app can restore the filters after a restart.
   */
  discoveryPrefs: {
    gender: { type: String, default: '' },
    radiusKm: { type: Number, default: null },
    activeWithinMinutes: { type: Number, default: 0 },
    updatedAt: { type: Date, default: null },
    nearbyCycle: { type: Number, default: 1, min: 1 },
    nearbyCycleAt: { type: Date, default: null },
  },
  /**
   * Explore (random video/voice) match preferences.
   * Independent from Discover filters so Explore can stay dating-focused.
   */
  explorePrefs: {
    showMe: { type: String, default: 'All' },
    verifiedOnly: { type: Boolean, default: false },
    updatedAt: { type: Date, default: null },
  },
  isOnline: { type: Boolean, default: false },
  lastSeen: { type: Date, default: Date.now },
  /** Account deletion fields */
  deletionScheduledAt: { type: Date, default: null, index: true },
  deletionReason: { type: String, default: null },
  isDeactivated: { type: Boolean, default: false, index: true },
  reminderSentAt: { type: Date, default: null },
  /** Permanent moderation ban: sign-in is refused and live sessions are revoked */
  isBanned: { type: Boolean, default: false },
  bannedAt: { type: Date, default: null },
  banReason: { type: String, default: null, maxlength: 500 },
  /**
   * Per-category push opt-outs. Security notifications are intentionally not
   * listed — account alerts are always delivered.
   */
  notificationPrefs: {
    chat: { type: Boolean, default: true },
    social: { type: Boolean, default: true },
    calls: { type: Boolean, default: true },
    wallet: { type: Boolean, default: true },
    system: { type: Boolean, default: true },
    promotions: { type: Boolean, default: true },
    /** WhatsApp-style: show message text in the tray, or only "New message" */
    showMessagePreview: { type: Boolean, default: true },
  },
  /** View engagement nudges tracking (rate limiting) */
  engagementNudges: {
    type: [{
      targetId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      sentAt: { type: Date, default: Date.now },
    }],
    default: [],
  },
  /** Automated anti-spam, fake-profile scoring & shadow-throttling */
  bioHash: { type: String, default: null, index: true },
  spamScore: { type: Number, default: 0, min: 0, max: 100, index: true },
  accountQualityScore: { type: Number, default: 60, min: 0, max: 100 },
  shadowThrottled: { type: Boolean, default: false, index: true },
  shadowThrottleReasons: { type: [String], default: [] },
  spamUpdatedAt: { type: Date, default: null },
  spamSignals: {
    copiedBioMatches: { type: Number, default: 0 },
    spamBioPattern: { type: Boolean, default: false },
    stockImageHits: { type: Number, default: 0 },
    rapidLikeBursts: { type: Number, default: 0 },
    reports24h: { type: Number, default: 0 },
    reports7d: { type: Number, default: 0 },
    duplicatePhotoMatches: { type: Number, default: 0 },
  },
  /** Daily outgoing like quota (10/24h rolling free; unlimited Gold/Platinum/Black) */
  dailyLikesCount: { type: Number, default: 0, min: 0 },
  dailyLikesDate: { type: String, default: null },
  dailyLikesWindowStart: { type: Date, default: null },
  likeBurstWindowStart: { type: Date, default: null },
  likeBurstCount: { type: Number, default: 0, min: 0 },
  /** Daily chat allowance (3 free people per 24h; ₹10 unlocks unlimited chat for 24h) */
  dailyChatWindowStart: { type: Date, default: null },
  dailyChatPersonIds: { type: [String], default: [] },
  dailyChatPassExpiresAt: { type: Date, default: null, index: true },
  lastDailyChatPassPaymentId: { type: String, default: null, index: true },
}, { timestamps: true });

// Nearby $near + eligibility in one compound 2dsphere index
userSchema.index({ location: '2dsphere', isVerified: 1, isDeactivated: 1, deletionScheduledAt: 1 });

// Discovery eligibility — narrows the candidate pool alongside the $near scan
userSchema.index({ isVerified: 1, isDeactivated: 1, deletionScheduledAt: 1 });
// Discovery "active within" filter
userSchema.index({ lastSeen: -1 });
// Discovery freshness boost for newly registered profiles
userSchema.index({ createdAt: -1 });
// Daily suggestion digest — pick recently active accounts without a full scan
userSchema.index({ isDeactivated: 1, deletionScheduledAt: 1, lastSeen: -1 });
// Photo verification moderation queue
userSchema.index({ 'photoVerification.status': 1, 'photoVerification.submittedAt': 1 });
// Retention streak lookups
userSchema.index({ lastOpenDate: 1 });
// View engagement rate limiting
userSchema.index({ 'engagementNudges.sentAt': 1 });

module.exports = mongoose.model('User', userSchema);
