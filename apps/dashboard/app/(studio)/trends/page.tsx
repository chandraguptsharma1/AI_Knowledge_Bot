'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, timeAgo } from '@/lib/api';
import { usePoll } from '@/lib/hooks';
import { ErrorNote } from '@/components/ui';

interface Topic {
  id: string;
  title: string;
  category: string | null;
  geo: string[];
  status: string;
  scores: {
    trending?: number;
    audience?: number;
    storytelling?: number;
    sources?: number;
    animation?: number;
    originality?: number;
    explanation?: string[];
    threshold?: number;
  };
  total_score: number | null;
  score_method: string | null;
  duplicate_reason: string | null;
  notes: string | null;
  mention_count: number;
  source_urls: string[];
  signal: { sourceType?: string; trafficLabel?: string; year?: number; summary?: string; sources?: string[] };
  last_seen_at: string;
  created_at: string;
}

interface TopicList {
  items: Topic[];
  total: number;
  counts: Record<string, number>;
}

interface TrendsInfo {
  runs: { id: string; source_id: string; status: string; http_status: number | null; items_seen: number; topics_new: number; duplicates: number; error: string | null; created_at: string; duration_ms: number }[];
  schedules: { id: string; everyMs?: number; nextRunAt?: number }[];
}

const STATUSES = ['qualified', 'scored', 'new', 'in_production', 'rejected', 'duplicate', 'all'] as const;
const COMPONENTS = ['trending', 'audience', 'storytelling', 'sources', 'animation', 'originality'] as const;

const label = (s: string) => s.replace(/_/g, ' ');

function sourceLabel(t: Topic): string {
  const type = t.signal?.sourceType ?? '';
  if (type === 'google_trends') return `Google Trends${t.signal.trafficLabel ? ` · ${t.signal.trafficLabel}` : ''}`;
  if (type === 'wikimedia_onthisday') return `On this day${t.signal.year ? ` · ${t.signal.year}` : ''}`;
  if (type.startsWith('rss:')) return type.slice(4);
  return type || 'unknown';
}

function host(u: string) {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
}

export default function TrendsPage() {
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('qualified');
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [open, setOpen] = useState<string>();
  const qs = new URLSearchParams({ status, limit: '60', ...(q ? { q } : {}), sort: status === 'duplicate' || status === 'all' ? 'recent' : 'score' });
  const { data, error, reload } = usePoll<TopicList>(`/api/topics?${qs}`, 8000);
  const { data: info, reload: reloadInfo } = usePoll<TrendsInfo>('/api/trends?limit=1', 10000);

  async function act(id: string, action: 'approve' | 'reject' | 'rescore') {
    if (action === 'reject' && !confirm('Reject this topic?')) return;
    setBusy(id + action);
    try {
      const r = await api<{ productionCode?: string; researchJob?: string | null }>(`/api/topics/${id}/${action}`, { method: 'POST', body: {} });
      if (action === 'approve') {
        setMsg(`Created production ${r.productionCode}. ${r.researchJob ? 'Research queued.' : 'It waits at SCORED until the Research bot is implemented.'}`);
      } else setMsg(undefined);
      await reload();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  async function scanNow() {
    setBusy('scan');
    try {
      await api('/api/trends/scan', { method: 'POST', body: {} });
      setMsg('Trend scan queued. New topics appear here within about a minute.');
      setTimeout(() => void reloadInfo(), 4000);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  // Latest run per source.
  const latest = new Map<string, TrendsInfo['runs'][number]>();
  for (const r of info?.runs ?? []) if (!latest.has(r.source_id)) latest.set(r.source_id, r);
  const schedule = info?.schedules.find((s) => s.id === 'trend-scan');

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Trend Explorer</h1>
          <p className="page-sub">
            Niche-filtered trends for <b>Students</b>, <b>Gen Z Traders</b>, <b>Businessmen</b>, <b>Money-Making</b>, and <b>IT &amp; AI</b> (<span className="mono">heuristic-v1</span>). Off-niche topics are auto-rejected.
          </p>
        </div>
        <div className="row wrap">
          <span className="faint" style={{ fontSize: 12.5 }}>
            {schedule ? `Auto-scan every ${Math.round((schedule.everyMs ?? 0) / 60000)} min · next ${schedule.nextRunAt ? new Date(schedule.nextRunAt).toLocaleTimeString() : '—'}` : 'Auto-scan off'}
          </span>
          <button className="btn primary" onClick={scanNow} disabled={busy === 'scan'}>Scan now</button>
        </div>
      </div>
      <ErrorNote error={error ?? msg} />

      <div className="row wrap between" style={{ marginBottom: 14, gap: 10 }}>
        <div className="chips">
          {STATUSES.map((s) => (
            <button key={s} className={`chip ${status === s ? 'active' : ''}`} onClick={() => setStatus(s)}>
              {label(s)}
              <span className="n">{s === 'all' ? Object.values(data?.counts ?? {}).reduce((a, b) => a + b, 0) : data?.counts?.[s] ?? 0}</span>
            </button>
          ))}
        </div>
        <input className="input" style={{ maxWidth: 260 }} placeholder="Search titles" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className="stack">
        {(data?.items ?? []).map((t) => {
          const score = t.total_score == null ? null : Number(t.total_score);
          const cls = score == null ? 'lo' : score >= (t.scores.threshold ?? 62) ? 'hi' : score >= 45 ? 'mid' : 'lo';
          const expanded = open === t.id;
          return (
            <div key={t.id} className="card topic">
              <div className="topic-head">
                <div className={`score ${cls}`}>
                  {score == null ? '—' : Math.round(score)}
                  <small>SCORE</small>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="topic-title">{t.title}</div>
                  <div className="topic-meta">
                    <span className={`badge ${t.status === 'qualified' ? 'ok' : t.status === 'rejected' ? 'err' : t.status === 'in_production' ? 'info' : 'dim'}`}>{label(t.status)}</span>
                    {t.category && <span className="badge info">{label(t.category)}</span>}
                    <span className="badge dim">{sourceLabel(t)}</span>
                    {t.geo.map((g) => (
                      <span key={g} className="badge dim">{g}</span>
                    ))}
                    {t.mention_count > 1 && <span className="badge warn">seen {t.mention_count}×</span>}
                    <span className="faint">{timeAgo(t.created_at)}</span>
                  </div>
                  {t.duplicate_reason && <div className="faint" style={{ fontSize: 12.5, marginTop: 6 }}>Duplicate: {t.duplicate_reason}</div>}
                  {t.notes && <div className="faint" style={{ fontSize: 12.5, marginTop: 6 }}>{t.notes}</div>}
                </div>
              </div>

              {expanded && (
                <>
                  {t.signal?.summary && <div className="muted" style={{ fontSize: 13 }}>{t.signal.summary}</div>}
                  {score != null && (
                    <div className="comp">
                      {COMPONENTS.map((c) => (
                        <div key={c} className="comp-row">
                          <span>{c}</span>
                          <div className="bar">
                            <span style={{ width: `${Math.round((t.scores[c] ?? 0) * 100)}%` }} />
                          </div>
                          <span className="mono">{Math.round((t.scores[c] ?? 0) * 100)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {t.scores.explanation && <div className="faint" style={{ fontSize: 12 }}>{t.scores.explanation.join(' · ')}</div>}
                  {t.source_urls.length > 0 && (
                    <div className="links">
                      {t.source_urls.slice(0, 8).map((u) => (
                        <a key={u} href={u} target="_blank" rel="noopener noreferrer nofollow">{host(u)} ↗</a>
                      ))}
                    </div>
                  )}
                </>
              )}

              <div className="row wrap between">
                <button className="btn sm" onClick={() => setOpen(expanded ? undefined : t.id)}>{expanded ? 'Less' : 'Details'}</button>
                <div className="btn-row topic-actions">
                  {['new', 'scored', 'qualified'].includes(t.status) && (
                    <button className="btn sm primary" disabled={!!busy} onClick={() => act(t.id, 'approve')}>Approve → production</button>
                  )}
                  {['new', 'scored', 'qualified', 'rejected'].includes(t.status) && (
                    <button className="btn sm" disabled={!!busy} onClick={() => act(t.id, 'rescore')}>Rescore</button>
                  )}
                  {['new', 'scored', 'qualified', 'duplicate'].includes(t.status) && (
                    <button className="btn sm danger" disabled={!!busy} onClick={() => act(t.id, 'reject')}>Reject</button>
                  )}
                  {t.status === 'in_production' && <Link className="btn sm" href="/pipeline">Open pipeline</Link>}
                </div>
              </div>
            </div>
          );
        })}
        {data && data.items.length === 0 && (
          <div className="card empty">No {status === 'all' ? '' : label(status)} topics{q ? ` matching "${q}"` : ''}. Run a scan or wait for the next scheduled one.</div>
        )}
      </div>

      <div className="card mt">
        <h3 className="card-title">Source health (latest run)</h3>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Source</th><th>Status</th><th>Items</th><th>New</th><th>Dup/merged</th><th>Time</th><th>When</th></tr>
            </thead>
            <tbody>
              {[...latest.values()].map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.source_id}</td>
                  <td>
                    <span className={`badge ${r.status === 'ok' ? 'ok' : 'err'}`}>{r.status}{r.http_status ? ` ${r.http_status}` : ''}</span>
                    {r.error && <div className="faint" style={{ fontSize: 12, color: 'var(--red)' }}>{r.error.slice(0, 100)}</div>}
                  </td>
                  <td>{r.items_seen}</td>
                  <td>{r.topics_new}</td>
                  <td>{r.duplicates}</td>
                  <td className="faint">{r.duration_ms} ms</td>
                  <td className="faint">{timeAgo(r.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {latest.size === 0 && <div className="empty">No scans yet.</div>}
        </div>
      </div>
    </>
  );
}
