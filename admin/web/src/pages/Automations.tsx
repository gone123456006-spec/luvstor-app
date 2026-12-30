import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, Stat, useToast } from '../components/ui';
import { ago, dateTime, num } from '../format';

type Rule = {
  key: string;
  name: string;
  description: string;
  category: string;
  enabled: boolean;
  intervalMinutes: number;
  config: Record<string, any>;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastStatus: string;
  lastSummary: string;
  lastAffectedCount: number;
  updatedByEmail: string;
};

function RuleCard({ rule, canManage, onUpdated }: { rule: Rule; canManage: boolean; onUpdated: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [interval, setIntervalVal] = useState(String(rule.intervalMinutes));
  const [cfg, setCfg] = useState<Record<string, any>>(rule.config || {});

  const toggle = async () => {
    setBusy(true);
    try {
      await api(`/automations/${encodeURIComponent(rule.key)}`, {
        method: 'PATCH',
        body: { enabled: !rule.enabled },
      });
      toast(`${rule.name} ${!rule.enabled ? 'enabled' : 'paused'}`);
      onUpdated();
    } catch (e: any) {
      toast(e?.message || 'Failed to update rule', 'bad');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const mins = Math.trunc(Number(interval));
    if (!Number.isFinite(mins) || mins < 5 || mins > 10080) {
      toast('Interval must be 5–10080 minutes', 'bad');
      return;
    }
    setBusy(true);
    try {
      await api(`/automations/${encodeURIComponent(rule.key)}`, {
        method: 'PATCH',
        body: { intervalMinutes: mins, config: cfg },
      });
      toast('Rule settings saved');
      onUpdated();
    } catch (e: any) {
      toast(e?.message || 'Save failed', 'bad');
    } finally {
      setBusy(false);
    }
  };

  const runNow = async () => {
    setBusy(true);
    try {
      const res = await api<{ run: { status: string; summary: string } }>(`/automations/${encodeURIComponent(rule.key)}/run`, {
        method: 'POST',
      });
      toast(res.run.summary || 'Automation completed', res.run.status === 'error' ? 'bad' : 'good');
      onUpdated();
    } catch (e: any) {
      toast(e?.message || 'Run failed', 'bad');
    } finally {
      setBusy(false);
    }
  };

  const statusTone = rule.lastStatus === 'ok' ? 'good' : rule.lastStatus === 'error' ? 'bad' : 'muted';

  return (
    <Card className="rule-card">
      <div className="rule-head">
        <div>
          <div className="row gap-sm wrap" style={{ marginBottom: 4 }}>
            <h2 style={{ fontSize: 15 }}>{rule.name}</h2>
            <Badge value={rule.category} tone="info" />
          </div>
          <p className="muted small" style={{ margin: 0 }}>{rule.description}</p>
        </div>
        <label className="switch" title={rule.enabled ? 'Enabled — click to pause' : 'Paused — click to enable'}>
          <input type="checkbox" checked={rule.enabled} disabled={!canManage || busy} onChange={() => void toggle()} />
          <span className="switch-track" />
        </label>
      </div>

      <div className="rule-meta">
        <Badge value={rule.lastStatus === 'idle' ? 'never run' : rule.lastStatus} tone={statusTone} />
        <span>Every {rule.intervalMinutes}m</span>
        {rule.lastRunAt ? <span>Last: {ago(rule.lastRunAt)}</span> : null}
        {rule.enabled && rule.nextRunAt ? <span>Next: {ago(rule.nextRunAt)}</span> : <span>Paused</span>}
        {rule.lastAffectedCount ? <span>Affected: {num(rule.lastAffectedCount)}</span> : null}
      </div>

      {rule.lastSummary ? <div className="note small">{rule.lastSummary}</div> : null}

      {canManage ? (
        <div className="rule-controls">
          <label className="field">
            <span>Every (min)</span>
            <input type="number" min={5} max={10080} value={interval} onChange={(e) => setIntervalVal(e.target.value)} />
          </label>
          {rule.key === 'auto_throttle_spam' ? (
            <>
              <label className="field">
                <span>Min reports/24h</span>
                <input
                  type="number"
                  min={2}
                  max={20}
                  value={cfg.minReports24h ?? 3}
                  onChange={(e) => setCfg((c) => ({ ...c, minReports24h: Number(e.target.value) }))}
                />
              </label>
              <label className="field">
                <span>Min spam score</span>
                <input
                  type="number"
                  min={30}
                  max={100}
                  value={cfg.minSpamScore ?? 70}
                  onChange={(e) => setCfg((c) => ({ ...c, minSpamScore: Number(e.target.value) }))}
                />
              </label>
            </>
          ) : null}
          {rule.key === 'auto_cleanup_stale_presence' ? (
            <>
              <label className="field">
                <span>Stale online (min)</span>
                <input
                  type="number"
                  min={10}
                  max={1440}
                  value={cfg.staleOnlineMinutes ?? 45}
                  onChange={(e) => setCfg((c) => ({ ...c, staleOnlineMinutes: Number(e.target.value) }))}
                />
              </label>
              <label className="field">
                <span>Stuck call (min)</span>
                <input
                  type="number"
                  min={15}
                  max={1440}
                  value={cfg.stuckCallMinutes ?? 120}
                  onChange={(e) => setCfg((c) => ({ ...c, stuckCallMinutes: Number(e.target.value) }))}
                />
              </label>
            </>
          ) : null}
          {rule.key === 'auto_flag_referral_abuse' ? (
            <label className="field">
              <span>Max referrals/24h</span>
              <input
                type="number"
                min={3}
                max={100}
                value={cfg.maxReferrals24h ?? 10}
                onChange={(e) => setCfg((c) => ({ ...c, maxReferrals24h: Number(e.target.value) }))}
              />
            </label>
          ) : null}
          {rule.key === 'auto_reengage_inactive' ? (
            <label className="field" style={{ flexBasis: '100%' }}>
              <span>Push Title</span>
              <input
                value={cfg.title ?? ''}
                onChange={(e) => setCfg((c) => ({ ...c, title: e.target.value }))}
                maxLength={120}
              />
            </label>
          ) : null}
          <div className="row gap-sm">
            <button className="btn btn-sm" onClick={() => void save()} disabled={busy}>Save</button>
            <button className="btn btn-sm btn-primary" onClick={() => void runNow()} disabled={busy}>
              {busy ? 'Running…' : 'Run now'}
            </button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

export default function Automations() {
  const { can } = useAuth();
  const canManage = can('automations.manage');
  const { data, error, loading, reload } = useApi<any>('/automations');

  if (loading && !data) return <Loading text="Loading automations…" />;
  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return null;

  const { rules, recentRuns, stats } = data;

  return (
    <>
      <PageHeader
        title="Automations"
        subtitle="Independent scheduled rules that run directly from the admin service — safety moderation, plan hygiene, presence cleanup, and re-engagement."
        actions={<button className="btn" onClick={reload} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>}
      />

      <div className="stats">
        <Stat label="Active rules" value={`${stats.activeRules} / ${stats.totalRules}`} tone="good" />
        <Stat label="Runs · last 24h" value={stats.runs24h} />
        <Stat label="Actions · last 24h" value={stats.actions24h} />
        <Stat label="Failures · last 24h" value={stats.failed24h} tone={stats.failed24h ? 'bad' : undefined} />
      </div>

      <div className="rule-grid">
        {rules.map((rule: Rule) => (
          <RuleCard key={rule.key} rule={rule} canManage={canManage} onUpdated={reload} />
        ))}
      </div>

      <div className="section-gap" />

      <Card title="Recent automation runs">
        {recentRuns.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Rule</th>
                  <th>Trigger</th>
                  <th>Status</th>
                  <th className="num">Affected</th>
                  <th>Summary</th>
                  <th className="num">Duration</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {recentRuns.map((r: any) => (
                  <tr key={r.id}>
                    <td className="small"><strong>{r.ruleName}</strong></td>
                    <td className="small">{r.trigger === 'manual' ? `Manual (${r.triggeredByEmail})` : 'Scheduled'}</td>
                    <td><Badge value={r.status} tone={r.status === 'ok' ? 'good' : 'bad'} /></td>
                    <td className="num small">{num(r.affectedCount)}</td>
                    <td className="small">{r.summary}</td>
                    <td className="num small">{r.durationMs}ms</td>
                    <td className="small" title={dateTime(r.createdAt)}>{ago(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty text="No automation runs yet. Click 'Run now' on any rule to test it." />
        )}
      </Card>
    </>
  );
}
