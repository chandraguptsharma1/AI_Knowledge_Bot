'use client';
import { PIPELINE } from '@/lib/states';

export function Stat({ label, value, foot, accent }: { label: string; value: React.ReactNode; foot?: React.ReactNode; accent?: boolean }) {
  return (
    <div className="card">
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${accent ? 'stat-accent' : ''}`}>{value}</div>
      {foot && <div className="stat-foot">{foot}</div>}
    </div>
  );
}

const STATE_TONE: Record<string, string> = {
  FAILED: 'err',
  REJECTED: 'err',
  CANCELLED: 'dim',
  PAUSED: 'warn',
  NEEDS_REVISION: 'warn',
  NEEDS_MANUAL_REVIEW: 'warn',
  REVIEW_READY: 'info',
  HUMAN_APPROVED: 'ok',
  SCHEDULED: 'ok',
  PUBLISHED: 'ok',
  ANALYTICS_TRACKING: 'ok',
};

export function StateBadge({ state }: { state: string }) {
  return <span className={`badge ${STATE_TONE[state] ?? 'info'}`}>{state.replace(/_/g, ' ')}</span>;
}

export function StageStrip({ state, previous }: { state: string; previous?: string | null }) {
  const ref = PIPELINE.includes(state) ? state : previous ?? 'DISCOVERED';
  const idx = PIPELINE.indexOf(ref);
  const failed = state === 'FAILED';
  return (
    <div className="stages" title={state}>
      {PIPELINE.map((s, i) => (
        <span key={s} className={`stage ${i < idx ? 'done' : i === idx ? (failed ? 'failed' : 'current') : ''}`} />
      ))}
    </div>
  );
}

export function BotStatus({ status, implemented }: { status: string; implemented: boolean }) {
  if (!implemented) return <span className="badge dim">not implemented</span>;
  if (status === 'running') return <span className="badge ok"><span className="dot pulse" />running</span>;
  if (status === 'paused') return <span className="badge warn"><span className="dot" />paused</span>;
  return <span className="badge err"><span className="dot" />stopped</span>;
}

export function ErrorNote({ error }: { error?: string }) {
  return error ? <div className="err-box">{error}</div> : null;
}
