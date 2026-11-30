/**
 * Common job envelope carried by every queue message.
 * Bots receive this and load all heavy data from Postgres — queue payloads
 * stay small and contain references, never large blobs.
 */
export interface JobEnvelope<P = Record<string, unknown>> {
  /** Production (video) this job belongs to, if any. */
  productionId?: string;
  /** Stage key used for checkpointing, e.g. "research". */
  stage: string;
  /** Hash of the stage's inputs. Same inputs => same checkpoint => skipped. */
  inputHash?: string;
  /** Bot-specific parameters. */
  payload: P;
  /** Who enqueued it: 'scheduler', 'user:<id>', 'bot:<id>'. */
  requestedBy: string;
}

export interface WorkerHeartbeat {
  workerId: string;
  botId: string;
  queue: string;
  pid: number;
  hostname: string;
  status: 'starting' | 'running' | 'paused' | 'stopping' | 'stopped';
  concurrency: number;
  activeJobs: string[];
  processed: number;
  failed: number;
  memoryRssMb: number;
  cpuPercent: number;
  startedAt: string;
  lastBeatAt: string;
}
