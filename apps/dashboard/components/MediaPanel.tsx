'use client';
import { useState } from 'react';
import { api, fmtBytes, timeAgo } from '@/lib/api';
import { usePoll } from '@/lib/hooks';

interface Artifact { id: string; kind: string; version: number; file_path: string | null; sha256: string | null; size_bytes: number | null; metadata: Record<string, unknown>; created_at: string }
interface Media {
  specs: { version: number; source: string; silent: boolean; created_by: string; notes: string | null; created_at: string }[];
  narration: { segment_key: string; spec_version: number; provider: string; voice: string; duration_ms: number; duration_source: string; cached: boolean }[];
  artifacts: Artifact[];
  progress: { kind: string; frame: number; total: number; phase: string; scene_id: string | null; updated_at: string }[];
  reports: { id: string; passed: boolean; checks: { checks: { name: string; ok: boolean; severity: string; detail: string }[] }; created_at: string; version: number }[];
  thumbnails: { id: string; selected: boolean; evaluation: { layout?: string } }[];
  exceptions: { id: string; scene_id: string | null; issues: { code: string; message: string }[]; status: string; created_at: string }[];
  voiceUsage: { requests: number; characters: number };
}

const STAGES = ['asset-manager', 'voice', 'timeline', 'animation', 'renderer', 'quality-inspector', 'thumbnail'];

/** Production media: real artifacts, player, QA, thumbnails, exceptions and retry controls. */
export function MediaPanel({ productionId }: { productionId: string }) {
  const { data, reload } = usePoll<Media>(`/api/productions/${productionId}/media`, 4000);
  const [stage, setStage] = useState('renderer');
  const [msg, setMsg] = useState<string>();
  if (!data || (!data.specs.length && !data.artifacts.length)) return null;
  const latest = (k: string) => data.artifacts.find((a) => a.kind === k);
  const final = latest('final');
  const preview = latest('preview');
  const sheet = latest('contact_sheet');
  const srt = latest('captions_srt');
  const report = data.reports[0];
  const spec = data.specs[0];
  const shortClipsMap = new Map<string, Artifact>();
  for (const a of data.artifacts) {
    if (a.kind !== 'short_clip') continue;
    const key = String(a.metadata.shortId ?? a.id);
    if (!shortClipsMap.has(key)) shortClipsMap.set(key, a);
  }
  const shortClips = [...shortClipsMap.values()].sort(
    (a, b) => Number(a.metadata.index ?? 0) - Number(b.metadata.index ?? 0),
  );

  async function retry() {
    try {
      const r = await api<{ jobId: string }>(`/api/productions/${productionId}/media/retry`, { method: 'POST', body: { stage } });
      setMsg(`Queued ${stage} (${r.jobId})`);
      void reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }
  async function generateShorts() {
    try {
      setMsg('Generating Shorts from final video...');
      const r = await api<{ shorts?: unknown[]; skipped?: boolean; reason?: string }>(`/api/productions/${productionId}/shorts`, {
        method: 'POST',
        body: { force: true },
      });
      setMsg(r.skipped ? `Shorts skipped: ${r.reason}` : `Generated ${r.shorts?.length ?? 0} Short(s).`);
      void reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  }
  async function dismiss(id: string) {
    await api(`/api/scene-exceptions/${id}/dismiss`, { method: 'POST', body: {} });
    void reload();
  }

  return (
    <div className="card mt">
      <h3 className="card-title">Video production</h3>
      {spec && (
        <div className="faint" style={{ fontSize: 12.5, marginBottom: 10 }}>
          Render package v{spec.version} ({spec.source}{spec.silent ? ', explicitly silent' : ''}) by {spec.created_by} · {timeAgo(spec.created_at)}
          {spec.notes ? ` · ${spec.notes}` : ''}
        </div>
      )}
      {data.progress.map((p) => (
        <div key={p.kind} style={{ marginBottom: 8 }}>
          <div className="row between wrap" style={{ fontSize: 12.5 }}><span>{p.kind} render · {p.phase}</span><span className="faint">{p.frame}/{p.total} frames</span></div>
          <div className="bar"><div style={{ width: `${Math.round((p.frame / Math.max(1, p.total)) * 100)}%`, height: '100%', background: p.phase === 'done' ? 'var(--green)' : 'var(--gold)' }} /></div>
        </div>
      ))}
      <div className="video-wrap mt">
        <div>
          {final || preview ? (
            <video controls preload="metadata" playsInline src={`/api/media/artifacts/${(final ?? preview)!.id}/file`} />
          ) : (
            <div className="empty">No render yet.</div>
          )}
          <div className="btn-row" style={{ marginTop: 8 }}>
            {final && <a className="btn sm primary" href={`/api/media/artifacts/${final.id}/file?download=1`}>Download final ({fmtBytes(final.size_bytes ?? 0)})</a>}
            {final && <button className="btn sm" onClick={generateShorts}>Generate Shorts</button>}
            {preview && <a className="btn sm" href={`/api/media/artifacts/${preview.id}/file?download=1`}>Preview 540p</a>}
            {srt && <a className="btn sm" href={`/api/media/artifacts/${srt.id}/file?download=1`}>Captions .srt</a>}
          </div>
          {final && (
            <div className="faint mono" style={{ fontSize: 11, marginTop: 6, overflowWrap: 'anywhere' }}>
              v{final.version} · {String(final.metadata.width)}×{String(final.metadata.height)} · {String(final.metadata.frames)} frames · {final.metadata.narration ? 'narrated' : final.metadata.audio ? 'audio' : 'SILENT'} · sha256 {final.sha256?.slice(0, 16)}…
            </div>
          )}
        </div>
        <div className="stack">
          {report && (
            <div>
              <div className="row" style={{ marginBottom: 6 }}>
                <b>Quality inspection</b>
                <span className={`badge ${report.passed ? 'ok' : 'err'}`}>{report.passed ? 'technical checks passed · awaiting human review' : 'failed'}</span>
              </div>
              {report.checks.checks.map((c) => (
                <div key={c.name} className="check">
                  <span style={{ color: c.ok ? 'var(--green)' : c.severity === 'error' ? 'var(--red)' : 'var(--gold)' }}>{c.ok ? '✓' : c.severity === 'error' ? '✗' : '!'}</span>
                  <span>{c.name}</span>
                  <span>{c.detail}</span>
                </div>
              ))}
            </div>
          )}
          {data.thumbnails.length > 0 && (
            <div>
              <b>Thumbnail candidates</b>
              <div className="thumbs" style={{ marginTop: 6 }}>
                {data.thumbnails.map((t) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={t.id} className={t.selected ? 'sel' : ''} src={`/api/media/thumbnails/${t.id}/file`} alt={t.evaluation.layout ?? 'thumbnail'} />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {shortClips.length > 0 && (
        <div className="mt">
          <b>Generated Shorts ({shortClips.length})</b>
          <div className="grid two" style={{ marginTop: 8 }}>
            {shortClips.map((s) => (
              <div key={s.id} className="card" style={{ padding: 12 }}>
                <div className="row between wrap" style={{ marginBottom: 6 }}>
                  <b>{String(s.metadata.label ?? s.metadata.shortId ?? 'Short')}</b>
                  <span className="badge info">{Number(s.metadata.durationSec ?? 0).toFixed(1)}s · {String(s.metadata.width ?? 1080)}×{String(s.metadata.height ?? 1920)}</span>
                </div>
                {Boolean(s.metadata.hookText) && (
                  <div className="faint" style={{ fontSize: 12, marginBottom: 8 }}>{String(s.metadata.hookText)}</div>
                )}
                <video controls preload="metadata" playsInline style={{ width: '100%', maxHeight: 360, borderRadius: 8 }} src={`/api/media/artifacts/${s.id}/file`} />
                <div className="btn-row" style={{ marginTop: 8 }}>
                  <a className="btn sm primary" href={`/api/media/artifacts/${s.id}/file?download=1`}>Download Short ({fmtBytes(s.size_bytes ?? 0)})</a>
                  {Boolean(s.metadata.srtArtifactId) && (
                    <a className="btn sm" href={`/api/media/artifacts/${String(s.metadata.srtArtifactId)}/file?download=1`}>Short .srt</a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {sheet && (
        <div className="mt">
          <b>Contact sheet</b>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/media/artifacts/${sheet.id}/file`} alt="contact sheet" style={{ width: '100%', maxWidth: 560, display: 'block', marginTop: 6, borderRadius: 8 }} />
        </div>
      )}
      {data.exceptions.filter((e) => e.status === 'open').length > 0 && (
        <div className="mt">
          <b style={{ color: 'var(--red)' }}>Scene exceptions (need human review)</b>
          {data.exceptions.filter((e) => e.status === 'open').map((e) => (
            <div key={e.id} className="err-box" style={{ marginTop: 6 }}>
              <b>{e.scene_id ?? 'storyboard'}</b>: {e.issues.map((i) => `${i.code} — ${i.message}`).join('; ')}
              <button className="btn sm" style={{ marginLeft: 8 }} onClick={() => dismiss(e.id)}>Dismiss</button>
            </div>
          ))}
        </div>
      )}
      {data.narration.length > 0 && (
        <div className="mt table-wrap">
          <b>Narration</b>
          <table className="table">
            <thead><tr><th>Segment</th><th>Source</th><th>Voice</th><th>Duration</th><th>Measured by</th></tr></thead>
            <tbody>
              {data.narration.filter((n) => n.spec_version === spec?.version).map((n) => (
                <tr key={n.segment_key}>
                  <td className="mono">{n.segment_key}</td>
                  <td>{n.provider}{n.cached ? ' (cached)' : ''}</td>
                  <td className="faint" style={{ fontSize: 12 }}>{n.voice}</td>
                  <td>{(n.duration_ms / 1000).toFixed(2)} s</td>
                  <td className="faint">{n.duration_source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="row wrap mt">
        <select className="input" style={{ maxWidth: 200 }} value={stage} onChange={(e) => setStage(e.target.value)}>
          {STAGES.map((s) => <option key={s}>{s}</option>)}
        </select>
        <button className="btn" onClick={retry}>Re-run stage</button>
        {msg && <span className="faint" style={{ fontSize: 12.5 }}>{msg}</span>}
      </div>
    </div>
  );
}
