'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { api, fmtUsd, timeAgo } from '@/lib/api';
import { usePoll } from '@/lib/hooks';
import { ErrorNote, StageStrip, StateBadge } from '@/components/ui';
import { MediaPanel } from '@/components/MediaPanel';

interface Detail {
  production: { id: string; code: string; title: string; state: string; previous_state: string | null; format: string; current_stage: string | null; last_error: string | null; cost_usd: number; created_at: string; is_fiction: boolean };
  transitions: { id: number; from_state: string | null; to_state: string; actor: string; reason: string | null; at: string }[];
  checkpoints: { stage: string; status: string; attempts: number; error: string | null; completed_at: string | null; started_at: string }[];
  logs: { id: number; level: string; bot_id: string | null; message: string; at: string }[];
  runs: { id: number; stage: string; status: string; attempt: number; duration_ms: number | null; worker_id: string; started_at: string; error: string | null }[];
  deadLetters: { id: number; queue: string; error: string; resolved_at: string | null }[];
}

export default function ProductionDetail() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = usePoll<Detail>(`/api/productions/${id}`, 4000);
  const [msg, setMsg] = useState<string>();

  async function act(action: string) {
    const labels: Record<string, string> = { cancel: 'Cancel this production permanently?', pause: 'Pause this production?', resume: 'Resume this production?' };
    if (!confirm(labels[action] ?? `${action}?`)) return;
    try {
      await api(`/api/productions/${id}/${action}`, { method: 'POST' });
      setMsg(`${action} ok`);
      void reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  if (!data) return <ErrorNote error={error} />;
  const p = data.production;
  const terminal = ['CANCELLED', 'REJECTED'].includes(p.state);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="faint mono" style={{ fontSize: 12 }}><Link href="/pipeline">Pipeline</Link> / {p.code}</div>
          <h1 className="page-title">{p.title}</h1>
          <div className="row wrap" style={{ marginTop: 8 }}>
            <StateBadge state={p.state} />
            <span className="badge dim">{p.format}</span>
            {p.is_fiction && <span className="badge warn">fiction · labeled</span>}
            <span className="faint" style={{ fontSize: 13 }}>cost {fmtUsd(p.cost_usd)}</span>
          </div>
        </div>
        <div className="btn-row">
          {(p.state === 'PAUSED' || p.state === 'FAILED') && <button className="btn primary" onClick={() => act('resume')}>Resume</button>}
          {!terminal && p.state !== 'PAUSED' && p.state !== 'PUBLISHED' && <button className="btn" onClick={() => act('pause')}>Pause</button>}
          {!terminal && p.state !== 'PUBLISHED' && <button className="btn danger" onClick={() => act('cancel')}>Cancel</button>}
        </div>
      </div>
      <ErrorNote error={msg?.endsWith('ok') ? undefined : msg} />
      {p.last_error && <div className="err-box" style={{ marginBottom: 14 }}>Last error: {p.last_error}</div>}
      <div className="card"><StageStrip state={p.state} previous={p.previous_state} /></div>
      <MediaPanel productionId={p.id} />

      <div className="grid two mt">
        <div className="card">
          <h3 className="card-title">Stage checkpoints</h3>
          {data.checkpoints.length ? data.checkpoints.map((c) => (
            <div key={c.stage} className="row between" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
              <span className="mono">{c.stage}</span>
              <span className="row" style={{ gap: 8 }}>
                <span className="faint" style={{ fontSize: 12 }}>×{c.attempts}</span>
                <span className={`badge ${c.status === 'completed' ? 'ok' : c.status === 'failed' ? 'err' : c.status === 'running' ? 'info' : 'dim'}`}>{c.status}</span>
              </span>
            </div>
          )) : <div className="empty">No stages run yet.</div>}
        </div>
        <div className="card">
          <h3 className="card-title">State history (audit)</h3>
          <div className="stack" style={{ gap: 6 }}>
            {data.transitions.slice().reverse().map((t) => (
              <div key={t.id} style={{ fontSize: 13 }}>
                <span className="faint">{timeAgo(t.at)}</span> · {t.from_state ?? '∅'} → <b>{t.to_state}</b>
                <div className="faint" style={{ fontSize: 12 }}>{t.actor}{t.reason ? ` — ${t.reason}` : ''}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card mt">
        <h3 className="card-title">Job runs</h3>
        {data.runs.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Stage</th><th>Status</th><th>Attempt</th><th>Duration</th><th>Worker</th><th>When</th></tr></thead>
              <tbody>
                {data.runs.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.stage}</td>
                    <td><span className={`badge ${r.status === 'completed' ? 'ok' : r.status === 'failed' ? 'err' : 'dim'}`}>{r.status}</span>{r.error && <div className="faint" style={{ fontSize: 11.5 }}>{r.error.slice(0, 100)}</div>}</td>
                    <td>{r.attempt}</td>
                    <td>{r.duration_ms != null ? `${(r.duration_ms / 1000).toFixed(1)}s` : '—'}</td>
                    <td className="mono faint" style={{ fontSize: 11.5 }}>{r.worker_id}</td>
                    <td className="faint">{timeAgo(r.started_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="empty">No job runs.</div>}
      </div>

      <div className="card mt">
        <h3 className="card-title">Production log</h3>
        {data.logs.length ? (
          <div className="event-feed" style={{ maxHeight: 340 }}>
            {data.logs.map((l) => (
              <div key={l.id} style={{ color: l.level === 'error' ? 'var(--red)' : l.level === 'warn' ? 'var(--gold)' : undefined, whiteSpace: 'normal' }}>
                {new Date(l.at).toLocaleString()} [{l.bot_id ?? 'system'}] {l.message}
              </div>
            ))}
          </div>
        ) : <div className="empty">No log entries.</div>}
      </div>
    </>
  );
}
