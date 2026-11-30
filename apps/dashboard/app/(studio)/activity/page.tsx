'use client';
import { useState } from 'react';
import { timeAgo } from '@/lib/api';
import { usePoll } from '@/lib/hooks';
import { ErrorNote } from '@/components/ui';

export default function ActivityPage() {
  const [tab, setTab] = useState<'runs' | 'audit' | 'logs'>('runs');
  const { data: runs, error: e1 } = usePoll<any[]>(tab === 'runs' ? '/api/job-runs?limit=150' : null, 4000);
  const { data: audit, error: e2 } = usePoll<any[]>(tab === 'audit' ? '/api/audit?limit=150' : null, 8000);
  const { data: logs, error: e3 } = usePoll<any[]>(tab === 'logs' ? '/api/logs?limit=150' : null, 5000);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Activity</h1>
          <p className="page-sub">Job runs across all bots, production logs and the security audit log.</p>
        </div>
        <div className="btn-row">
          {(['runs', 'logs', 'audit'] as const).map((t) => (
            <button key={t} className={`btn sm ${tab === t ? 'primary' : ''}`} onClick={() => setTab(t)}>
              {t === 'runs' ? 'Job runs' : t === 'logs' ? 'Production logs' : 'Audit log'}
            </button>
          ))}
        </div>
      </div>
      <ErrorNote error={e1 ?? e2 ?? e3} />
      <div className="card">
        <div className="table-wrap">
          {tab === 'runs' && (
            <table className="table">
              <thead><tr><th>Bot</th><th>Stage</th><th>Status</th><th>Attempt</th><th>Duration</th><th>Job</th><th>When</th></tr></thead>
              <tbody>
                {(runs ?? []).map((r) => (
                  <tr key={r.id}>
                    <td>{r.bot_id}</td>
                    <td className="mono">{r.stage}</td>
                    <td><span className={`badge ${r.status === 'completed' ? 'ok' : r.status === 'failed' ? 'err' : r.status === 'running' ? 'info' : 'dim'}`}>{r.status}</span></td>
                    <td>{r.attempt}</td>
                    <td>{r.duration_ms != null ? `${(r.duration_ms / 1000).toFixed(1)}s` : '—'}</td>
                    <td className="mono faint" style={{ fontSize: 11.5, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.job_id}</td>
                    <td className="faint">{timeAgo(r.started_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {tab === 'audit' && (
            <table className="table">
              <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>IP</th></tr></thead>
              <tbody>
                {(audit ?? []).map((a) => (
                  <tr key={a.id}>
                    <td className="faint">{timeAgo(a.at)}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{a.actor}</td>
                    <td>{a.action}</td>
                    <td className="faint">{a.entity_type ? `${a.entity_type}:${a.entity_id}` : '—'}</td>
                    <td className="faint">{a.ip ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {tab === 'logs' && (
            <table className="table">
              <thead><tr><th>When</th><th>Production</th><th>Bot</th><th>Level</th><th>Message</th></tr></thead>
              <tbody>
                {(logs ?? []).map((l) => (
                  <tr key={l.id}>
                    <td className="faint">{timeAgo(l.at)}</td>
                    <td className="mono">{l.code ?? '—'}</td>
                    <td>{l.bot_id ?? '—'}</td>
                    <td><span className={`badge ${l.level === 'error' ? 'err' : l.level === 'warn' ? 'warn' : 'dim'}`}>{l.level}</span></td>
                    <td>{l.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}
