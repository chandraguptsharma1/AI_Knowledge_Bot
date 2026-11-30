'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, fmtBytes, timeAgo } from '@/lib/api';
import { usePoll } from '@/lib/hooks';
import { ErrorNote } from '@/components/ui';

interface QueueInfo {
  bot: string;
  queue: string;
  counts: Record<string, number>;
  active: { id: string; productionId?: string; progress: unknown }[];
}
interface RenderInfo {
  queues: QueueInfo[];
  progress: { production_id: string; code: string; title: string; state: string; kind: string; frame: number; total: number; scene_id: string | null; phase: string; updated_at: string }[];
  recent: { id: string; kind: string; version: number; size_bytes: number; metadata: Record<string, unknown>; created_at: string; code: string; title: string; production_id: string }[];
  preset: string;
  presetSource: string;
  presets: Record<string, { label: string; description: string }>;
}
interface VoiceInfo {
  provider: string;
  config: { model: string; speaker: string | null; language_code: string; pace: number; pitch: number; loudness: number; speech_sample_rate: number; enable_preprocessing: boolean };
  credentialsConfigured: boolean;
  docs: { verifiedAt: string; reference: string; models: string[]; speakersV3: string[]; ranges: Record<string, number[]>; sampleRates: number[]; priceInrPer1k: Record<string, number> };
  usageThisMonth: { requests: number; characters: number; failures: number; estimatedInr: number };
}

export default function RenderPage() {
  const { data, error } = usePoll<RenderInfo>('/api/render/queue', 3000);
  const { data: voice, reload: reloadVoice } = usePoll<VoiceInfo>('/api/voice/config', 30000);
  const [cfg, setCfg] = useState<VoiceInfo['config']>();
  const [msg, setMsg] = useState<string>();
  const [test, setTest] = useState<string>();
  useEffect(() => {
    if (voice && !cfg) setCfg(voice.config);
  }, [voice, cfg]);

  async function setPreset(preset: string) {
    try {
      await api('/api/settings/render.preset', { method: 'PUT', body: { value: preset } });
      setMsg(`Render preset set to ${preset}. Applies to the next render jobs.`);
    } catch (e) {
      setMsg((e as Error).message);
    }
  }
  async function saveVoice() {
    try {
      await api('/api/voice/config', { method: 'PUT', body: cfg });
      setMsg('Voice configuration saved.');
      void reloadVoice();
    } catch (e) {
      const b = (e as { body?: { issues?: string[] } }).body;
      setMsg(`${(e as Error).message}${b?.issues ? `: ${b.issues.join('; ')}` : ''}`);
    }
  }
  async function testSarvam() {
    setTest('Testing…');
    try {
      const r = await api<{ durationMs: number; latencyMs: number; requestId?: string }>('/api/voice/test', { method: 'POST', body: {} });
      setTest(`✓ Sarvam responded: ${r.durationMs} ms of audio in ${r.latencyMs} ms (request ${r.requestId ?? 'n/a'})`);
    } catch (e) {
      setTest(`✗ ${(e as Error).message}`);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Render & Voice</h1>
          <p className="page-sub">Media worker queues, real frame progress, render quality and Sarvam narration settings.</p>
        </div>
      </div>
      <ErrorNote error={error ?? msg} />

      <div className="card">
        <h3 className="card-title">Live render progress</h3>
        {(data?.progress ?? []).length === 0 && <div className="empty">No renders in the last two days.</div>}
        <div className="stack">
          {(data?.progress ?? []).map((r) => (
            <div key={r.production_id + r.kind}>
              <div className="row between wrap" style={{ fontSize: 13 }}>
                <Link href={`/pipeline/${r.production_id}`}><b className="mono">{r.code}</b> {r.title}</Link>
                <span className="faint">{r.kind} · {r.phase} · {r.frame}/{r.total} frames · {timeAgo(r.updated_at)}</span>
              </div>
              <div className="bar" style={{ marginTop: 6 }}><div style={{ width: `${Math.round((r.frame / Math.max(1, r.total)) * 100)}%`, height: '100%', background: r.phase === 'done' ? 'var(--green)' : 'var(--gold)' }} /></div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid two mt">
        <div className="card">
          <h3 className="card-title">Media worker queues</h3>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Worker</th><th>Active</th><th>Waiting</th><th>Delayed</th><th>Done</th><th>Failed</th></tr></thead>
              <tbody>
                {(data?.queues ?? []).map((q) => (
                  <tr key={q.bot}>
                    <td className="mono">{q.bot}</td>
                    <td>{q.counts.active ?? 0}</td>
                    <td>{(q.counts.waiting ?? 0) + (q.counts.prioritized ?? 0)}</td>
                    <td>{q.counts.delayed ?? 0}</td>
                    <td>{q.counts.completed ?? 0}</td>
                    <td style={{ color: q.counts.failed ? 'var(--red)' : undefined }}>{q.counts.failed ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h3 className="card-title">Render quality</h3>
          <div className="stack">
            {Object.entries(data?.presets ?? {}).map(([k, p]) => (
              <label key={k} className="row" style={{ alignItems: 'flex-start', gap: 10, opacity: k === 'cinematic' ? 0.5 : 1 }}>
                <input type="radio" name="preset" checked={data?.preset === k} disabled={k === 'cinematic'} onChange={() => setPreset(k)} />
                <span>
                  <b>{p.label}</b> {k === 'cinematic' && <span className="badge dim">not implemented</span>}
                  <div className="faint" style={{ fontSize: 12.5 }}>{p.description}</div>
                </span>
              </label>
            ))}
            <div className="faint" style={{ fontSize: 12 }}>Default chosen by: {data?.presetSource}</div>
          </div>
        </div>
      </div>

      <div className="card mt">
        <h3 className="card-title">Voice (Sarvam AI)</h3>
        {voice && cfg && (
          <div className="stack">
            <div className="row wrap">
              <span className={`badge ${voice.credentialsConfigured ? 'ok' : 'err'}`}>{voice.credentialsConfigured ? 'API key configured (server)' : 'SARVAM_API_KEY not configured — live narration blocked'}</span>
              <span className="faint" style={{ fontSize: 12 }}>
                Contract verified {voice.docs.verifiedAt} · <a href={voice.docs.reference} target="_blank" rel="noopener noreferrer">API reference</a> · this month: {voice.usageThisMonth.requests} requests, {voice.usageThisMonth.characters} chars (~₹{voice.usageThisMonth.estimatedInr})
              </span>
            </div>
            <div className="form-grid">
              <label className="field">Model
                <select className="input" value={cfg.model} onChange={(e) => setCfg({ ...cfg, model: e.target.value, speaker: null })}>
                  {voice.docs.models.map((m) => <option key={m}>{m}</option>)}
                </select>
              </label>
              <label className="field">Speaker
                {cfg.model === 'bulbul:v3' ? (
                  <select className="input" value={cfg.speaker ?? ''} onChange={(e) => setCfg({ ...cfg, speaker: e.target.value || null })}>
                    <option value="">provider default</option>
                    {voice.docs.speakersV3.map((s) => <option key={s}>{s}</option>)}
                  </select>
                ) : (
                  <input className="input" placeholder="name_lang_style (blank = default)" value={cfg.speaker ?? ''} onChange={(e) => setCfg({ ...cfg, speaker: e.target.value || null })} />
                )}
              </label>
              {(['pace', 'pitch', 'loudness'] as const).map((k) => (
                <label key={k} className="field">{k} ({voice.docs.ranges[k]?.join(' – ')})
                  <input className="input" type="number" step="0.05" value={cfg[k]} onChange={(e) => setCfg({ ...cfg, [k]: Number(e.target.value) })} />
                </label>
              ))}
              <label className="field">Sample rate
                <select className="input" value={cfg.speech_sample_rate} onChange={(e) => setCfg({ ...cfg, speech_sample_rate: Number(e.target.value) })}>
                  {voice.docs.sampleRates.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              </label>
            </div>
            <div className="btn-row">
              <button className="btn primary" onClick={saveVoice}>Save voice settings</button>
              <button className="btn" onClick={testSarvam}>Test Sarvam connection</button>
            </div>
            {test && <div className="faint" style={{ fontSize: 13 }}>{test}</div>}
          </div>
        )}
      </div>

      <div className="card mt">
        <h3 className="card-title">Recent renders</h3>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Production</th><th>Kind</th><th>Size</th><th>Details</th><th>When</th><th /></tr></thead>
            <tbody>
              {(data?.recent ?? []).map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/pipeline/${r.production_id}`}><span className="mono">{r.code}</span> {r.title}</Link></td>
                  <td>{r.kind} v{r.version}</td>
                  <td>{fmtBytes(r.size_bytes)}</td>
                  <td className="faint" style={{ fontSize: 12 }}>{String(r.metadata.width)}×{String(r.metadata.height)} · {String(r.metadata.preset ?? '')} {r.metadata.audio ? '· audio' : '· silent'}</td>
                  <td className="faint">{timeAgo(r.created_at)}</td>
                  <td><a className="btn sm" href={`/api/media/artifacts/${r.id}/file?download=1`}>Download</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
