'use client';
import { useState } from 'react';
import { api, timeAgo } from '@/lib/api';
import { usePoll } from '@/lib/hooks';
import { ErrorNote } from '@/components/ui';

interface Asset {
  id: string;
  asset_key: string;
  kind: string;
  category: string | null;
  title: string;
  tags: string[];
  source_name: string;
  source_url: string | null;
  author: string | null;
  license: string;
  commercial_use: boolean;
  attribution_required: boolean;
  format: string;
  file_hash: string | null;
  has_thumbnail: boolean;
  status: string;
  presets: string[];
  periods: string[];
  license_check: { verified: boolean; detail: string } | null;
  metadata: Record<string, unknown>;
  uses: number;
  updated_at: string;
}

const KINDS = ['character', 'environment', 'prop', 'all'] as const;

export default function AssetsPage() {
  const [kind, setKind] = useState<(typeof KINDS)[number]>('character');
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState<string>();
  const qs = new URLSearchParams({ ...(kind !== 'all' ? { kind } : {}), ...(q ? { q } : {}) });
  const { data, error, reload } = usePoll<{ items: Asset[]; counts: { kind: string; status: string; n: number }[] }>(`/api/assets?${qs}`, 15000);

  async function reimport() {
    try {
      const r = await api<{ jobId: string }>('/api/assets/import', { method: 'POST', body: {} });
      setMsg(`Asset Manager import queued (${r.jobId}). Thumbnails and license checks refresh when it finishes.`);
      setTimeout(() => void reload(), 8000);
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  const count = (k: string) => (data?.counts ?? []).filter((c) => k === 'all' || c.kind === k).reduce((a, c) => a + c.n, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Asset Library</h1>
          <p className="page-sub">Registered characters, environments and props with license verification. Only approved, commercially licensed assets reach the renderer.</p>
        </div>
        <button className="btn" onClick={reimport}>Re-import library</button>
      </div>
      <ErrorNote error={error ?? msg} />
      <div className="row wrap between" style={{ marginBottom: 14 }}>
        <div className="chips">
          {KINDS.map((k) => (
            <button key={k} className={`chip ${kind === k ? 'active' : ''}`} onClick={() => setKind(k)}>
              {k}<span className="n">{count(k)}</span>
            </button>
          ))}
        </div>
        <input className="input" style={{ maxWidth: 240 }} placeholder="Search key, title or tag" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="asset-grid">
        {(data?.items ?? []).map((a) => (
          <div key={a.id} className="card asset-card">
            {a.has_thumbnail ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/assets/${encodeURIComponent(a.asset_key)}/thumbnail`} alt={a.title} loading="lazy" className={a.kind === 'environment' ? 'tall' : ''} />
            ) : (
              <div className="empty" style={{ aspectRatio: '1 / 1', display: 'grid', placeItems: 'center' }}>no preview</div>
            )}
            <div style={{ fontWeight: 650, fontSize: 14 }}>{a.title}</div>
            <div className="mono faint" style={{ fontSize: 11.5 }}>{a.asset_key}</div>
            <div className="topic-meta" style={{ marginTop: 0 }}>
              <span className={`badge ${a.status === 'approved' ? 'ok' : a.status === 'rejected' ? 'err' : 'warn'}`}>{a.status}</span>
              <span className={`badge ${a.commercial_use ? 'info' : 'err'}`}>{a.license}</span>
              <span className="badge dim">{a.format}</span>
              {a.uses > 0 && <span className="badge dim">used {a.uses}×</span>}
            </div>
            <div className="faint" style={{ fontSize: 11.5 }}>
              {a.source_name === 'procedural' ? 'Original procedural asset' : <>Source: {a.source_url ? <a href={a.source_url} target="_blank" rel="noopener noreferrer">{a.source_name}</a> : a.source_name}{a.author ? ` · ${a.author}` : ''}</>}
            </div>
            {a.license_check && a.source_name !== 'procedural' && (
              <div className="faint" style={{ fontSize: 11.5, color: a.license_check.verified ? 'var(--green)' : 'var(--red)' }}>
                {a.license_check.verified ? '✓ license verified' : '✗ license not verified'}: {a.license_check.detail}
              </div>
            )}
            <div className="faint" style={{ fontSize: 11 }}>
              {a.presets.join(' · ')} · periods {a.periods.join(', ')} · {timeAgo(a.updated_at)}
            </div>
          </div>
        ))}
      </div>
      {data && data.items.length === 0 && <div className="card empty">No assets yet. Run “Re-import library”.</div>}
    </>
  );
}
