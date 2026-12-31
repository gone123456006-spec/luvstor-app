import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import {
  Avatar,
  Badge,
  Card,
  ConfirmAction,
  Empty,
  ErrorBox,
  KeyValue,
  Loading,
  Modal,
  PageHeader,
  PLAN_LABELS,
  PlanBadge,
  Stat,
  Tabs,
  UserChip,
  useToast,
} from '../components/ui';
import { platformLabel, VersionStatusBadge, type AppInfo } from '../components/AppVersion';
import { ago, dateTime, duration, inr, label, mediaUrl, num, pct } from '../format';

type Action =
  | 'ban'
  | 'unban'
  | 'logout'
  | 'tokens'
  | 'plan'
  | 'reset'
  | 'restore'
  | 'notify'
  | 'throttle'
  | 'unthrottle'
  | 'clear_signals'
  | 'reset_quotas'
  | 'verify_approve'
  | 'verify_reject'
  | null;

type DetailTab = 'spending' | 'location' | 'profile' | 'social' | 'trust' | 'activity';

function SendToUser({ user, onClose }: { user: { id: string; name?: string; email: string }; onClose: () => void }) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    if (!title.trim()) return setError('Title is required');
    setBusy(true);
    setError(null);
    try {
      await api('/notifications/send', { method: 'POST', body: { type: 'system', title, body, recipients: [user.id] } });
      toast(`Notification sent to ${user.name || user.email}`);
      onClose();
    } catch (e: any) {
      setError(e?.message || 'Send failed');
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Send notification to ${user.name || user.email}`}
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={send} disabled={busy}>{busy ? 'Sending…' : 'Send'}</button>
        </>
      }
    >
      <div className="stack">
        <label className="field">
          <span>Title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus />
        </label>
        <label className="field">
          <span>Message</span>
          <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} />
        </label>
        <p className="muted small">Delivered as a push notification and saved in the user's in-app notification list.</p>
        {error ? <div className="error-box">{error}</div> : null}
      </div>
    </Modal>
  );
}

function GrantPlanModal({
  user,
  onDone,
  onClose,
}: {
  user: any;
  onDone: () => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [kind, setKind] = useState<'plan' | 'discover_premium' | 'chat_pass'>('plan');
  const [plan, setPlan] = useState(user.plan || 'gold');
  const [days, setDays] = useState('30');
  const [hours, setHours] = useState('24');
  const [revoke, setRevoke] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!reason.trim()) return setError('Reason is required for the audit log');
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, any> = { kind, reason: reason.trim() };
      if (kind === 'plan') {
        body.plan = plan;
        if (plan !== 'free') body.days = Math.trunc(Number(days) || 30);
      } else if (kind === 'discover_premium') {
        if (revoke) body.revoke = true;
        else body.days = Math.trunc(Number(days) || 7);
      } else {
        if (revoke) body.revoke = true;
        else body.hours = Math.trunc(Number(hours) || 24);
      }
      await api(`/users/${user.id}/subscription`, { method: 'POST', body });
      toast('Entitlement updated');
      onDone();
      onClose();
    } catch (e: any) {
      setError(e?.message || 'Update failed');
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Manage plan & passes"
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
            {busy ? 'Saving…' : 'Apply'}
          </button>
        </>
      }
    >
      <div className="stack">
        <label className="field">
          <span>What to update</span>
          <select
            value={kind}
            onChange={(e) => {
              const v = e.target.value as 'plan' | 'discover_premium' | 'chat_pass';
              setKind(v);
              setRevoke(false);
              if (v === 'discover_premium') setDays('7');
              if (v === 'plan') setDays('30');
            }}
          >
            <option value="plan">Subscription plan (Free / Explore / Gold / Platinum / Black)</option>
            <option value="discover_premium">Discover Plus (₹49 / wk — 50 extra profiles)</option>
            <option value="chat_pass">24h Unlimited Chat Pass (₹10)</option>
          </select>
        </label>

        {kind === 'plan' ? (
          <>
            <label className="field">
              <span>Plan</span>
              <select value={plan} onChange={(e) => setPlan(e.target.value)}>
                <option value="free">Free (revoke paid plan)</option>
                <option value="explore">Explore Plus</option>
                <option value="gold">Gold</option>
                <option value="platinum">Platinum</option>
                <option value="black">Black</option>
              </select>
            </label>
            {plan !== 'free' ? (
              <label className="field">
                <span>Duration (days from now)</span>
                <input type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} />
              </label>
            ) : null}
          </>
        ) : (
          <>
            <label className="row gap-sm" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={revoke} onChange={(e) => setRevoke(e.target.checked)} />
              <span>Revoke access immediately</span>
            </label>
            {!revoke && kind === 'discover_premium' ? (
              <label className="field">
                <span>Duration (days from now)</span>
                <input type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} />
              </label>
            ) : null}
            {!revoke && kind === 'chat_pass' ? (
              <label className="field">
                <span>Duration (hours from now)</span>
                <input type="number" min={1} max={168} value={hours} onChange={(e) => setHours(e.target.value)} />
              </label>
            ) : null}
          </>
        )}

        <label className="field">
          <span>Reason — saved in audit log</span>
          <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
        </label>
        {error ? <div className="error-box">{error}</div> : null}
      </div>
    </Modal>
  );
}

export default function UserDetail() {
  const { id = '' } = useParams();
  const { admin, can } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useApi<any>(`/users/${encodeURIComponent(id)}`);
  const [tab, setTab] = useState<DetailTab>('spending');
  const [action, setAction] = useState<Action>(null);
  const [amount, setAmount] = useState('');
  const [quotaTarget, setQuotaTarget] = useState<'both' | 'likes' | 'chats'>('both');

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return null;

  const { user: u, stats, spending, location, quotas, antiSpam } = data;
  const app: AppInfo | null = data.app || null;
  const pv = u.photoVerificationDetail || {};
  const base = admin?.mediaBaseUrl || '';
  const spamScore = Number(antiSpam?.spamScore) || 0;
  const qualityScore = Number(antiSpam?.accountQualityScore ?? 60);
  const signals = antiSpam?.signals || {};
  const passesTotal = (spending?.discoverPremium?.amountInr || 0) + (spending?.chatPass?.amountInr || 0);
  const passesCount = (spending?.discoverPremium?.count || 0) + (spending?.chatPass?.count || 0);

  const run = async (path: string, body: object, message: string) => {
    await api(`/users/${u.id}/${path}`, { method: 'POST', body });
    toast(message);
    reload();
  };

  const copyCoords = async () => {
    if (!location?.hasLocation) return;
    try {
      await navigator.clipboard.writeText(`${location.lat}, ${location.lng}`);
      toast('Coordinates copied');
    } catch {
      toast(`${location.lat}, ${location.lng}`);
    }
  };

  return (
    <>
      <PageHeader
        title="User inspector"
        subtitle={`${u.email} · ${u.publicId || 'no public ID'} · joined ${dateTime(u.createdAt)}`}
        actions={
          <>
            <Link className="btn" to="/users">Back to users</Link>
            {can('users.subscription') ? (
              <button className="btn btn-primary" onClick={() => setAction('plan')}>Manage plan</button>
            ) : null}
            {can('users.tokens') ? (
              <button className="btn" onClick={() => { setAmount(''); setAction('tokens'); }}>Tokens</button>
            ) : null}
            {can('notifications.send') ? (
              <button className="btn" onClick={() => setAction('notify')}>Notify</button>
            ) : null}
            {can('users.logout') ? (
              <button className="btn" onClick={() => setAction('logout')}>Force sign-out</button>
            ) : null}
            {can('users.restore') && u.status === 'deleting' ? (
              <button className="btn btn-primary" onClick={() => setAction('restore')}>Cancel deletion</button>
            ) : null}
            {can('users.ban') && u.status === 'banned' ? (
              <button className="btn btn-primary" onClick={() => setAction('unban')}>Unblock</button>
            ) : null}
            {can('users.ban') && !u.isBanned ? (
              <button className="btn btn-danger" onClick={() => setAction('ban')}>Block</button>
            ) : null}
          </>
        }
      />

      {u.isBanned ? (
        <div className="error-box" style={{ marginBottom: 14 }}>
          <strong>Permanently blocked</strong> {u.bannedAt ? `on ${dateTime(u.bannedAt)}` : ''}. This account cannot sign in with Google or email OTP.
          {u.banReason ? <div className="small" style={{ marginTop: 4 }}>Reason: {u.banReason}</div> : null}
        </div>
      ) : null}

      {antiSpam?.shadowThrottled ? (
        <div className="warn-box" style={{ marginBottom: 14 }}>
          <strong>Shadow-throttled in Discover</strong>
          {antiSpam.shadowThrottleReasons?.length ? (
            <span className="small"> · {antiSpam.shadowThrottleReasons.join(', ')}</span>
          ) : null}
        </div>
      ) : null}

      <div className="detail-hero">
        <Avatar src={u.photo} name={u.name} size={68} />
        <div className="detail-hero-info">
          <div className="detail-hero-name">
            <span>{u.name || '(no name)'}{u.age ? `, ${u.age}` : ''}</span>
            <span className={u.isOnline ? 'online-dot' : 'offline-dot'} title={u.isOnline ? 'Online' : 'Offline'} />
            <Badge value={u.status === 'banned' ? 'blocked' : u.status} tone={u.status === 'banned' ? 'bad' : undefined} />
            <PlanBadge plan={u.plan} />
            {u.photoVerification === 'approved' ? <Badge value="verified" tone="good" /> : null}
            {u.hasDiscoverPremium ? <Badge value="Discover Plus" tone="info" /> : null}
            {u.hasChatPass ? <Badge value="24h Chat Pass" tone="info" /> : null}
            {antiSpam?.shadowThrottled ? <Badge value="throttled" tone="warn" /> : null}
          </div>
          <div className="muted small" style={{ marginTop: 4 }}>
            {u.gender || '—'} · {u.authProvider} login · {u.isOnline ? 'Online now' : `Last seen ${ago(u.lastSeen)}`} ·{' '}
            <strong>{num(u.tokenBalance)} tokens</strong>
            {location?.hasLocation ? ` · GPS ${location.lat}, ${location.lng}` : ' · No GPS fix'}
          </div>
        </div>
        <div className="detail-hero-spend">
          <div className="label">Lifetime spend</div>
          <div className="amount">{inr(spending?.totalInr || 0)}</div>
          <div className="muted small">{num(spending?.orderCount || 0)} paid order{spending?.orderCount === 1 ? '' : 's'}</div>
        </div>
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'spending', label: 'Spending & billing' },
          { key: 'location', label: 'Live location & device' },
          { key: 'profile', label: 'Profile & media' },
          { key: 'social', label: 'Social, chat & quotas' },
          { key: 'trust', label: `Trust & anti-spam${spamScore >= 55 ? ' !' : ''}` },
          { key: 'activity', label: `Reports, calls & support (${stats.reportsReceived + stats.calls + data.tickets.length})` },
        ]}
      />

      {tab === 'spending' ? (
        <>
          <div className="spend-grid">
            <Stat
              label="Total ₹ spent"
              value={inr(spending?.totalInr || 0)}
              tone={(spending?.totalInr || 0) > 0 ? 'good' : undefined}
              hint={spending?.lastPurchaseAt ? `Last paid ${ago(spending.lastPurchaseAt)}` : 'No paid orders yet'}
            />
            <Stat
              label="Coins / Token packs"
              value={inr(spending?.coins?.amountInr || 0)}
              hint={`${num(spending?.coins?.count || 0)} packs · ${num(spending?.coins?.tokensBought || 0)} coins bought`}
            />
            <Stat
              label="Subscriptions"
              value={inr(spending?.subscriptions?.amountInr || 0)}
              hint={`${num(spending?.subscriptions?.count || 0)} plan purchases`}
            />
            <Stat
              label="Discover Plus & Chat Pass"
              value={inr(passesTotal)}
              hint={`₹49 Plus: ${num(spending?.discoverPremium?.count || 0)} · ₹10 Pass: ${num(spending?.chatPass?.count || 0)} (${passesCount} total)`}
            />
            <Stat
              label="GST recorded"
              value={inr(spending?.gstTotalInr || 0)}
              hint={`Current wallet: ${num(u.tokenBalance)} tokens`}
            />
          </div>

          <Card
            title="GST receipts & payment history"
            actions={
              can('users.subscription') ? (
                <button className="btn btn-sm btn-primary" onClick={() => setAction('plan')}>Grant / edit plan</button>
              ) : null
            }
          >
            {spending?.transactions?.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Invoice</th>
                      <th>Item</th>
                      <th>Type</th>
                      <th className="num">Taxable</th>
                      <th className="num">GST</th>
                      <th className="num">Total</th>
                      <th>Status</th>
                      <th>Order / Payment</th>
                      <th>Paid at</th>
                    </tr>
                  </thead>
                  <tbody>
                    {spending.transactions.map((tx: any) => (
                      <tr key={tx.id}>
                        <td className="mono small">{tx.invoiceNumber || '—'}</td>
                        <td className="small">
                          <strong>{tx.title}</strong>
                          {tx.tokensCredited ? <div className="muted">{num(tx.tokensCredited)} tokens</div> : null}
                        </td>
                        <td><Badge value={tx.type} tone={tx.type === 'token_pack' ? 'info' : 'good'} /></td>
                        <td className="num small">{inr(tx.taxableAmountInr)}</td>
                        <td className="num small">{inr(tx.gstTotalInr)}</td>
                        <td className="num small"><strong>{inr(tx.amountInr)}</strong></td>
                        <td><Badge value={tx.status === 'paid' ? 'captured' : tx.status} /></td>
                        <td className="mono small">
                          <div>{tx.razorpayOrderId || '—'}</div>
                          {tx.razorpayPaymentId ? <div className="muted">{tx.razorpayPaymentId}</div> : null}
                        </td>
                        <td className="small" title={dateTime(tx.paidAt)}>{ago(tx.paidAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty text="No recorded transactions in the payment ledger for this user." />
            )}
          </Card>

          <Card title="Active entitlements">
            <KeyValue
              rows={[
                ['Subscription plan', <><PlanBadge plan={u.plan} /> {u.subscriptionExpiresAt ? <span className="muted small">until {dateTime(u.subscriptionExpiresAt)}</span> : null}</>],
                ['Discover Plus (₹49/wk)', u.discoverPremiumExpiresAt ? dateTime(u.discoverPremiumExpiresAt) : 'Not active'],
                ['24h Chat Pass (₹10)', u.dailyChatPassExpiresAt ? dateTime(u.dailyChatPassExpiresAt) : 'Not active'],
                ['Active chat session', u.chatSessionExpiresAt ? dateTime(u.chatSessionExpiresAt) : '—'],
                ['10-token packs bought (legacy)', num(u.tokenPack10PurchaseCount)],
                ['Welcome tokens granted', u.welcomeTokensGrantedAt ? dateTime(u.welcomeTokensGrantedAt) : 'Not granted'],
                ['Photo verification bonus', u.photoVerificationTokensGrantedAt ? dateTime(u.photoVerificationTokensGrantedAt) : 'Not granted'],
              ]}
            />
          </Card>
        </>
      ) : null}

      {tab === 'location' ? (
        <div className="grid grid-2">
          <Card
            title="Live GPS location"
            actions={
              location?.hasLocation ? (
                <div className="row gap-sm wrap">
                  <button className="btn btn-sm" onClick={() => void copyCoords()}>Copy coords</button>
                  <a className="btn btn-sm" href={location.googleMapsUrl} target="_blank" rel="noreferrer noopener">Google Maps</a>
                  <a className="btn btn-sm" href={location.osmUrl} target="_blank" rel="noreferrer noopener">OpenStreetMap</a>
                </div>
              ) : null
            }
          >
            {location?.hasLocation ? (
              <div className="stack">
                <iframe
                  title={`Map for ${u.name || u.id}`}
                  src={location.osmEmbedUrl}
                  className="map-frame"
                  loading="lazy"
                  referrerPolicy="no-referrer"
                />
                <KeyValue
                  rows={[
                    ['Coordinates', <span className="mono">{location.lat}, {location.lng}</span>],
                    ['Presence', u.isOnline ? <Badge value="online now" tone="good" /> : `Offline · last seen ${ago(u.lastSeen)}`],
                    ['Discovery radius', location.radiusKm != null ? `${location.radiusKm} km` : '—'],
                    ['Location setup', location.setupCompletedAt ? dateTime(location.setupCompletedAt) : '—'],
                  ]}
                />
              </div>
            ) : (
              <Empty text="No real GPS fix saved for this user yet (coordinates are [0, 0])." />
            )}
          </Card>

          <div className="stack">
            <Card title="App & session">
              <KeyValue
                rows={[
                  ['User ID', <span className="mono">{u.id}</span>],
                  ['Bound device', u.activeDeviceId ? `${u.activeDeviceId} · ${ago(u.activeDeviceBoundAt)}` : 'None'],
                  [
                    'App version',
                    app?.version ? (
                      <>
                        <span className="mono">{app.version}</span>
                        {app.build ? <span className="muted small"> (build {app.build})</span> : null}
                        {app.platform ? <span className="muted small"> · {platformLabel(app.platform)}</span> : null}{' '}
                        <VersionStatusBadge status={app.status} />
                        <div className="muted small">
                          {app.status === 'outdated' && app.latest ? `Latest is ${app.latest}. ` : ''}
                          {app.source === 'push' ? 'From push registration' : app.seenAt ? `Seen ${ago(app.seenAt)}` : ''}
                        </div>
                      </>
                    ) : (
                      <span className="muted">Unknown</span>
                    ),
                  ],
                  ['Last updated', dateTime(u.updatedAt)],
                  ['Deletion scheduled', u.deletionScheduledAt ? dateTime(u.deletionScheduledAt) : '—'],
                ]}
              />
            </Card>

            <Card title="Registered push devices">
              {data.devices.length ? (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Device</th><th>App</th><th>Push</th><th>Last used</th></tr></thead>
                    <tbody>
                      {data.devices.map((d: any) => (
                        <tr key={d.id}>
                          <td className="small">{d.deviceName || d.platform}</td>
                          <td className="small">{d.appVersion || '—'}</td>
                          <td><Badge value={d.active ? 'active' : 'inactive'} tone={d.active ? 'good' : 'muted'} /></td>
                          <td className="small">{ago(d.lastUsedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty text="No registered devices." />
              )}
            </Card>
          </div>
        </div>
      ) : null}

      {tab === 'profile' ? (
        <div className="grid grid-2">
          <Card title="Profile & gallery">
            {u.coverPhoto ? (
              <a href={mediaUrl(base, u.coverPhoto)} target="_blank" rel="noreferrer noopener">
                <img className="cover-banner" src={mediaUrl(base, u.coverPhoto)} alt="Cover" loading="lazy" referrerPolicy="no-referrer" />
              </a>
            ) : null}
            <KeyValue
              rows={[
                ['Bio', u.bio || <span className="muted">—</span>],
                [
                  'Interests',
                  u.interests.length ? (
                    <div className="interest-pills">
                      {u.interests.map((it: string) => <span key={it} className="interest-pill">{it}</span>)}
                    </div>
                  ) : (
                    <span className="muted">—</span>
                  ),
                ],
                ['Relationship goal', u.relationshipGoal || '—'],
                ['Height', u.height ? `${u.height} cm` : '—'],
                ['Show me', u.showMe || '—'],
                ['Profile setup', u.profileCompleted ? `Completed ${u.profileCompletedAt ? dateTime(u.profileCompletedAt) : ''}` : 'Not completed'],
                ['Referral code', u.referralCode || '—'],
                ['Referred by', u.referredBy ? <UserChip user={u.referredBy} /> : '—'],
                ['Successful referrals', num(stats.referralsMade)],
              ]}
            />
            {u.photos.length ? (
              <div style={{ marginTop: 14 }}>
                <div className="muted small" style={{ marginBottom: 6 }}>Posts gallery ({u.photos.length}/6)</div>
                <div className="photo-grid">
                  {u.photos.map((p: string, i: number) => (
                    <a key={i} href={mediaUrl(base, p)} target="_blank" rel="noreferrer noopener">
                      <img src={mediaUrl(base, p)} alt="" loading="lazy" referrerPolicy="no-referrer" />
                    </a>
                  ))}
                </div>
              </div>
            ) : null}
          </Card>

          <div className="stack">
            <Card
              title="Photo verification"
              actions={
                can('users.verification') ? (
                  <div className="row gap-sm wrap">
                    {u.photoVerification === 'pending' ? (
                      <>
                        <button className="btn btn-sm btn-primary" onClick={() => setAction('verify_approve')}>Approve</button>
                        <button className="btn btn-sm btn-danger" onClick={() => setAction('verify_reject')}>Reject</button>
                      </>
                    ) : null}
                    {u.photoVerification !== 'none' ? (
                      <button className="btn btn-sm" onClick={() => setAction('reset')}>Reset</button>
                    ) : null}
                  </div>
                ) : null
              }
            >
              <div className="row gap wrap" style={{ marginBottom: 12 }}>
                {u.photo ? (
                  <div>
                    <div className="muted small" style={{ marginBottom: 4 }}>Profile DP</div>
                    <img src={mediaUrl(base, u.photo)} alt="DP" className="photo-box" style={{ padding: 0 }} loading="lazy" referrerPolicy="no-referrer" />
                  </div>
                ) : null}
                {pv.selfieUrl ? (
                  <div>
                    <div className="muted small" style={{ marginBottom: 4 }}>Selfie ({pv.pose || 'pose'})</div>
                    <a href={mediaUrl(base, pv.selfieUrl)} target="_blank" rel="noreferrer noopener">
                      <img src={mediaUrl(base, pv.selfieUrl)} alt="Selfie" className="photo-box selfie" style={{ padding: 0 }} loading="lazy" referrerPolicy="no-referrer" />
                    </a>
                  </div>
                ) : null}
              </div>
              <KeyValue
                rows={[
                  ['Status', <Badge value={u.photoVerification} />],
                  ['Match score', pv.matchScore != null ? pct(pv.matchScore > 1 ? pv.matchScore / 100 : pv.matchScore) : '—'],
                  ['Submitted', pv.submittedAt ? dateTime(pv.submittedAt) : '—'],
                  ['Reviewed', pv.reviewedAt ? dateTime(pv.reviewedAt) : '—'],
                  ['Review note', pv.reviewNote || '—'],
                ]}
              />
            </Card>

            <Card title="Preferences">
              <KeyValue
                rows={[
                  ['Discover filter', `${u.discoveryPrefs?.gender || 'Default'} · ${u.discoveryPrefs?.radiusKm ?? u.distance ?? '—'} km`],
                  ['Explore prefs', `${u.explorePrefs?.showMe || 'All'}${u.explorePrefs?.verifiedOnly ? ' · Verified only' : ''}`],
                  ['Push chat', u.notificationPrefs?.chat === false ? 'Muted' : 'On'],
                  ['Push social', u.notificationPrefs?.social === false ? 'Muted' : 'On'],
                  ['Push calls', u.notificationPrefs?.calls === false ? 'Muted' : 'On'],
                  ['Message preview', u.notificationPrefs?.showMessagePreview === false ? 'Hidden' : 'Shown'],
                ]}
              />
            </Card>
          </div>
        </div>
      ) : null}

      {tab === 'social' ? (
        <>
          <div className="stats">
            <Stat label="Friends" value={stats.friends} />
            <Stat label="Mutual matches" value={stats.matches} />
            <Stat label="Likes sent / received" value={`${num(stats.likesSent)} / ${num(stats.likesReceived)}`} />
            <Stat label="Messages sent / received" value={`${num(stats.messagesSent)} / ${num(stats.messagesReceived)}`} />
            <Stat label="Conversations" value={stats.conversations} />
            <Stat label="Profile views (in / out)" value={`${num(stats.profileViewsReceived)} / ${num(stats.profileViewsMade)}`} />
            <Stat label="Calls" value={stats.calls} />
            <Stat label="Open streak" value={`${num(u.openStreakDays)}d`} hint={`Spin day ${u.spinCycleDay || 0} · ${num(u.discoveryExposureCount)} impressions`} />
          </div>

          <Card
            title="Daily rolling 24h quotas"
            actions={
              can('users.tokens') ? (
                <button className="btn btn-sm" onClick={() => { setQuotaTarget('both'); setAction('reset_quotas'); }}>
                  Reset quotas
                </button>
              ) : null
            }
          >
            <div className="grid grid-2">
              <div className="note">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>Daily likes</strong>
                  <span className="mono">{quotas?.dailyLikes?.used || 0} / {quotas?.dailyLikes?.limit || 10}</span>
                </div>
                <div className="meter">
                  <div
                    className={`meter-fill ${(quotas?.dailyLikes?.used || 0) >= (quotas?.dailyLikes?.limit || 10) ? 'meter-bad' : 'meter-good'}`}
                    style={{ width: `${Math.min(100, ((quotas?.dailyLikes?.used || 0) / (quotas?.dailyLikes?.limit || 10)) * 100)}%` }}
                  />
                </div>
                <div className="muted small" style={{ marginTop: 6 }}>
                  {quotas?.dailyLikes?.resetAt ? `Resets ${dateTime(quotas.dailyLikes.resetAt)}` : 'Window not started'}
                </div>
              </div>

              <div className="note">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>Daily chat people</strong>
                  <span className="mono">
                    {quotas?.dailyChats?.hasActivePass
                      ? 'Unlimited (₹10 pass)'
                      : `${quotas?.dailyChats?.used || 0} / ${quotas?.dailyChats?.limit || 3}`}
                  </span>
                </div>
                <div className="meter">
                  <div
                    className={`meter-fill ${quotas?.dailyChats?.hasActivePass ? 'meter-good' : (quotas?.dailyChats?.used || 0) >= (quotas?.dailyChats?.limit || 3) ? 'meter-warn' : 'meter-good'}`}
                    style={{
                      width: quotas?.dailyChats?.hasActivePass
                        ? '100%'
                        : `${Math.min(100, ((quotas?.dailyChats?.used || 0) / (quotas?.dailyChats?.limit || 3)) * 100)}%`,
                    }}
                  />
                </div>
                <div className="muted small" style={{ marginTop: 6 }}>
                  {quotas?.dailyChats?.hasActivePass
                    ? `Pass active until ${dateTime(quotas.dailyChats.passExpiresAt)}`
                    : quotas?.dailyChats?.resetAt
                      ? `Resets ${dateTime(quotas.dailyChats.resetAt)}`
                      : 'Window not started'}
                </div>
              </div>
            </div>
          </Card>
        </>
      ) : null}

      {tab === 'trust' ? (
        <div className="grid grid-2">
          <Card
            title="Anti-spam & shadow-throttling"
            actions={
              can('moderation.act') ? (
                <div className="row gap-sm wrap">
                  {antiSpam?.shadowThrottled ? (
                    <button className="btn btn-sm btn-primary" onClick={() => setAction('unthrottle')}>Unthrottle</button>
                  ) : (
                    <button className="btn btn-sm btn-danger" onClick={() => setAction('throttle')}>Shadow-throttle</button>
                  )}
                  <button className="btn btn-sm" onClick={() => setAction('clear_signals')}>Clear signals</button>
                </div>
              ) : null
            }
          >
            <div className="stack">
              <div>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>Spam score</strong>
                  <span className="mono">{spamScore} / 100</span>
                </div>
                <div className="meter">
                  <div
                    className={`meter-fill ${spamScore >= 55 ? 'meter-bad' : spamScore >= 30 ? 'meter-warn' : 'meter-good'}`}
                    style={{ width: `${Math.min(100, spamScore)}%` }}
                  />
                </div>
              </div>
              <div>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>Account quality score</strong>
                  <span className="mono">{qualityScore} / 100</span>
                </div>
                <div className="meter">
                  <div
                    className={`meter-fill ${qualityScore >= 60 ? 'meter-good' : qualityScore >= 35 ? 'meter-warn' : 'meter-bad'}`}
                    style={{ width: `${Math.min(100, qualityScore)}%` }}
                  />
                </div>
              </div>
              <KeyValue
                rows={[
                  ['Shadow throttled', antiSpam?.shadowThrottled ? <Badge value="yes" tone="bad" /> : <Badge value="no" tone="good" />],
                  ['Throttle reasons', antiSpam?.shadowThrottleReasons?.length ? antiSpam.shadowThrottleReasons.join(', ') : '—'],
                  ['Blocked by users', <span style={{ color: stats.blockedBy >= 3 ? 'var(--bad)' : undefined }}>{num(stats.blockedBy)}</span>],
                  ['Reports received / made', `${num(stats.reportsReceived)} / ${num(stats.reportsMade)}`],
                  ['Last scored', antiSpam?.spamUpdatedAt ? dateTime(antiSpam.spamUpdatedAt) : '—'],
                ]}
              />
            </div>
          </Card>

          <Card title="Detection signals">
            <KeyValue
              rows={[
                ['Copied bio matches', num(signals.copiedBioMatches || 0)],
                ['Spam bio pattern', signals.spamBioPattern ? <Badge value="flagged" tone="bad" /> : 'Clean'],
                ['Stock image hits', num(signals.stockImageHits || 0)],
                ['Duplicate photo matches', num(signals.duplicatePhotoMatches || 0)],
                ['Rapid like bursts', num(signals.rapidLikeBursts || 0)],
                ['Reports in 24h', num(signals.reports24h || 0)],
                ['Reports in 7d', num(signals.reports7d || 0)],
              ]}
            />
          </Card>
        </div>
      ) : null}

      {tab === 'activity' ? (
        <div className="stack">
          <div className="grid grid-2">
            <Card title="Recent reports">
              {data.reports.length ? (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>When</th><th>Direction</th><th>Reason</th><th>Status</th></tr></thead>
                    <tbody>
                      {data.reports.map((r: any) => (
                        <tr key={r.id}>
                          <td className="small">{ago(r.createdAt)}</td>
                          <td className="small">
                            {r.reported?.id === u.id ? <>by <UserChip user={r.reporter} /></> : <>against <UserChip user={r.reported} /></>}
                          </td>
                          <td className="small" title={r.details}>{label(r.reason)}</td>
                          <td><Badge value={r.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <Empty text="No reports." />}
            </Card>

            <Card title="Recent calls">
              {data.calls.length ? (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>When</th><th>With</th><th>Type</th><th>Result</th><th className="num">Length</th></tr></thead>
                    <tbody>
                      {data.calls.map((c: any) => (
                        <tr key={c.id}>
                          <td className="small">{ago(c.startedAt)}</td>
                          <td className="small">{c.direction === 'outgoing' ? '→ ' : '← '}<UserChip user={c.other} /></td>
                          <td className="small">{c.type}</td>
                          <td><Badge value={c.status} />{c.endReason ? <span className="muted small"> {label(c.endReason)}</span> : null}</td>
                          <td className="num small">{duration(c.durationSec)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <Empty text="No calls." />}
            </Card>
          </div>

          <Card title="Support tickets">
            {data.tickets.length ? (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>#</th><th>Subject</th><th>Status</th><th>Opened</th></tr></thead>
                  <tbody>
                    {data.tickets.map((t: any) => (
                      <tr key={t.id}>
                        <td className="small">{can('support.view') ? <Link to={`/support?ticket=${t.id}`}>{t.ticketNumber}</Link> : t.ticketNumber}</td>
                        <td className="small">{t.subject}</td>
                        <td><Badge value={t.status} /></td>
                        <td className="small">{ago(t.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty text="No tickets." />}
          </Card>
        </div>
      ) : null}

      {action === 'plan' ? <GrantPlanModal user={u} onDone={reload} onClose={() => setAction(null)} /> : null}
      {action === 'notify' ? <SendToUser user={u} onClose={() => setAction(null)} /> : null}
      {action === 'ban' ? (
        <ConfirmAction
          title="Block permanently"
          danger
          confirmLabel="Block permanently"
          reason
          reasonRequired
          message={
            <>
              <strong>{u.name || u.email}</strong> is signed out immediately and cannot sign in again with{' '}
              <span className="mono">{u.email}</span>. Works even if the main API is sleeping.
            </>
          }
          onConfirm={(reason) => run('ban', { reason }, 'User permanently blocked')}
          onClose={() => setAction(null)}
        />
      ) : null}
      {action === 'unban' ? (
        <ConfirmAction
          title="Unblock user"
          confirmLabel="Unblock"
          reason
          message="The user can sign in again and their profile becomes visible."
          onConfirm={(reason) => run('unban', { reason }, 'User unblocked')}
          onClose={() => setAction(null)}
        />
      ) : null}
      {action === 'logout' ? (
        <ConfirmAction
          title="Force sign-out"
          confirmLabel="Sign out everywhere"
          reason
          message="Ends the user's app session and disables push notifications until next sign-in."
          onConfirm={(reason) => run('force-logout', { reason }, 'User signed out')}
          onClose={() => setAction(null)}
        />
      ) : null}
      {action === 'tokens' ? (
        <ConfirmAction
          title="Adjust tokens"
          confirmLabel="Apply"
          reason
          reasonRequired
          message={<>Current balance: <strong>{num(u.tokenBalance)}</strong>. Use a negative number to deduct.</>}
          extra={
            <label className="field">
              <span>Amount (e.g. 20 or -10)</span>
              <input type="number" step={1} value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
          }
          onConfirm={async (reason) => {
            const n = Number(amount);
            if (!Number.isInteger(n) || n === 0) throw new Error('Enter a non-zero whole number');
            await run('tokens', { amount: n, reason }, `Tokens ${n > 0 ? 'added' : 'deducted'}`);
          }}
          onClose={() => setAction(null)}
        />
      ) : null}
      {action === 'reset_quotas' ? (
        <ConfirmAction
          title="Reset daily quotas"
          confirmLabel="Reset"
          reason
          message="Clears the user's rolling 24h free limits immediately."
          extra={
            <label className="field">
              <span>Which quota</span>
              <select value={quotaTarget} onChange={(e) => setQuotaTarget(e.target.value as 'both' | 'likes' | 'chats')}>
                <option value="both">Both likes (10/24h) & chat people (3/24h)</option>
                <option value="likes">Only daily likes (10/24h)</option>
                <option value="chats">Only daily chat people (3/24h)</option>
              </select>
            </label>
          }
          onConfirm={(reason) => run('reset-quotas', { target: quotaTarget, reason: reason || 'Support reset' }, 'Daily quotas reset')}
          onClose={() => setAction(null)}
        />
      ) : null}
      {action === 'throttle' ? (
        <ConfirmAction
          title="Shadow-throttle user"
          danger
          confirmLabel="Throttle"
          reason
          reasonRequired
          message="Hides/demotes this account from Discover recommendations so paying users don't see spam or fakes."
          onConfirm={(reason) => run('spam-control', { action: 'throttle', reason }, 'User shadow-throttled')}
          onClose={() => setAction(null)}
        />
      ) : null}
      {action === 'unthrottle' ? (
        <ConfirmAction
          title="Remove shadow-throttle"
          confirmLabel="Unthrottle"
          reason
          reasonRequired
          message="Restores normal Discover visibility for this user."
          onConfirm={(reason) => run('spam-control', { action: 'unthrottle', reason }, 'Shadow-throttle removed')}
          onClose={() => setAction(null)}
        />
      ) : null}
      {action === 'clear_signals' ? (
        <ConfirmAction
          title="Clear spam signals"
          confirmLabel="Clear & reset score"
          reason
          reasonRequired
          message="Resets spam score to 0, clears throttle flags, and zeroes detection signal counters."
          onConfirm={(reason) => run('spam-control', { action: 'clear_signals', reason }, 'Spam signals cleared')}
          onClose={() => setAction(null)}
        />
      ) : null}
      {action === 'verify_approve' ? (
        <ConfirmAction
          title="Approve photo verification"
          confirmLabel="Approve"
          reason
          message="Grants the verified badge and the one-time 30 verification tokens (if never granted before)."
          onConfirm={async (reviewNote) => {
            await api(`/moderation/verifications/${u.id}`, { method: 'POST', body: { decision: 'approve', reviewNote } });
            toast('Verification approved');
            reload();
          }}
          onClose={() => setAction(null)}
        />
      ) : null}
      {action === 'verify_reject' ? (
        <ConfirmAction
          title="Reject photo verification"
          danger
          confirmLabel="Reject"
          reason
          reasonRequired
          message="Marks the selfie rejected so the user can resubmit."
          onConfirm={async (reviewNote) => {
            await api(`/moderation/verifications/${u.id}`, { method: 'POST', body: { decision: 'reject', reviewNote } });
            toast('Verification rejected');
            reload();
          }}
          onClose={() => setAction(null)}
        />
      ) : null}
      {action === 'reset' ? (
        <ConfirmAction
          title="Reset photo verification"
          confirmLabel="Reset"
          reason
          message="Clears the verified badge so the user can submit a new selfie. Verification tokens already granted are not granted again."
          onConfirm={(reason) => run('reset-verification', { reason }, 'Photo verification reset')}
          onClose={() => setAction(null)}
        />
      ) : null}
      {action === 'restore' ? (
        <ConfirmAction
          title="Cancel scheduled deletion"
          confirmLabel="Restore account"
          message="The account will not be deleted and becomes active again."
          onConfirm={() => run('restore', {}, 'Account restored')}
          onClose={() => setAction(null)}
        />
      ) : null}
      <span style={{ display: 'none' }}>{PLAN_LABELS[u.plan] || ''}</span>
    </>
  );
}
