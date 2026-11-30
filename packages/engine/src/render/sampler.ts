import { spawn, type ChildProcess } from 'node:child_process';
import { cpus, freemem, totalmem } from 'node:os';

/**
 * Resource sampler for benchmarks: system-wide CPU utilisation (all processes,
 * including FFmpeg and Chromium), system memory in use, this process's RSS, and —
 * on Windows — GPU 3D-engine utilisation from the "GPU Engine" performance counters.
 */
export interface ResourceSummary {
  samples: number;
  cpuAvgPct: number;
  cpuPeakPct: number;
  processRssPeakMb: number;
  systemMemUsedPeakMb: number;
  systemMemUsedStartMb: number;
  gpu3dAvgPct: number | null;
  gpu3dPeakPct: number | null;
  gpuNote: string;
}

function cpuTimes() {
  return cpus().reduce((a, c) => ({ idle: a.idle + c.times.idle, total: a.total + c.times.idle + c.times.user + c.times.sys + c.times.irq + c.times.nice }), { idle: 0, total: 0 });
}

export class ResourceSampler {
  private timer?: NodeJS.Timeout;
  private last = cpuTimes();
  private cpu: number[] = [];
  private rss = 0;
  private mem = 0;
  private memStart = (totalmem() - freemem()) / 1048576;
  private gpu: number[] = [];
  private gpuProc?: ChildProcess;
  private gpuNote = 'not sampled';

  start(opts: { gpu?: boolean; intervalMs?: number } = {}) {
    const iv = opts.intervalMs ?? 500;
    this.timer = setInterval(() => {
      const now = cpuTimes();
      const dt = now.total - this.last.total;
      if (dt > 0) this.cpu.push(100 * (1 - (now.idle - this.last.idle) / dt));
      this.last = now;
      this.rss = Math.max(this.rss, process.memoryUsage().rss / 1048576);
      this.mem = Math.max(this.mem, (totalmem() - freemem()) / 1048576);
    }, iv);
    if (opts.gpu && process.platform === 'win32') {
      // Sum of 3D-engine utilisation across processes, sampled every second.
      this.gpuProc = spawn('typeperf', ['\\GPU Engine(*engtype_3D)\\Utilization Percentage', '-si', '1'], { windowsHide: true });
      let buf = '';
      this.gpuProc.stdout?.on('data', (d) => {
        buf += d.toString();
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? '';
        for (const l of lines) {
          if (!l.startsWith('"') || l.includes('PDH-CSV')) continue;
          const vals = l.split(',').slice(1).map((v) => Number(v.replace(/"/g, ''))).filter((v) => Number.isFinite(v));
          if (vals.length) this.gpu.push(Math.min(100, vals.reduce((a, b) => a + b, 0)));
        }
      });
      this.gpuNote = 'Windows perf counter \\GPU Engine(*engtype_3D)\\Utilization Percentage (sum over processes)';
    } else if (opts.gpu) this.gpuNote = 'GPU sampling only implemented on Windows';
    return this;
  }

  stop(): ResourceSummary {
    if (this.timer) clearInterval(this.timer);
    this.gpuProc?.kill();
    const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
    return {
      samples: this.cpu.length,
      cpuAvgPct: Math.round(avg(this.cpu) * 10) / 10,
      cpuPeakPct: Math.round(Math.max(0, ...this.cpu) * 10) / 10,
      processRssPeakMb: Math.round(this.rss),
      systemMemUsedPeakMb: Math.round(this.mem),
      systemMemUsedStartMb: Math.round(this.memStart),
      gpu3dAvgPct: this.gpu.length ? Math.round(avg(this.gpu) * 10) / 10 : null,
      gpu3dPeakPct: this.gpu.length ? Math.round(Math.max(...this.gpu) * 10) / 10 : null,
      gpuNote: this.gpu.length ? this.gpuNote : `${this.gpuNote}; no samples collected`,
    };
  }
}
