'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, fmtBytes, fmtUsd } from '@/lib/api';
import { usePoll } from '@/lib/hooks';
import { ErrorNote, Stat } from '@/components/ui';

interface Summary {
  productions: { total: number; byState: Record<string, number>; readyScripts: number; rendering: number; awaitingApproval: number; scheduled: number; published: number; failed: number };
  pendingTopics: number;
  workers: { live: number; bots: number };
  queues: { active: number; waiting: number; deadLetters: number };
  spending: { todayUsd: number; monthUsd: number; dailyBudgetUsd: number; monthlyBudgetUsd: number };
  storage: { localOutputBytes: number; cloudBytes: number };
  flags: { globalPause: boolean; emergencyStop: boolean };
}
interface Health { ok: boolean; checks: Record<string, { ok: boolean; ms?: number; error?: string }> }

export default function DashboardPage() {
  const { data: s, error, reload } = usePoll<Summary>('/api/dashboard/summary', 4000);
  const { data: health } = usePoll<Health>('/api/health', 10000);
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<string[]>([]);

  useEffect(() => {
    const es = new EventSource('/api/events');
    es.onmessage = (m) => {
      try {
        const e = JSON.parse(m.data);
        const line = `${new Date(e.at).toLocaleTimeString()}  ${e.botId}  ${e.type}  ${e.jobId ?? ''}${e.error ? `  ${e.error}` : ''}`;
        setEvents((prev) => [line, ...prev].slice(0, 80));
      } catch { /* ignore */ }
    };
    return () => es.close();
  }, []);

  async function togglePause() {
    if (!s) return;
    const next = !s.flags.globalPause;
    if (!confirm(next ? 'Pause ALL production queues? Running jobs will finish.' : 'Resume all production queues?')) return;
    setBusy(true);
    await api('/api/system/pause', { method: 'POST', body: { paused: next } }).catch((e) => alert(e.message));
    setBusy(false);
    void reload();
  }

  async function toggleEmergency() {
    if (!s) return;
    const next = !s.flags.emergencyStop;
    if (!confirm(next ? 'EMERGENCY STOP: block all publishing immediately?' : 'Lift the publishing emergency stop?')) return;
    setBusy(true);
    await api('/api/system/emergency-stop', { method: 'POST', body: { stopped: next } }).catch((e) => alert(e.message));
    setBusy(false);
    void reload();
  }

  const p = s?.productions;
  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Studio Dashboard</h1>
          <p className="page-sub">Live overview of every production, bot and budget.</p>
        </div>
        <div className="btn-row">
          <button className={`btn ${s?.flags.globalPause ? 'primary' : ''}`} disabled={busy || !s} onClick={togglePause}>
            {s?.flags.globalPause ? '▶ Resume production' : '❚❚ Pause production'}
          </button>
          <button className="btn danger" disabled={busy || !s} onClick={toggleEmergency}>
            {s?.flags.emergencyStop ? 'Lift publishing stop' : '⛔ Emergency stop publishing'}
          </button>
        </div>
      </div>
      <ErrorNote error={error} />
      {(s?.flags.globalPause || s?.flags.emergencyStop) && (
        <div className="err-box" style={{ marginBottom: 14 }}>
          {s.flags.globalPause && 'Production is globally PAUSED. '}
          {s.flags.emergencyStop && 'Publishing EMERGENCY STOP is active.'}
        </div>
      )}

      <div className="grid stats">
        <Stat label="Production jobs" value={p?.total ?? '—'} foot={`${p?.failed ?? 0} failed`} />
        <Stat label="Active bots" value={s?.workers.bots ?? '—'} foot={`${s?.workers.live ?? 0} worker processes`} accent />
        <Stat label="Pending topics" value={s?.pendingTopics ?? '—'} />
        <Stat label="Ready scripts" value={p?.readyScripts ?? '—'} />
        <Stat label="Rendering" value={p?.rendering ?? '—'} />
        <Stat label="Awaiting approval" value={p?.awaitingApproval ?? '—'} accent={!!p?.awaitingApproval} />
        <Stat label="Scheduled" value={p?.scheduled ?? '—'} />
        <Stat label="Published" value={p?.published ?? '—'} />
        <Stat label="API spend today" value={s ? fmtUsd(s.spending.todayUsd) : '—'} foot={s ? `budget ${fmtUsd(s.spending.dailyBudgetUsd)}` : ''} />
        <Stat label="API spend month" value={s ? fmtUsd(s.spending.monthUsd) : '—'} foot={s ? `budget ${fmtUsd(s.spending.monthlyBudgetUsd)}` : ''} />
        <Stat label="Storage" value={s ? fmtBytes(s.storage.localOutputBytes) : '—'} foot={s ? `cloud ${fmtBytes(s.storage.cloudBytes)}` : ''} />
        <Stat label="Queue jobs" value={s ? s.queues.active : '—'} foot={s ? `${s.queues.waiting} waiting · ${s.queues.deadLetters} dead-lettered` : ''} />
      </div>

      <div className="grid two mt">
        <div className="card">
          <h3 className="card-title">System health</h3>
          <div className="stack">
            {health ? (
              Object.entries(health.checks).map(([k, c]) => (
                <div className="row between" key={k}>
                  <span style={{ textTransform: 'capitalize' }}>{k}</span>
                  {c.ok ? <span className="badge ok">ok · {c.ms}ms</span> : <span className="badge err">{c.error ?? 'down'}</span>}
                </div>
              ))
            ) : (
              <div className="faint">checking…</div>
            )}
            <div className="row between">
              <span>Worker processes</span>
              <span className={`badge ${s?.workers.live ? 'ok' : 'err'}`}>{s?.workers.live ?? 0} alive</span>
            </div>
            <Link href="/bots" className="btn sm" style={{ justifySelf: 'start' }}>Open Bot Control Center →</Link>
          </div>
        </div>
        <div className="card">
          <h3 className="card-title">Live events</h3>
          <div className="event-feed">
            {events.length ? events.map((e, i) => <div key={i}>{e}</div>) : <div className="faint">Waiting for worker events…</div>}
          </div>
        </div>
      </div>

      <div className="card mt">
        <h3 className="card-title">Productions by state</h3>
        {p && Object.keys(p.byState).length ? (
          <div className="row wrap">
            {Object.entries(p.byState).map(([k, v]) => (
              <Link key={k} href={`/pipeline?state=${k}`} className="badge info">{k.replace(/_/g, ' ')} · {v}</Link>
            ))}
          </div>
        ) : (
          <div className="empty">No productions yet.</div>
        )}
      </div>
    </>
  );
}
