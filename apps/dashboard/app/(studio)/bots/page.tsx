'use client';
import { useState } from 'react';
import { api, fmtUsd } from '@/lib/api';
import { usePoll } from '@/lib/hooks';
import { BotStatus, ErrorNote } from '@/components/ui';

interface Bot {
  id: string;
  number: number;
  name: string;
  queue: { queue: string; paused: boolean; waiting: number; active: number; delayed: number; failed: number; prioritized: number; deadLetters: number } | undefined;
  resource: string;
  defaultConcurrency: number;
  implemented: boolean;
  status: string;
  workers: { workerId: string; pid: number; concurrency: number; activeJobs: string[]; processed: number; failed: number; lastBeatAt: string }[];
  currentJobs: string[];
  cpuPercent: number;
  memoryRssMb: number;
  last24h: { completed: number; failed: number };
  apiUsageMonth: { usd: number; calls: number };
}

export default function BotsPage() {
  const { data, error, reload } = usePoll<Bot[]>('/api/bots', 3000);
  const [msg, setMsg] = useState<string>();

  async function control(id: string, cmd: string, value?: number) {
    if ((cmd === 'stop' || cmd === 'restart') && !confirm(`${cmd} ${id}? Running jobs finish first.`)) return;
    try {
      const r = await api(`/api/bots/${id}/control`, { method: 'POST', body: { cmd, value } });
      setMsg(`${id}: ${cmd} sent (${r.delivered} listener${r.delivered === 1 ? '' : 's'})`);
      setTimeout(() => void reload(), 800);
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  async function burst() {
    const r = await api('/api/diagnostics/burst', { method: 'POST', body: { jobs: 12, sleepMs: 3000 } }).catch((e) => ({ error: e.message }));
    setMsg(r.error ?? `Enqueued ${r.jobIds.length} diagnostics jobs`);
  }

  const bots = (data ?? []).slice().sort((a, b) => Number(b.implemented) - Number(a.implemented) || a.number - b.number);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Bot Control Center</h1>
          <p className="page-sub">Each bot is an independent process with its own queue, concurrency, retries and heartbeat.</p>
        </div>
        <button className="btn" onClick={burst}>Run diagnostics burst</button>
      </div>
      <ErrorNote error={error} />
      {msg && <div className="card" style={{ marginBottom: 14, padding: '10px 14px' }}>{msg}</div>}
      <div className="grid two">
        {bots.map((b) => (
          <BotCard key={b.id} bot={b} onControl={control} />
        ))}
      </div>
    </>
  );
}

function BotCard({ bot: b, onControl }: { bot: Bot; onControl: (id: string, cmd: string, v?: number) => void }) {
  const conc = b.workers[0]?.concurrency ?? b.defaultConcurrency;
  const [c, setC] = useState<number>(conc);
  const q = b.queue;
  return (
    <div className="card bot-card" style={{ opacity: b.implemented ? 1 : 0.6 }}>
      <div className="row between">
        <div>
          <div className="bot-num">BOT {String(b.number).padStart(2, '0')} · {b.queue?.queue} · {b.resource}</div>
          <div className="bot-name">{b.name}</div>
        </div>
        <BotStatus status={b.status} implemented={b.implemented} />
      </div>
      <div className="kv">
        <div><div className="k">Active</div><div className="v">{q?.active ?? 0}</div></div>
        <div><div className="k">Pending</div><div className="v">{(q?.waiting ?? 0) + (q?.prioritized ?? 0) + (q?.delayed ?? 0)}</div></div>
        <div><div className="k">Done 24h</div><div className="v">{b.last24h.completed}</div></div>
        <div><div className="k">Failed 24h</div><div className="v" style={{ color: b.last24h.failed ? 'var(--red)' : undefined }}>{b.last24h.failed}</div></div>
      </div>
      <div className="row wrap faint" style={{ fontSize: 12.5, gap: 14 }}>
        <span>{b.workers.length} process{b.workers.length === 1 ? '' : 'es'}</span>
        <span>CPU {b.cpuPercent.toFixed(1)}%</span>
        <span>RAM {b.memoryRssMb.toFixed(0)} MB</span>
        <span>API {fmtUsd(b.apiUsageMonth.usd)} / {b.apiUsageMonth.calls} calls</span>
        {q?.deadLetters ? <span style={{ color: 'var(--red)' }}>{q.deadLetters} dead-lettered</span> : null}
        {q?.paused ? <span style={{ color: 'var(--gold)' }}>queue paused</span> : null}
      </div>
      {b.currentJobs.length > 0 && (
        <div className="faint mono" style={{ fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          ▸ {b.currentJobs.join(', ')}
        </div>
      )}
      {b.implemented && (
        <div className="row wrap between">
          <div className="btn-row">
            {b.status === 'paused' ? (
              <button className="btn sm" onClick={() => onControl(b.id, 'resume')}>Resume</button>
            ) : (
              <button className="btn sm" disabled={b.status === 'stopped'} onClick={() => onControl(b.id, 'pause')}>Pause</button>
            )}
            <button className="btn sm" disabled={b.status === 'stopped'} onClick={() => onControl(b.id, 'restart')}>Restart</button>
            <button className="btn sm danger" disabled={b.status === 'stopped'} onClick={() => onControl(b.id, 'stop')}>Stop</button>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <span className="faint" style={{ fontSize: 12 }}>Concurrency</span>
            <input className="input" style={{ width: 64, padding: '5px 8px' }} type="number" min={1} max={64} value={c} onChange={(e) => setC(Number(e.target.value))} />
            <button className="btn sm" disabled={c === conc || c < 1} onClick={() => onControl(b.id, 'concurrency', c)}>Set</button>
          </div>
        </div>
      )}
      {b.implemented && b.status === 'stopped' && (
        <div className="faint" style={{ fontSize: 12 }}>
          Start with <code>npm run bots:all</code> or <code>npm run bot -- {b.id}</code> on the server.
        </div>
      )}
    </div>
  );
}
