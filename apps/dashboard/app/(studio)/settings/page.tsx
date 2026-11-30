'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { usePoll } from '@/lib/hooks';
import { ErrorNote } from '@/components/ui';

const GROUPS: { title: string; prefix: string[] }[] = [
  { title: 'Production', prefix: ['production.', 'topics.', 'trends.', 'script.'] },
  { title: 'Budgets & AI', prefix: ['budget.', 'ai.'] },
  { title: 'Rendering', prefix: ['render.'] },
  { title: 'Publishing', prefix: ['publishing.'] },
  { title: 'Workers', prefix: ['workers.'] },
];

export default function SettingsPage() {
  const { data, error, reload } = usePoll<Record<string, unknown>>('/api/settings', 30000);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ key: string; text: string; ok: boolean }>();

  async function save(key: string) {
    let value: unknown;
    try {
      value = JSON.parse(drafts[key]!);
    } catch {
      setMsg({ key, text: 'Value must be valid JSON (strings need "quotes")', ok: false });
      return;
    }
    try {
      await api(`/api/settings/${key}`, { method: 'PUT', body: { value } });
      setMsg({ key, text: 'Saved', ok: true });
      setDrafts((d) => {
        const n = { ...d };
        delete n[key];
        return n;
      });
      void reload();
    } catch (e) {
      setMsg({ key, text: (e as Error).message, ok: false });
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-sub">Runtime configuration stored in the database. API keys are configured only in the server&apos;s <code>.env</code> and are never shown here.</p>
        </div>
      </div>
      <ErrorNote error={error} />
      {data &&
        GROUPS.map((g) => {
          const keys = Object.keys(data).filter((k) => g.prefix.some((p) => k.startsWith(p)));
          if (!keys.length) return null;
          return (
            <div className="card mt" key={g.title}>
              <h3 className="card-title">{g.title}</h3>
              <div className="stack">
                {keys.map((k) => {
                  const current = JSON.stringify(data[k]);
                  const draft = drafts[k] ?? current;
                  return (
                    <div key={k} className="stack" style={{ gap: 4, paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>
                      <div className="mono" style={{ color: 'var(--text-dim)' }}>{k}</div>
                      <div className="row">
                        <input className="input mono" value={draft} onChange={(e) => setDrafts((d) => ({ ...d, [k]: e.target.value }))} />
                        <button className="btn sm" disabled={draft === current} onClick={() => save(k)}>Save</button>
                      </div>
                      {msg?.key === k && <div style={{ fontSize: 12.5, color: msg.ok ? 'var(--green)' : 'var(--red)' }}>{msg.text}</div>}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
    </>
  );
}
