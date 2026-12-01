'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { api, timeAgo } from '@/lib/api';
import { usePoll } from '@/lib/hooks';
import { ErrorNote, StageStrip, StateBadge } from '@/components/ui';

interface Production {
  id: string;
  code: string;
  title: string;
  format: string;
  state: string;
  previous_state: string | null;
  current_stage: string | null;
  last_error: string | null;
  priority: number;
  cost_usd: number;
  updated_at: string;
}

export default function PipelinePage() {
  return (
    <Suspense>
      <Pipeline />
    </Suspense>
  );
}

function Pipeline() {
  const params = useSearchParams();
  const router = useRouter();
  const state = params.get('state') ?? '';
  const { data, error, reload } = usePoll<Production[]>(`/api/productions${state ? `?state=${state}` : ''}`, 4000);
  const { data: dls } = usePoll<{ id: number; queue: string; job_id: string; error: string; failed_at: string }[]>('/api/dead-letters', 8000);
  const [title, setTitle] = useState('');
  const [format, setFormat] = useState<'long_form' | 'short'>('long_form');
  const [msg, setMsg] = useState<string>();

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/api/productions', {
        method: 'POST',
        body: { title, format, targetDurationS: format === 'long_form' ? 178 : 45 },
      });
      setTitle('');
      void reload();
    } catch (err) {
      setMsg((err as Error).message);
    }
  }

  async function retryDl(id: number) {
    try {
      await api(`/api/dead-letters/${id}/retry`, { method: 'POST' });
      setMsg(`Dead letter ${id} re-queued`);
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Production Pipeline</h1>
          <p className="page-sub">Every video, its current stage and its full history.</p>
        </div>
        <form className="row wrap" onSubmit={create}>
          <select className="input" style={{ width: 170 }} value={format} onChange={(e) => setFormat(e.target.value as 'long_form' | 'short')}>
            <option value="long_form">2:58 Long + Shorts</option>
            <option value="short">Short (45s)</option>
          </select>
          <input className="input" style={{ width: 260 }} placeholder="New production title (manual)" value={title} onChange={(e) => setTitle(e.target.value)} minLength={3} required />
          <button className="btn primary" type="submit">Create</button>
        </form>
      </div>
      <ErrorNote error={error ?? msg} />
      {state && (
        <div className="row" style={{ marginBottom: 12 }}>
          <span className="faint">Filtered:</span> <StateBadge state={state} />
          <button className="btn sm" onClick={() => router.push('/pipeline')}>Clear</button>
        </div>
      )}
      <div className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Title</th>
                <th>State</th>
                <th style={{ minWidth: 160 }}>Progress</th>
                <th>Stage</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((p) => (
                <tr key={p.id} className="clickable" onClick={() => router.push(`/pipeline/${p.id}`)}>
                  <td className="mono">{p.code}</td>
                  <td>
                    <Link href={`/pipeline/${p.id}`}>{p.title}</Link>
                    {p.last_error && <div className="faint" style={{ fontSize: 12, color: 'var(--red)' }}>{p.last_error.slice(0, 90)}</div>}
                  </td>
                  <td><StateBadge state={p.state} /></td>
                  <td><StageStrip state={p.state} previous={p.previous_state} /></td>
                  <td className="faint">{p.current_stage ?? '—'}</td>
                  <td className="faint">{timeAgo(p.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && data.length === 0 && <div className="empty">No productions{state ? ` in ${state}` : ''}. Approve a topic in Trend Explorer to start one.</div>}
        </div>
      </div>

      <div className="card mt">
        <h3 className="card-title">Dead-letter queue</h3>
        {dls && dls.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>ID</th><th>Queue</th><th>Job</th><th>Error</th><th>Failed</th><th /></tr></thead>
              <tbody>
                {dls.map((d) => (
                  <tr key={d.id}>
                    <td className="mono">{d.id}</td>
                    <td>{d.queue}</td>
                    <td className="mono faint" style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.job_id}</td>
                    <td style={{ color: 'var(--red)' }}>{d.error?.slice(0, 120)}</td>
                    <td className="faint">{timeAgo(d.failed_at)}</td>
                    <td><button className="btn sm" onClick={() => retryDl(d.id)}>Retry</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">No unresolved dead letters.</div>
        )}
      </div>
    </>
  );
}
