import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { qs } from '../api';
import { useApi, useDebounced } from '../hooks';
import { Avatar, Badge, Card, Empty, ErrorBox, Loading, PageHeader, Pager, PlanBadge, Stat, Tabs, UserChip } from '../components/ui';
import { AppVersionCell } from '../components/AppVersion';
import { ago, dateOnly, inr, num } from '../format';

function UserStats({ onFilter }: { onFilter: (patch: Record<string, string>) => void }) {
  const { data } = useApi<any>('/users/summary');
  if (!data) return null;
  return (
    <div className="stats">
      <Stat label="Total users" value={data.total} hint={`${num(data.newToday)} joined today`} />
      <button className="stat stat-link" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => onFilter({ online: '1' })}>
        <div className="stat-label">Online now</div>
        <div className="stat-value" style={{ color: 'var(--good)' }}>{num(data.onlineNow)}</div>
        <div className="stat-hint">Click to filter</div>
      </button>
      <Stat label="Active today" value={data.active24h} hint={`${num(data.active7d)} this week`} />
      <Stat label="With live GPS" value={data.withLocation || 0} hint={`${num(data.profileCompleted)} finished profile`} />
      <button className="stat stat-link" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => onFilter({ throttled: '1' })}>
        <div className="stat-label">Shadow-throttled</div>
        <div className="stat-value" style={{ color: data.shadowThrottled ? 'var(--warn)' : undefined }}>{num(data.shadowThrottled || 0)}</div>
        <div className="stat-hint">Click to inspect</div>
      </button>
      <button className="stat stat-link" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => onFilter({ status: 'banned' })}>
        <div className="stat-label">Blocked users</div>
        <div className="stat-value" style={{ color: data.banned ? 'var(--bad)' : undefined }}>{num(data.banned)}</div>
        <div className="stat-hint">Click to list them</div>
      </button>
    </div>
  );
}

function LiveLocationRadar() {
  const [windowKey, setWindowKey] = useState<'online' | '24h' | '7d' | 'all'>('24h');
  const [selectedId, setSelectedId] = useState<string>('');
  const { data, error, loading, reload } = useApi<any>(`/users/live-map${qs({ window: windowKey })}`);
  const users = data?.users || [];
  const selected = users.find((u: any) => u.id === selectedId) || users[0] || null;

  return (
    <Card
      title="Live location radar"
      actions={
        <div className="row gap-sm wrap">
          <div className="chips">
            {[
              { k: 'online', label: 'Online' },
              { k: '24h', label: '24h' },
              { k: '7d', label: '7 days' },
              { k: 'all', label: 'All GPS' },
            ].map((w) => (
              <button
                key={w.k}
                className={`chip ${windowKey === w.k ? 'active' : ''}`}
                onClick={() => setWindowKey(w.k as 'online' | '24h' | '7d' | 'all')}
              >
                {w.label}
              </button>
            ))}
          </div>
          <button className="btn btn-sm" onClick={reload} disabled={loading}>Refresh</button>
        </div>
      }
    >
      {loading && !data ? <Loading text="Loading live user locations…" /> : null}
      {error ? <ErrorBox error={error} onRetry={reload} /> : null}
      {data && !users.length ? <Empty text="No users with a real GPS location in this time window." /> : null}
      {users.length ? (
        <div className="live-radar-grid">
          <div className="radar-list">
            {users.map((u: any) => (
              <button
                key={u.id}
                className={`radar-item ${selected?.id === u.id ? 'active' : ''}`}
                onClick={() => setSelectedId(u.id)}
              >
                <Avatar src={u.photo} name={u.name} size={34} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row gap-sm">
                    <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {u.name || '(no name)'}
                    </strong>
                    <span className={u.isOnline ? 'online-dot' : 'offline-dot'} />
                  </div>
                  <div className="muted small mono">
                    {u.location.lat.toFixed(4)}, {u.location.lng.toFixed(4)} · {ago(u.lastSeen)}
                  </div>
                </div>
              </button>
            ))}
          </div>
          {selected ? (
            <div className="stack">
              <iframe
                title={`Live map for ${selected.name || selected.id}`}
                src={selected.location.osmEmbedUrl}
                className="map-frame"
                style={{ height: 390 }}
                loading="lazy"
                referrerPolicy="no-referrer"
              />
              <div className="row gap wrap" style={{ justifyContent: 'space-between' }}>
                <div className="row gap-sm wrap">
                  <UserChip user={selected} />
                  <PlanBadge plan={selected.plan} />
                  <span className="mono small muted">{selected.location.lat}, {selected.location.lng}</span>
                </div>
                <div className="row gap-sm wrap">
                  <a className="btn btn-sm" href={selected.location.googleMapsUrl} target="_blank" rel="noreferrer noopener">
                    Google Maps
                  </a>
                  <Link className="btn btn-sm btn-primary" to={`/users/${selected.id}`}>Open full profile</Link>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

export default function Users() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<'list' | 'map'>(params.get('view') === 'map' ? 'map' : 'list');
  const [q, setQ] = useState(params.get('q') || '');
  const debounced = useDebounced(q);
  const status = params.get('status') || '';
  const provider = params.get('provider') || '';
  const verification = params.get('verification') || '';
  const plan = params.get('plan') || '';
  const throttled = params.get('throttled') || '';
  const online = params.get('online') || '';
  const hasLocation = params.get('hasLocation') || '';
  const sort = params.get('sort') || 'newest';
  const page = Number(params.get('page') || 1);

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };

  const applyPatch = (patch: Record<string, string>) => {
    setTab('list');
    const next = new URLSearchParams();
    Object.entries(patch).forEach(([k, v]) => v && next.set(k, v));
    setParams(next, { replace: true });
  };

  const { data, error, loading, reload } = useApi<any>(
    `/users${qs({ q: debounced, status, provider, verification, plan, throttled, online, hasLocation, sort, page })}`,
  );

  return (
    <>
      <PageHeader title="Users" subtitle="Peel-level profiles, ₹ spending, live GPS locations, anti-spam risk, and independent admin controls." />
      <UserStats onFilter={applyPatch} />
      <Tabs
        value={tab}
        onChange={(v) => {
          setTab(v);
          set('view', v === 'map' ? 'map' : '');
        }}
        tabs={[
          { key: 'list', label: 'All users' },
          { key: 'map', label: 'Live location radar' },
        ]}
      />

      {tab === 'map' ? (
        <LiveLocationRadar />
      ) : (
        <Card>
          <div className="toolbar">
            <input type="search" placeholder="Search name, email, ABCD1234, or ID…" value={q} onChange={(e) => { setQ(e.target.value); set('page', ''); }} aria-label="Search users" />
            <select value={status} onChange={(e) => set('status', e.target.value)} aria-label="Status">
              <option value="">Any status</option>
              <option value="active">Active</option>
              <option value="banned">Blocked</option>
              <option value="deleting">Deletion scheduled</option>
              <option value="deactivated">Deactivated</option>
            </select>
            <select value={provider} onChange={(e) => set('provider', e.target.value)} aria-label="Login method">
              <option value="">Any login</option>
              <option value="google">Google</option>
              <option value="email">Email</option>
            </select>
            <select value={verification} onChange={(e) => set('verification', e.target.value)} aria-label="Photo verification">
              <option value="">Any verification</option>
              <option value="approved">Photo verified</option>
              <option value="pending">Pending</option>
              <option value="rejected">Rejected</option>
              <option value="none">Not submitted</option>
            </select>
            <select value={plan} onChange={(e) => set('plan', e.target.value)} aria-label="Plan">
              <option value="">Any plan</option>
              <option value="paid">Any paid plan</option>
              <option value="explore">Explore Plus</option>
              <option value="gold">Gold</option>
              <option value="platinum">Platinum</option>
              <option value="black">Black</option>
            </select>
            <select value={sort} onChange={(e) => set('sort', e.target.value)} aria-label="Sort">
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="lastSeen">Recently active</option>
              <option value="tokens">Most tokens</option>
              <option value="spam">Highest spam risk</option>
            </select>
          </div>
          <div className="chips" style={{ marginBottom: 12 }}>
            <button className={`chip ${online === '1' ? 'active' : ''}`} onClick={() => set('online', online === '1' ? '' : '1')}>Online now</button>
            <button className={`chip ${hasLocation === '1' ? 'active' : ''}`} onClick={() => set('hasLocation', hasLocation === '1' ? '' : '1')}>Has live GPS</button>
            <button className={`chip ${throttled === '1' ? 'active' : ''}`} onClick={() => set('throttled', throttled === '1' ? '' : '1')}>Shadow-throttled</button>
            {(status || provider || verification || plan || throttled || online || hasLocation || q) ? (
              <button className="chip" onClick={() => { setQ(''); setParams(new URLSearchParams(), { replace: true }); }}>Clear filters</button>
            ) : null}
          </div>

          {error ? <ErrorBox error={error} onRetry={reload} /> : null}
          {loading && !data ? <Loading /> : null}
          {data && !data.users.length ? <Empty text="No users match these filters." /> : null}
          {data?.users.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Status / Risk</th>
                    <th>Plan</th>
                    <th className="num">Spent (₹)</th>
                    <th className="num">Tokens</th>
                    <th>App</th>
                    <th>Last seen</th>
                    <th>Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {data.users.map((u: any) => (
                    <tr key={u.id} className="clickable" onClick={() => navigate(`/users/${u.id}`)}>
                      <td><UserChip user={{ ...u, status: undefined }} /></td>
                      <td>
                        <div className="row gap-sm wrap">
                          <Badge value={u.status === 'banned' ? 'blocked' : u.status} tone={u.status === 'banned' ? 'bad' : undefined} />
                          {u.shadowThrottled ? <Badge value="throttled" tone="warn" /> : null}
                          {u.hasLocation ? <Badge value="GPS" tone="info" /> : null}
                          {u.photoVerification === 'approved' ? <Badge value="verified" tone="good" /> : null}
                        </div>
                      </td>
                      <td><PlanBadge plan={u.plan} /></td>
                      <td className="num">
                        {u.spend?.totalInr > 0 ? <strong>{inr(u.spend.totalInr)}</strong> : <span className="muted">₹0</span>}
                      </td>
                      <td className="num">{num(u.tokenBalance)}</td>
                      <td><AppVersionCell app={u.app} /></td>
                      <td className="small">{u.isOnline ? <Badge value="online" tone="good" /> : ago(u.lastSeen)}</td>
                      <td className="small">{dateOnly(u.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {data ? <Pager page={data.page} limit={data.limit} total={data.total} onPage={(p) => set('page', String(p))} /> : null}
        </Card>
      )}
    </>
  );
}
