import { DelayedError, UnrecoverableError, Worker, type Job } from 'bullmq';
import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import {
  completeCheckpoint,
  failCheckpoint,
  findCompletedCheckpoint,
  getProduction,
  getSetting,
  logProduction,
  recordDeadLetter,
  recordJobEnd,
  recordJobStart,
  startCheckpoint,
  transitionProduction,
  upsertWorkerStatus,
  type ProductionRow,
} from '@tkt/database';
import type { BotDefinition, JobEnvelope, ProductionState, ResourceClass, WorkerHeartbeat } from '@tkt/shared-types';
import { CHANNELS, createRedis, keys, KEY_PREFIX, sharedRedis } from './connection.js';
import { enqueue, moveToDeadLetter, type EnqueueOptions } from './queues.js';
import { ResourceSemaphore } from './semaphore.js';

export interface NextJob {
  queue: string;
  envelope: JobEnvelope<any>;
  opts?: EnqueueOptions;
}

export interface BotResult {
  output?: unknown;
  /** Jobs to enqueue after this stage is checkpointed. */
  next?: NextJob[];
  /** Override the bot's default doneState (null = no transition). */
  doneState?: ProductionState | null;
}

export interface BotContext<P = Record<string, unknown>> {
  job: Job<JobEnvelope<P>>;
  envelope: JobEnvelope<P>;
  payload: P;
  production?: ProductionRow;
  workerId: string;
  botId: string;
  /** Aborted on timeout or shutdown. Long operations must honour it. */
  signal: AbortSignal;
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: unknown): Promise<void>;
  progress(percent: number, note?: string): Promise<void>;
  /** Throws a CancelledError if the production was cancelled/paused meanwhile. */
  checkCancelled(): Promise<void>;
}

export type BotHandler<P = Record<string, unknown>> = (ctx: BotContext<P>) => Promise<BotResult | void>;

/** Retrying cannot fix this (bad input, policy violation). Goes straight to DLQ. */
export class NonRetryableError extends UnrecoverableError {
  constructor(message: string) {
    super(message);
    this.name = 'UnrecoverableError';
  }
}

/** External API told us to slow down. The job is re-queued without consuming an attempt. */
export class RateLimitedError extends Error {
  constructor(readonly retryAfterMs: number, message = 'rate limited') {
    super(message);
  }
}

export class CancelledError extends Error {}
export class JobTimeoutError extends Error {}

export interface BotWorkerOptions {
  definition: Pick<BotDefinition, 'id' | 'queue' | 'resource' | 'defaultConcurrency' | 'timeoutMs' | 'workingState' | 'doneState'>;
  handler: BotHandler<any>;
  heartbeatMs?: number;
  /** BullMQ lock duration; a crashed worker's job is reclaimed after ~this long. */
  lockDurationMs?: number;
  /** Optional token-bucket limiter, e.g. {max: 10, duration: 60_000}. */
  limiter?: { max: number; duration: number };
  /** Skip production gating/checkpointing (infrastructure-only jobs). */
  standalone?: boolean;
}

const PAUSE_RECHECK_MS = 30_000;

export class BotWorker {
  readonly workerId: string;
  readonly botId: string;
  readonly queue: string;
  private worker?: Worker;
  private subscriber?: Redis;
  private hbTimer?: NodeJS.Timeout;
  private semaphore: ResourceSemaphore;
  private resourceLimit = 4;
  private status: WorkerHeartbeat['status'] = 'starting';
  private processed = 0;
  private failed = 0;
  private active = new Set<string>();
  private startedAt = new Date().toISOString();
  private lastCpu = process.cpuUsage();
  private lastCpuAt = Date.now();
  private shuttingDown = false;
  private aborts = new Map<string, AbortController>();
  /** Set by control commands; the runner decides how to exit. */
  onExitRequest?: (code: number) => void;

  constructor(private readonly opts: BotWorkerOptions) {
    this.botId = opts.definition.id;
    this.queue = opts.definition.queue;
    this.workerId = `${this.botId}@${hostname()}#${process.pid}-${randomBytes(3).toString('hex')}`;
    this.semaphore = new ResourceSemaphore(sharedRedis(), opts.definition.resource as ResourceClass);
  }

  async start(): Promise<void> {
    const concurrency = await this.resolveConcurrency();
    await this.refreshResourceLimit();
    this.worker = new Worker(this.queue, (job, token) => this.process(job, token), {
      connection: createRedis(),
      prefix: KEY_PREFIX,
      concurrency,
      autorun: false,
      lockDuration: this.opts.lockDurationMs ?? Number(process.env.WORKER_LOCK_MS ?? 30_000),
      stalledInterval: this.opts.lockDurationMs ?? Number(process.env.WORKER_LOCK_MS ?? 30_000),
      maxStalledCount: 2,
      limiter: this.opts.limiter,
    });
    this.worker.on('failed', (job, err) => void this.onFailed(job, err));
    this.worker.on('error', (err) => console.error(`[${this.botId}] worker error:`, err.message));
    await this.subscribeControl();
    this.status = 'running';
    await this.beat();
    this.hbTimer = setInterval(() => void this.beat(), this.opts.heartbeatMs ?? Number(process.env.WORKER_HEARTBEAT_MS ?? 5000));
    console.log(`[${this.botId}] ${this.workerId} listening on "${this.queue}" (concurrency ${concurrency})`);
    void this.worker.run().catch((err) => console.error(`[${this.botId}] run loop crashed:`, err));
  }

  get concurrency(): number {
    return this.worker?.concurrency ?? 0;
  }

  async stop(): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    this.status = 'stopping';
    await this.beat().catch(() => undefined);
    if (this.hbTimer) clearInterval(this.hbTimer);
    // Graceful: wait for active jobs to finish (they keep their locks meanwhile).
    await this.worker?.close();
    await this.subscriber?.quit().catch(() => undefined);
    this.status = 'stopped';
    await this.beat().catch(() => undefined);
    await sharedRedis().del(keys.heartbeat(this.workerId)).catch(() => undefined);
    await sharedRedis().srem(keys.heartbeatIndex, this.workerId).catch(() => undefined);
  }

  // ---------------------------------------------------------------------------

  private async resolveConcurrency(): Promise<number> {
    const override = await sharedRedis().get(keys.concurrency(this.botId));
    if (override && Number(override) > 0) return Number(override);
    const map = await getSetting<Record<string, number>>('workers.concurrency', {});
    return map[this.botId] ?? this.opts.definition.defaultConcurrency;
  }

  private async refreshResourceLimit(): Promise<void> {
    const budget = await getSetting<Record<string, number>>('workers.resource_budget', {});
    this.resourceLimit = budget[this.opts.definition.resource] ?? 4;
  }

  private async subscribeControl(): Promise<void> {
    this.subscriber = createRedis();
    await this.subscriber.subscribe(CHANNELS.control);
    this.subscriber.on('message', (_ch, raw) => {
      let msg: { target: string; cmd: string; value?: unknown };
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (![this.botId, this.workerId, 'all'].includes(msg.target)) return;
      void this.handleControl(msg.cmd, msg.value);
    });
  }

  private async handleControl(cmd: string, value: unknown): Promise<void> {
    console.log(`[${this.botId}] control: ${cmd}${value !== undefined ? ` ${JSON.stringify(value)}` : ''}`);
    switch (cmd) {
      case 'concurrency': {
        const n = Number(value);
        if (this.worker && Number.isInteger(n) && n >= 1 && n <= 64) this.worker.concurrency = n;
        await this.beat();
        break;
      }
      case 'pause':
        await this.worker?.pause();
        this.status = 'paused';
        await this.beat();
        break;
      case 'resume':
        this.worker?.resume();
        this.status = 'running';
        await this.beat();
        break;
      case 'stop':
        await this.stop();
        this.onExitRequest?.(0);
        break;
      case 'restart':
        await this.stop();
        this.onExitRequest?.(75); // supervisor restarts on 75
        break;
    }
  }

  private async beat(): Promise<void> {
    const now = Date.now();
    const cpu = process.cpuUsage(this.lastCpu);
    const cpuPercent = ((cpu.user + cpu.system) / 1000 / Math.max(1, now - this.lastCpuAt)) * 100;
    this.lastCpu = process.cpuUsage();
    this.lastCpuAt = now;
    const hb: WorkerHeartbeat = {
      workerId: this.workerId,
      botId: this.botId,
      queue: this.queue,
      pid: process.pid,
      hostname: hostname(),
      status: this.status,
      concurrency: this.concurrency || this.opts.definition.defaultConcurrency,
      activeJobs: [...this.active],
      processed: this.processed,
      failed: this.failed,
      memoryRssMb: Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10,
      cpuPercent: Math.round(cpuPercent * 10) / 10,
      startedAt: this.startedAt,
      lastBeatAt: new Date(now).toISOString(),
    };
    const ttl = Math.ceil(Number(process.env.WORKER_DEAD_AFTER_MS ?? 20_000) / 1000);
    try {
      await sharedRedis()
        .multi()
        .set(keys.heartbeat(this.workerId), JSON.stringify(hb), 'EX', ttl)
        .sadd(keys.heartbeatIndex, this.workerId)
        .exec();
      await upsertWorkerStatus(hb);
      if (this.status === 'running') await this.refreshResourceLimit();
    } catch (err) {
      console.error(`[${this.botId}] heartbeat failed:`, (err as Error).message);
    }
  }

  private async publish(type: string, data: Record<string, unknown>): Promise<void> {
    await sharedRedis()
      .publish(CHANNELS.events, JSON.stringify({ type, botId: this.botId, queue: this.queue, at: new Date().toISOString(), ...data }))
      .catch(() => undefined);
  }

  private async process(job: Job<JobEnvelope<any>>, token?: string): Promise<unknown> {
    const env = job.data;
    const jobId = job.id!;
    const productionId = env.productionId;

    // --- 1. Production gating (cancel / pause) -------------------------------
    let production: ProductionRow | undefined;
    if (productionId && !this.opts.standalone) {
      production = await getProduction(productionId);
      if (!production || ['CANCELLED', 'REJECTED'].includes(production.state)) {
        await this.recordSkipped(job, 'cancelled', production ? `production is ${production.state}` : 'production missing');
        return { skipped: true, reason: 'cancelled' };
      }
      if (production.state === 'PAUSED') {
        await job.moveToDelayed(Date.now() + PAUSE_RECHECK_MS, token);
        throw new DelayedError();
      }
    }

    // --- 2. Checkpoint: never redo a completed stage with identical inputs ---
    if (productionId && env.inputHash && !this.opts.standalone) {
      const cp = await findCompletedCheckpoint(productionId, env.stage, env.inputHash);
      if (cp) {
        const saved = (cp.output ?? {}) as { output?: unknown; next?: NextJob[]; doneState?: ProductionState | null; stateBeforeDone?: ProductionState };
        // Recover a crash between checkpoint commit and state transition. Never
        // rewind a production which has already advanced to a later stage.
        const done = saved.doneState === undefined ? this.opts.definition.doneState : saved.doneState;
        if (done && production && (saved.stateBeforeDone ? production.state === saved.stateBeforeDone : production.state === this.opts.definition.workingState || production.state === 'RESEARCHING' && done === 'VERIFIED')) {
          await transitionProduction(productionId, done, {actor:`bot:${this.botId}`,stage:env.stage,reason:'recover completed checkpoint transition'});
        }
        await this.enqueueNext(saved.next ?? []);
        await this.recordSkipped(job, 'skipped', 'checkpoint hit');
        return saved.output;
      }
    }

    // --- 3. Cross-process resource budget ------------------------------------
    const holder = `${this.workerId}:${jobId}`;
    if (!(await this.semaphore.tryAcquire(holder, this.resourceLimit))) {
      await job.moveToDelayed(Date.now() + 2000 + Math.floor(Math.random() * 2000), token);
      throw new DelayedError();
    }
    const renew = setInterval(() => void this.semaphore.renew(holder).catch(() => undefined), 20_000);

    const runId = await recordJobStart({
      queue: this.queue,
      jobId,
      botId: this.botId,
      workerId: this.workerId,
      productionId,
      stage: env.stage,
      attempt: job.attemptsMade + 1,
    });
    this.active.add(jobId);
    const abort = new AbortController();
    this.aborts.set(jobId, abort);
    const def = this.opts.definition;

    try {
      if (productionId && !this.opts.standalone) {
        await startCheckpoint(productionId, env.stage, env.inputHash ?? 'none', this.workerId);
        if (def.workingState && production && production.state !== def.workingState) {
          await transitionProduction(productionId, def.workingState, { actor: `bot:${this.botId}`, stage: env.stage, reason: `job ${jobId}` });
        }
      }
      await this.publish('job.started', { jobId, productionId, stage: env.stage });

      const ctx: BotContext<any> = {
        job,
        envelope: env,
        payload: env.payload,
        production,
        workerId: this.workerId,
        botId: this.botId,
        signal: abort.signal,
        log: (level, message, data) => logProduction(productionId, this.botId, level, message, data),
        progress: async (percent, note) => {
          await job.updateProgress({ percent, note });
          await this.publish('job.progress', { jobId, productionId, percent, note });
        },
        checkCancelled: async () => {
          if (!productionId) return;
          const p = await getProduction(productionId);
          if (!p || ['CANCELLED', 'REJECTED', 'PAUSED'].includes(p.state)) {
            throw new CancelledError(`production is ${p?.state ?? 'missing'}`);
          }
        },
      };

      const result = (await this.withTimeout(this.opts.handler(ctx), def.timeoutMs, abort)) ?? {};

      if (productionId && !this.opts.standalone) {
        await completeCheckpoint(productionId, env.stage, { output: result.output ?? null, next: result.next ?? [], doneState: result.doneState === undefined ? def.doneState ?? null : result.doneState, stateBeforeDone: def.workingState ?? production?.state });
        const done = result.doneState === undefined ? def.doneState : result.doneState;
        if (done) {
          await transitionProduction(productionId, done, { actor: `bot:${this.botId}`, stage: env.stage, reason: `job ${jobId} completed` });
        }
      }
      await this.enqueueNext(result.next ?? []);
      await recordJobEnd(runId, 'completed');
      this.processed++;
      await this.publish('job.completed', { jobId, productionId, stage: env.stage });
      return result.output ?? null;
    } catch (err) {
      const e = err as Error;
      if (e instanceof CancelledError) {
        await recordJobEnd(runId, 'cancelled', e.message);
        await this.publish('job.cancelled', { jobId, productionId });
        return { skipped: true, reason: 'cancelled' };
      }
      if (e instanceof RateLimitedError) {
        await recordJobEnd(runId, 'skipped', `rate limited for ${e.retryAfterMs}ms`);
        await job.moveToDelayed(Date.now() + e.retryAfterMs, token);
        throw new DelayedError();
      }
      await recordJobEnd(runId, 'failed', e.message);
      if (productionId && !this.opts.standalone) await failCheckpoint(productionId, env.stage, e.message).catch(() => undefined);
      await logProduction(productionId, this.botId, 'error', `attempt ${job.attemptsMade + 1} failed: ${e.message}`).catch(() => undefined);
      throw e;
    } finally {
      clearInterval(renew);
      await this.semaphore.release(holder).catch(() => undefined);
      this.active.delete(jobId);
      this.aborts.delete(jobId);
    }
  }

  private async withTimeout<T>(p: Promise<T>, ms: number, abort: AbortController): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        abort.abort(new JobTimeoutError(`timed out after ${ms}ms`));
        reject(new JobTimeoutError(`job timed out after ${ms}ms`));
      }, ms);
    });
    try {
      return await Promise.race([p, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async enqueueNext(next: NextJob[]): Promise<void> {
    for (const n of next) await enqueue(n.queue, n.envelope, n.opts);
  }

  private async recordSkipped(job: Job<JobEnvelope<any>>, status: 'skipped' | 'cancelled', reason: string) {
    const id = await recordJobStart({
      queue: this.queue,
      jobId: job.id!,
      botId: this.botId,
      workerId: this.workerId,
      productionId: job.data.productionId,
      stage: job.data.stage,
      attempt: job.attemptsMade + 1,
    });
    await recordJobEnd(id, status, reason);
  }

  /** Final failure => dead-letter queue + production FAILED (resumable). */
  private async onFailed(job: Job<JobEnvelope<any>> | undefined, err: Error): Promise<void> {
    if (!job) return;
    const maxAttempts = job.opts.attempts ?? 1;
    const final = err.name === 'UnrecoverableError' || job.attemptsMade >= maxAttempts;
    if (!final) return;
    this.failed++;
    try {
      await recordDeadLetter({
        queue: this.queue,
        jobId: job.id!,
        jobName: job.name,
        data: job.data,
        error: err.message,
        attempts: job.attemptsMade,
      });
      await moveToDeadLetter(this.queue, job.id!, job.data, err.message);
      const pid = job.data.productionId;
      if (pid && !this.opts.standalone) {
        await transitionProduction(pid, 'FAILED', {
          actor: `bot:${this.botId}`,
          reason: `stage ${job.data.stage} dead-lettered`,
          error: err.message,
          stage: job.data.stage,
        }).catch((e) => console.error(`[${this.botId}] could not mark FAILED:`, e.message));
      }
      await this.publish('job.dead_lettered', { jobId: job.id, productionId: pid, error: err.message });
    } catch (e) {
      console.error(`[${this.botId}] dead-letter handling failed:`, (e as Error).message);
    }
  }
}
