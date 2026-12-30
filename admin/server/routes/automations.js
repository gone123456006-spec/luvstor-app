const express = require('express');
const { AutomationRule, AutomationRun } = require('../models/admin');
const { asyncHandler, HttpError } = require('../lib/http');
const { audit } = require('../lib/audit');
const { requirePermission } = require('../middleware/auth');
const { ensureDefaultRules, executeRule, sanitizeRuleConfig } = require('../lib/automations');

const router = express.Router();

router.get(
  '/',
  requirePermission('automations.view'),
  asyncHandler(async (_req, res) => {
    await ensureDefaultRules();
    const since24h = new Date(Date.now() - 86_400_000);
    const [rules, recentRuns, runs24h, failed24h, actions24hAgg] = await Promise.all([
      AutomationRule.find({}).sort({ category: 1, name: 1 }).lean(),
      AutomationRun.find({}).sort({ createdAt: -1 }).limit(40).lean(),
      AutomationRun.countDocuments({ createdAt: { $gte: since24h } }),
      AutomationRun.countDocuments({ createdAt: { $gte: since24h }, status: 'error' }),
      AutomationRun.aggregate([
        { $match: { createdAt: { $gte: since24h } } },
        { $group: { _id: null, total: { $sum: { $ifNull: ['$affectedCount', 0] } } } },
      ]),
    ]);
    res.json({
      rules: rules.map((r) => ({
        key: r.key,
        name: r.name,
        description: r.description,
        category: r.category,
        enabled: !!r.enabled,
        intervalMinutes: r.intervalMinutes,
        config: r.config || {},
        lastRunAt: r.lastRunAt || null,
        nextRunAt: r.nextRunAt || null,
        lastStatus: r.lastStatus || 'idle',
        lastSummary: r.lastSummary || '',
        lastAffectedCount: r.lastAffectedCount || 0,
        updatedByEmail: r.updatedByEmail || '',
      })),
      recentRuns: recentRuns.map((x) => ({
        id: String(x._id),
        ruleKey: x.ruleKey,
        ruleName: x.ruleName,
        trigger: x.trigger,
        triggeredByEmail: x.triggeredByEmail,
        status: x.status,
        affectedCount: x.affectedCount || 0,
        summary: x.summary || '',
        details: x.details || {},
        durationMs: x.durationMs || 0,
        createdAt: x.createdAt,
      })),
      stats: {
        totalRules: rules.length,
        activeRules: rules.filter((r) => r.enabled).length,
        runs24h,
        failed24h,
        actions24h: actions24hAgg[0]?.total || 0,
      },
    });
  }),
);

router.patch(
  '/:key',
  requirePermission('automations.manage'),
  asyncHandler(async (req, res) => {
    await ensureDefaultRules();
    const rule = await AutomationRule.findOne({ key: req.params.key });
    if (!rule) throw new HttpError(404, 'Automation rule not found');

    const update = {
      updatedBy: req.admin.id,
      updatedByEmail: req.admin.email,
    };

    if (typeof req.body?.enabled === 'boolean') {
      update.enabled = req.body.enabled;
      update.nextRunAt = req.body.enabled
        ? new Date(Date.now() + Math.max(5, Number(req.body?.intervalMinutes ?? rule.intervalMinutes) || 15) * 60_000)
        : null;
    }

    if (req.body?.intervalMinutes !== undefined) {
      const n = Math.trunc(Number(req.body.intervalMinutes));
      if (!Number.isFinite(n) || n < 5 || n > 10080) {
        throw new HttpError(400, 'Interval must be between 5 and 10080 minutes');
      }
      update.intervalMinutes = n;
      if (update.enabled ?? rule.enabled) {
        update.nextRunAt = new Date(Date.now() + n * 60_000);
      }
    }

    if (req.body?.config && typeof req.body.config === 'object') {
      update.config = sanitizeRuleConfig(rule.key, { ...(rule.config || {}), ...req.body.config });
    }

    const updated = await AutomationRule.findOneAndUpdate(
      { _id: rule._id },
      { $set: update },
      { returnDocument: 'after' },
    ).lean();

    await audit(req, 'automations.update', {
      targetType: 'automation',
      targetId: rule.key,
      details: { enabled: updated.enabled, intervalMinutes: updated.intervalMinutes, config: updated.config },
    });

    res.json({ ok: true, rule: updated });
  }),
);

router.post(
  '/:key/run',
  requirePermission('automations.manage'),
  asyncHandler(async (req, res) => {
    await ensureDefaultRules();
    const rule = await AutomationRule.findOne({ key: req.params.key });
    if (!rule) throw new HttpError(404, 'Automation rule not found');

    const run = await executeRule(rule, {
      trigger: 'manual',
      triggeredByEmail: req.admin.email,
    });

    await audit(req, 'automations.run', {
      targetType: 'automation',
      targetId: rule.key,
      details: { status: run.status, affectedCount: run.affectedCount, summary: run.summary },
    });

    res.json({ ok: true, run });
  }),
);

module.exports = router;
