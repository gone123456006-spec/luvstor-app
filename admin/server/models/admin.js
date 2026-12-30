const mongoose = require('mongoose');

const { Schema } = mongoose;

const ROLES = ['owner', 'admin', 'moderator', 'support', 'analyst'];

const adminUserSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, default: '', trim: true, maxlength: 80 },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ROLES, required: true },
    active: { type: Boolean, default: true },
    /** Bumped on password change / disable — invalidates existing sessions */
    tokenVersion: { type: Number, default: 0 },
    failedLogins: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    lastLoginIp: { type: String, default: '' },
    mustChangePassword: { type: Boolean, default: false },
    /** Authenticator-app MFA — secrets are AES-GCM encrypted (lib/totp.js) */
    mfaEnabled: { type: Boolean, default: false },
    mfaSecret: { type: String, default: '' },
    mfaPendingSecret: { type: String, default: '' },
    mfaRecoveryCodes: { type: [String], default: [] },
    mfaLastStep: { type: Number, default: -1 },
    mfaEnabledAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'admin_users' },
);

const auditLogSchema = new Schema(
  {
    adminId: { type: Schema.Types.ObjectId, default: null },
    adminEmail: { type: String, default: '' },
    action: { type: String, required: true },
    targetType: { type: String, default: '' },
    targetId: { type: String, default: '' },
    details: { type: Schema.Types.Mixed, default: {} },
    success: { type: Boolean, default: true },
    ip: { type: String, default: '' },
    userAgent: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'admin_audit_logs' },
);
auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ adminId: 1, createdAt: -1 });
auditLogSchema.index({ targetId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

const ticketNoteSchema = new Schema(
  {
    ticketId: { type: Schema.Types.ObjectId, required: true },
    adminId: { type: Schema.Types.ObjectId, required: true },
    adminEmail: { type: String, default: '' },
    kind: { type: String, enum: ['note', 'reply'], default: 'note' },
    text: { type: String, required: true, maxlength: 2000 },
    notified: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'admin_ticket_notes' },
);
ticketNoteSchema.index({ ticketId: 1, createdAt: 1 });

const CAMPAIGN_STATUSES = ['scheduled', 'sending', 'sent', 'failed', 'cancelled'];

const campaignSchema = new Schema(
  {
    title: { type: String, required: true, maxlength: 200 },
    body: { type: String, default: '', maxlength: 1000 },
    type: { type: String, required: true },
    deepLink: { type: String, default: '' },
    segment: { type: String, required: true },
    sendAt: { type: Date, required: true },
    status: { type: String, enum: CAMPAIGN_STATUSES, default: 'scheduled' },
    createdBy: { type: Schema.Types.ObjectId, required: true },
    createdByEmail: { type: String, default: '' },
    audienceAtSend: { type: Number, default: null },
    error: { type: String, default: '' },
    sentAt: { type: Date, default: null },
    claimedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'admin_campaigns' },
);
campaignSchema.index({ status: 1, sendAt: 1 });
campaignSchema.index({ createdAt: -1 });

/** Small key/value settings owned by the admin console (e.g. latest app version) */
const adminSettingSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, maxlength: 100 },
    value: { type: Schema.Types.Mixed, default: null },
    updatedBy: { type: Schema.Types.ObjectId, default: null },
    updatedByEmail: { type: String, default: '' },
  },
  { timestamps: true, collection: 'admin_settings' },
);

const automationRuleSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: '', maxlength: 500 },
    category: { type: String, enum: ['safety', 'revenue', 'operations', 'retention'], default: 'operations' },
    enabled: { type: Boolean, default: false },
    intervalMinutes: { type: Number, default: 15, min: 5, max: 10080 },
    config: { type: Schema.Types.Mixed, default: {} },
    lastRunAt: { type: Date, default: null },
    nextRunAt: { type: Date, default: null },
    lastStatus: { type: String, enum: ['idle', 'ok', 'error'], default: 'idle' },
    lastSummary: { type: String, default: '' },
    lastAffectedCount: { type: Number, default: 0 },
    claimedAt: { type: Date, default: null },
    updatedBy: { type: Schema.Types.ObjectId, default: null },
    updatedByEmail: { type: String, default: '' },
  },
  { timestamps: true, collection: 'admin_automation_rules' },
);
automationRuleSchema.index({ enabled: 1, nextRunAt: 1 });

const automationRunSchema = new Schema(
  {
    ruleKey: { type: String, required: true, index: true },
    ruleName: { type: String, default: '' },
    trigger: { type: String, enum: ['scheduled', 'manual'], default: 'scheduled' },
    triggeredByEmail: { type: String, default: 'scheduler' },
    status: { type: String, enum: ['ok', 'error'], default: 'ok' },
    affectedCount: { type: Number, default: 0 },
    summary: { type: String, default: '' },
    details: { type: Schema.Types.Mixed, default: {} },
    durationMs: { type: Number, default: 0 },
    startedAt: { type: Date, default: Date.now },
    finishedAt: { type: Date, default: Date.now },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'admin_automation_runs' },
);
automationRunSchema.index({ createdAt: -1 });
automationRunSchema.index({ ruleKey: 1, createdAt: -1 });

const AdminUser = mongoose.model('AdminUser', adminUserSchema);
const AdminSetting = mongoose.model('AdminSetting', adminSettingSchema);
const AuditLog = mongoose.model('AuditLog', auditLogSchema);
const TicketNote = mongoose.model('TicketNote', ticketNoteSchema);
const Campaign = mongoose.model('Campaign', campaignSchema);
const AutomationRule = mongoose.model('AutomationRule', automationRuleSchema);
const AutomationRun = mongoose.model('AutomationRun', automationRunSchema);

module.exports = {
  AdminUser,
  AuditLog,
  TicketNote,
  Campaign,
  AdminSetting,
  AutomationRule,
  AutomationRun,
  ROLES,
  CAMPAIGN_STATUSES,
};
