/**
 * Drives the REAL production pipeline through the API for the demonstration package:
 *   create production → attach SDL v2 package → supply narration → start → watch workers.
 * Narration: Sarvam when SARVAM_API_KEY is configured (voice worker synthesises it);
 * otherwise --sapi supplies a clearly-labelled local Windows SAPI development voice,
 * or --silent produces an explicitly labelled silent demonstration.
 *
 *   npx tsx scripts/produce-demo.ts content/demo/turing-1936.json --sapi
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEnv, repoRoot } from '@tkt/database';

async function main() {
  loadEnv();
  const file = process.argv[2] ?? 'content/demo/turing-1936.json';
  const mode = process.argv.includes('--silent') ? 'silent' : process.argv.includes('--sapi') ? 'sapi' : 'sarvam';
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  const base = process.env.DEMO_API ?? 'http://127.0.0.1:3410';
  const H: Record<string, string> = { 'content-type': 'application/json', 'x-tkt-request': '1' };
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: H, body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }) });
  if (!login.ok) throw new Error(`login failed ${login.status}`);
  H.cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const api = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(`${base}${path}`, { method, headers: { ...H, ...headers }, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) });
    const t = await r.text();
    const j = t ? JSON.parse(t) : {};
    if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${t.slice(0, 600)}`);
    return j;
  };

  const p = await api('POST', '/api/productions', { title: pkg.spec.title, format: 'short', targetDurationS: 60 });
  console.log(`production ${p.code} ${p.id}`);
  const pk = await api('POST', `/api/productions/${p.id}/package`, { spec: pkg.spec, narration: pkg.narration, silent: mode === 'silent', start: false, notes: `demo package ${file} (${mode})` });
  console.log(`package v${pk.version} attached; warnings=${JSON.stringify(pk.warnings)} substitutions=${JSON.stringify(pk.substitutions)}`);

  if (mode === 'sapi') {
    const dir = join(repoRoot(), 'output', 'dev-narration', p.code);
    mkdirSync(dir, { recursive: true });
    const segs = join(dir, 'segments.json');
    writeFileSync(segs, JSON.stringify(pkg.narration));
    execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve('scripts/dev-narration-sapi.ps1'), '-SegmentsJson', segs, '-OutDir', dir], { stdio: 'inherit' });
    for (const n of pkg.narration) {
      const r = await api('POST', `/api/productions/${p.id}/narration/${n.segmentId}`, readFileSync(join(dir, `${n.segmentId}.wav`)), {
        'content-type': 'audio/wav',
        'x-tkt-voice-label': 'Windows SAPI Microsoft David (DEV PLACEHOLDER, not Sarvam, not for publishing)',
      });
      console.log(`narration ${n.segmentId}: ${r.durationMs} ms (ffprobe)`);
    }
  }
  await api('POST', `/api/productions/${p.id}/media/retry`, { stage: 'asset-manager' });
  console.log('pipeline started');

  const t0 = Date.now();
  let last = '';
  for (;;) {
    await new Promise((r) => setTimeout(r, 3000));
    const d = await api('GET', `/api/productions/${p.id}`);
    const m = await api('GET', `/api/productions/${p.id}/media`);
    const prog = m.progress.map((x: any) => `${x.kind} ${x.frame}/${x.total} ${x.phase}`).join(' | ');
    const line = `${Math.round((Date.now() - t0) / 1000)}s state=${d.production.state} artifacts=${[...new Set(m.artifacts.map((a: any) => a.kind))].join(',')} ${prog}`;
    if (line.replace(/^\d+s /, '') !== last) console.log(line);
    last = line.replace(/^\d+s /, '');
    const qa = m.reports[0];
    if (qa && m.thumbnails.length) {
      console.log(`QA passed=${qa.passed}`);
      for (const c of qa.checks.checks) console.log(`  ${c.ok ? 'ok ' : c.severity === 'error' ? 'ERR' : 'warn'} ${c.name}: ${c.detail}`);
      const fin = m.artifacts.find((a: any) => a.kind === 'final');
      console.log(`final: ${fin?.file_path} sha256=${fin?.sha256} bytes=${fin?.size_bytes}`);
      break;
    }
    if (['NEEDS_MANUAL_REVIEW', 'FAILED', 'CANCELLED'].includes(d.production.state) && Date.now() - t0 > 15000) {
      console.log('stopped:', d.production.state, d.production.last_error ?? '', JSON.stringify(m.exceptions).slice(0, 800));
      for (const l of d.logs.slice(0, 8)) console.log('  log', l.level, l.message);
      break;
    }
    if (Date.now() - t0 > 30 * 60_000) throw new Error('timeout');
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
