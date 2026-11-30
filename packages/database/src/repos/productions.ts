import {
  canTransition,
  HUMAN_ONLY_STATES,
  isProductionState,
  type ProductionState,
} from '@tkt/shared-types';
import { query, queryOne, withTransaction, type Queryable, getPool } from '../pool.js';

export interface ProductionRow {
  id: string;
  code: string;
  topic_id: string | null;
  title: string;
  format: string;
  target_duration_s: number;
  state: ProductionState;
  previous_state: ProductionState | null;
  priority: number;
  current_stage: string | null;
  last_error: string | null;
  is_fiction: boolean;
  cost_usd: number;
  budget_usd: number | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export class TransitionError extends Error {
  constructor(message: string, readonly code: 'INVALID_TRANSITION' | 'HUMAN_ONLY' | 'NOT_FOUND' | 'CONFLICT') {
    super(message);
  }
}

export async function createProduction(
  input: { title: string; topicId?: string; format?: string; targetDurationS?: number; priority?: number; isFiction?: boolean },
  actor: string,
): Promise<ProductionRow> {
  return withTransaction(async (c) => {
    const row = await queryOne<ProductionRow>(
      `INSERT INTO productions (title, topic_id, format, target_duration_s, priority, is_fiction)
       VALUES ($1,$2,COALESCE($3,'short'),COALESCE($4,75),COALESCE($5,5),COALESCE($6,false)) RETURNING *`,
      [input.title, input.topicId ?? null, input.format ?? null, input.targetDurationS ?? null, input.priority ?? null, input.isFiction ?? null],
      c,
    );
    await query(
      'INSERT INTO production_transitions (production_id, from_state, to_state, actor, reason) VALUES ($1,NULL,$2,$3,$4)',
      [row!.id, row!.state, actor, 'created'],
      c,
    );
    return row!;
  });
}

export async function getProduction(id: string, db: Queryable = getPool()): Promise<ProductionRow | undefined> {
  return queryOne<ProductionRow>('SELECT * FROM productions WHERE id = $1', [id], db);
}

export interface TransitionOptions {
  actor: string;
  reason?: string;
  /** Required for HUMAN_ONLY states — set only by authenticated API routes. */
  humanAuthorized?: boolean;
  /** Only transition if current state equals this (compare-and-set). */
  expectFrom?: ProductionState;
  error?: string | null;
  stage?: string | null;
}

/**
 * The single choke point for all production state changes.
 * Locks the row, validates against the state graph, enforces human-only
 * states, writes the audit trail — all in one transaction.
 */
export async function transitionProduction(
  id: string,
  to: ProductionState,
  opts: TransitionOptions,
  outer?: Queryable,
): Promise<ProductionRow> {
  const run = async (c: Queryable) => {
    if (!isProductionState(to)) throw new TransitionError(`Unknown state ${to}`, 'INVALID_TRANSITION');
    const cur = await queryOne<ProductionRow>('SELECT * FROM productions WHERE id = $1 FOR UPDATE', [id], c);
    if (!cur) throw new TransitionError(`Production ${id} not found`, 'NOT_FOUND');
    if (opts.expectFrom && cur.state !== opts.expectFrom) {
      throw new TransitionError(`Expected ${opts.expectFrom} but production is ${cur.state}`, 'CONFLICT');
    }
    if (cur.state === to) return cur; // idempotent
    if (HUMAN_ONLY_STATES.includes(to) && !opts.humanAuthorized) {
      throw new TransitionError(`${to} can only be set by an authenticated human`, 'HUMAN_ONLY');
    }
    if (!canTransition(cur.state, to)) {
      throw new TransitionError(`Transition ${cur.state} -> ${to} is not allowed`, 'INVALID_TRANSITION');
    }
    // Remember where we came from when entering a recoverable side state.
    const entersSide = ['PAUSED', 'FAILED', 'NEEDS_MANUAL_REVIEW'].includes(to);
    const updated = await queryOne<ProductionRow>(
      `UPDATE productions SET
         state = $2,
         previous_state = CASE WHEN $3 THEN $4 ELSE previous_state END,
         last_error = CASE WHEN $5::text IS NOT NULL THEN $5 WHEN $2 = 'FAILED' THEN last_error ELSE NULL END,
         current_stage = COALESCE($6, current_stage),
         version = version + 1,
         updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, to, entersSide, cur.state, opts.error ?? null, opts.stage ?? null],
      c,
    );
    await query(
      'INSERT INTO production_transitions (production_id, from_state, to_state, actor, reason) VALUES ($1,$2,$3,$4,$5)',
      [id, cur.state, to, opts.actor, opts.reason ?? null],
      c,
    );
    return updated!;
  };
  return outer ? run(outer) : withTransaction(run);
}

export async function listProductions(
  filter: { states?: string[]; limit?: number } = {},
  db: Queryable = getPool(),
): Promise<ProductionRow[]> {
  const params: unknown[] = [];
  let where = '';
  if (filter.states?.length) {
    params.push(filter.states);
    where = `WHERE state = ANY($${params.length})`;
  }
  params.push(Math.min(filter.limit ?? 100, 500));
  return query<ProductionRow>(
    `SELECT * FROM productions ${where} ORDER BY updated_at DESC LIMIT $${params.length}`,
    params,
    db,
  );
}

export async function productionTransitions(id: string, db: Queryable = getPool()) {
  return query('SELECT * FROM production_transitions WHERE production_id = $1 ORDER BY at, id', [id], db);
}
