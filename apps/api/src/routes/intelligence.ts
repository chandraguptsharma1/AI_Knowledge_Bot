import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  getAIConfig,
  configSchema,
  providerStatus,
  PROVIDERS,
  createAdapter,
  deployment,
  digest,
} from "@tkt/ai-gateway";
import {
  getSetting,
  query,
  queryOne,
  setSetting,
  audit,
  getProduction,
  transitionProduction,
  withTransaction,
} from "@tkt/database";
import { enqueue, getQueue } from "@tkt/queue-sdk";
import { BOTS } from "@tkt/shared-types";
import { requireRole } from "../auth.js";
import {
  scriptSchema,
  validateScript,
  CAPABILITIES,
} from "../../../../bots/src/intelligence/contracts.js";
import { persistScript } from "../../../../bots/src/intelligence/handlers.js";

const uuid = z.string().uuid();
export async function intelligenceRoutes(app: FastifyInstance) {
  app.get("/api/ai", { preHandler: requireRole("viewer") }, async () => {
    const [config, providers, usage, totals] = await Promise.all([
      getAIConfig(),
      providerStatus(),
      query(
        `SELECT provider,model,count(*)::int requests,count(*) FILTER(WHERE status='failed')::int failed,count(*) FILTER(WHERE status='cached')::int cached,sum(input_tokens) input_tokens,sum(output_tokens) output_tokens,sum(cost_usd) cost_usd,sum(cost_usd) FILTER(WHERE cost_basis='provider_reported') provider_reported_usd,sum(cost_usd) FILTER(WHERE cost_basis='configured_rate_estimate') estimated_usd,sum(reserved_usd) reserved_usd FROM ai_requests GROUP BY provider,model`,
      ),
      queryOne(
        `SELECT COALESCE(sum(reserved_usd) FILTER(WHERE created_at>=date_trunc('day',now())),0) AS day,COALESCE(sum(reserved_usd) FILTER(WHERE created_at>=date_trunc('month',now())),0) AS month FROM ai_requests`,
      ),
    ]);
    return {
      availableProviders: PROVIDERS,
      config,
      providers,
      usage,
      budgets: {
        dailyRemaining: Math.max(0, config.dailyUsd - totals!.day),
        monthlyRemaining: Math.max(0, config.monthlyUsd - totals!.month),
        dailyReserved: totals!.day,
        monthlyReserved: totals!.month,
      },
      independentProviderReviewAvailable:
        new Set(
          config.models
            .filter(
              (m) =>
                config.providers.some(
                  (p) => p.id === m.provider && p.enabled,
                ) && deployment(m.provider).configured,
            )
            .map((m) => m.provider),
        ).size > 1,
    };
  });
  app.put(
    "/api/ai/config",
    { preHandler: requireRole("owner") },
    async (req) => {
      const c = configSchema.parse(req.body);
      await setSetting("ai.config", c, `user:${req.user!.id}`);
      return { ok: true };
    },
  );
  app.post<{ Params: { provider: string } }>(
    "/api/ai/:provider/test",
    { preHandler: requireRole("owner") },
    async (req) => {
      const id = z.enum(PROVIDERS).parse(req.params.provider);
      const c = await getAIConfig();
      if (!deployment(id).configured)
        return { ok: false, status: "missing_credentials", models: [] };
      if (!c.providers.some((p) => p.id === id && p.enabled))
        return { ok: false, status: "disabled", models: [] };
      try {
        const models = await createAdapter(id).models(
          AbortSignal.timeout(c.timeoutMs),
        );
        await query(
          `INSERT INTO ai_provider_health(provider,status,checked_at,failures) VALUES($1,'connection_ok',now(),0) ON CONFLICT(provider) DO UPDATE SET status='connection_ok',checked_at=now(),failures=0,open_until=NULL`,
          [id],
        );
        await audit({
          actor: `user:${req.user!.id}`,
          action: "ai.connection_test",
          data: { provider: id, ok: true },
        });
        return { ok: true, status: "connection_ok", models };
      } catch {
        await query(
          `INSERT INTO ai_provider_health(provider,status,checked_at) VALUES($1,'connection_failed',now()) ON CONFLICT(provider) DO UPDATE SET status='connection_failed',checked_at=now()`,
          [id],
        );
        return { ok: false, status: "connection_failed", models: [] };
      }
    },
  );
  app.get(
    "/api/intelligence",
    { preHandler: requireRole("viewer") },
    async () =>
      query(
        `SELECT p.id,p.code,p.title,p.state,p.current_stage,(SELECT count(*)::int FROM research_sources r WHERE r.production_id=p.id) sources,(SELECT count(*)::int FROM verified_claims c WHERE c.production_id=p.id AND verification_status='VERIFIED') verified_claims,(SELECT count(*)::int FROM script_versions v JOIN story_scripts s ON s.id=v.script_id WHERE s.production_id=p.id) script_versions FROM productions p WHERE p.topic_id IS NOT NULL ORDER BY p.updated_at DESC LIMIT 100`,
      ),
  );
  app.get<{ Params: { id: string } }>(
    "/api/intelligence/:id",
    { preHandler: requireRole("viewer") },
    async (req, reply) => {
      const id = uuid.parse(req.params.id);
      const p = await getProduction(id);
      if (!p) return reply.code(404).send({ error: "not found" });
      const [
        dossiers,
        sources,
        claims,
        evidence,
        scripts,
        storyboards,
        artifacts,
      ] = await Promise.all([
        query(
          "SELECT * FROM research_documents WHERE production_id=$1 ORDER BY version DESC",
          [id],
        ),
        query("SELECT * FROM research_sources WHERE production_id=$1", [id]),
        query("SELECT * FROM verified_claims WHERE production_id=$1", [id]),
        query(
          "SELECT e.* FROM claim_evidence e JOIN verified_claims c ON c.id=e.claim_id WHERE c.production_id=$1",
          [id],
        ),
        query(
          "SELECT v.*,s.approved_version_id,s.revision_cycles FROM script_versions v JOIN story_scripts s ON s.id=v.script_id WHERE s.production_id=$1 ORDER BY v.version DESC",
          [id],
        ),
        query(
          "SELECT * FROM storyboards WHERE production_id=$1 ORDER BY version DESC",
          [id],
        ),
        query(
          "SELECT stage,document,created_at FROM intelligence_artifacts WHERE production_id=$1 ORDER BY created_at DESC",
          [id],
        ),
      ]);
      const config = await getAIConfig();
      const configured = config.providers.some(
        (p) => p.enabled && deployment(p.id).configured,
      );
      return {
        production: p,
        dossiers,
        sources,
        claims,
        evidence,
        scripts,
        storyboards,
        artifacts,
        capabilities: CAPABILITIES,
        aiStatus: config.paused
          ? "AI_PAUSED"
          : configured
            ? "CONFIGURED"
            : "LIVE_AI_BLOCKED_NO_CREDENTIALS",
      };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/intelligence/:id/retry",
    { preHandler: requireRole("editor") },
    async (req, reply) => {
      const id = uuid.parse(req.params.id);
      const { stage } = z
        .object({
          stage: z.enum([
            "research",
            "fact-checker",
            "story-writer",
            "hook-specialist",
            "script-critic",
            "storyboard",
          ]),
        })
        .parse(req.body);
      const p = await getProduction(id);
      if (!p) return reply.code(404).send({ error: "not found" });
      // Rewind only from explicit review/failure or the natural input state; never race active later stages.
      const allowed: Record<string, string[]> = {
        research: ["SCORED", "NEEDS_MANUAL_REVIEW", "FAILED"],
        "fact-checker": ["RESEARCHING", "NEEDS_MANUAL_REVIEW", "FAILED"],
        "story-writer": [
          "VERIFIED",
          "SCRIPT_REVIEW",
          "NEEDS_MANUAL_REVIEW",
          "FAILED",
        ],
        "hook-specialist": ["SCRIPTING", "NEEDS_MANUAL_REVIEW", "FAILED"],
        "script-critic": [
          "SCRIPTING",
          "SCRIPT_REVIEW",
          "NEEDS_MANUAL_REVIEW",
          "FAILED",
        ],
        storyboard: ["SCRIPT_APPROVED", "STORYBOARDING", "FAILED"],
      };
      if (!allowed[stage]!.includes(p.state))
        return reply
          .code(409)
          .send({ error: `cannot retry ${stage} from ${p.state}` });
      const q = getQueue(BOTS[stage].queue);
      const counts = await q.getJobCounts("active");
      const jobs = await q.getJobs(
        ["active", "waiting", "delayed", "prioritized"],
        0,
        500,
      );
      if (jobs.some((j) => j.data.productionId === id))
        return reply
          .code(409)
          .send({
            error:
              "a job for this production is already pending; resume its worker or configure AI",
          });
      const target =
        stage === "research"
          ? "SCORED"
          : stage === "fact-checker"
            ? "RESEARCHING"
            : stage === "story-writer"
              ? "VERIFIED"
              : stage === "storyboard"
                ? "SCRIPT_APPROVED"
                : "SCRIPTING";
      if (["FAILED", "NEEDS_MANUAL_REVIEW"].includes(p.state))
        await transitionProduction(id, target, {
          actor: `user:${req.user!.id}`,
          reason: `retry ${stage}`,
        });
      if (stage === "research")
        await query(
          `DELETE FROM intelligence_artifacts WHERE production_id=$1 AND stage IN ('research','verification')`,
          [id],
        );
      if (stage === "fact-checker")
        await query(
          "DELETE FROM intelligence_artifacts WHERE production_id=$1 AND stage='verification'",
          [id],
        );
      if (stage === "story-writer") {
        await query(
          `DELETE FROM intelligence_artifacts WHERE production_id=$1 AND stage IN ('writer','hooks','critic')`,
          [id],
        );
        await query(
          "UPDATE story_scripts SET revision_cycles=0, approved_version_id=NULL WHERE production_id=$1",
          [id],
        );
      }
      if (stage === "hook-specialist")
        await query(
          `DELETE FROM intelligence_artifacts WHERE production_id=$1 AND stage IN ('hooks','critic')`,
          [id],
        );
      if (stage === "script-critic")
        await query(
          "DELETE FROM intelligence_artifacts WHERE production_id=$1 AND stage='critic'",
          [id],
        );
      const result = await enqueue(BOTS[stage].queue, {
        productionId: id,
        stage,
        inputHash: digest({ retry: Date.now(), stage }),
        payload: {},
        requestedBy: `user:${req.user!.id}`,
      });
      await audit({
        actor: `user:${req.user!.id}`,
        action: "intelligence.retry",
        entityId: id,
        data: { stage, ...result },
      });
      return result;
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/intelligence/:id/approve-claims",
    { preHandler: requireRole("editor") },
    async (req, reply) => {
      const id = uuid.parse(req.params.id);
      const body = z
        .object({ claimKeys: z.array(z.string()).max(60).optional() })
        .parse(req.body ?? {});
      const p = await getProduction(id);
      if (!p) return reply.code(404).send({ error: "not found" });
      if (p.state !== "NEEDS_MANUAL_REVIEW")
        return reply
          .code(409)
          .send({ error: `production is ${p.state}, expected NEEDS_MANUAL_REVIEW` });
      const actor = `user:${req.user!.id}`;
      const approvedCount = await withTransaction(async (db) => {
        const res = body.claimKeys?.length
          ? await query(
              `UPDATE verified_claims SET status='confirmed', verification_status='VERIFIED', verified_by=$2
               WHERE production_id=$1 AND claim_key = ANY($3::text[]) AND verification_status IN ('REQUIRES_MANUAL_REVIEW','PARTIALLY_VERIFIED')
               RETURNING id`,
              [id, actor, body.claimKeys],
              db,
            )
          : await query(
              `UPDATE verified_claims SET status='confirmed', verification_status='VERIFIED', verified_by=$2
               WHERE production_id=$1 AND verification_status IN ('REQUIRES_MANUAL_REVIEW','PARTIALLY_VERIFIED')
               RETURNING id`,
              [id, actor],
              db,
            );
        const total = await queryOne<{ n: number }>(
          `SELECT count(*)::int AS n FROM verified_claims WHERE production_id=$1 AND verification_status='VERIFIED'`,
          [id],
          db,
        );
        if (!total?.n) return 0;
        await transitionProduction(
          id,
          "VERIFIED",
          { actor, reason: `human approved ${res.length} claim(s) for scripting` },
          db,
        );
        return total.n;
      });
      if (!approvedCount)
        return reply
          .code(409)
          .send({ error: "no verified or approvable claims found for this production" });
      const job = await enqueue(BOTS["story-writer"].queue, {
        productionId: id,
        stage: "story-writer",
        inputHash: digest({ approveClaims: Date.now(), id }),
        payload: {},
        requestedBy: actor,
      });
      await audit({
        actor,
        action: "intelligence.approve_claims",
        entityType: "production",
        entityId: id,
        data: { approvedCount, jobId: job.jobId },
        ip: req.ip,
      });
      return { ok: true, approvedCount, jobId: job.jobId };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/intelligence/:id/approve-script",
    { preHandler: requireRole("editor") },
    async (req, reply) => {
      const id = uuid.parse(req.params.id);
      const body = z
        .object({ versionId: uuid.optional() })
        .parse(req.body ?? {});
      const p = await getProduction(id);
      if (!p) return reply.code(404).send({ error: "not found" });
      if (
        !["NEEDS_MANUAL_REVIEW", "SCRIPT_REVIEW", "SCRIPTING"].includes(
          p.state,
        )
      )
        return reply
          .code(409)
          .send({ error: `cannot approve script from ${p.state}` });
      const actor = `user:${req.user!.id}`;
      const approved = await withTransaction(async (db) => {
        const v = body.versionId
          ? await queryOne<{ id: string; script_id: string; version: number }>(
              `SELECT v.id, v.script_id, v.version FROM script_versions v JOIN story_scripts s ON s.id=v.script_id WHERE s.production_id=$1 AND v.id=$2`,
              [id, body.versionId],
              db,
            )
          : await queryOne<{ id: string; script_id: string; version: number }>(
              `SELECT v.id, v.script_id, v.version FROM script_versions v JOIN story_scripts s ON s.id=v.script_id WHERE s.production_id=$1 ORDER BY v.version DESC LIMIT 1`,
              [id],
              db,
            );
        if (!v) return undefined;
        await query(
          "UPDATE story_scripts SET approved_version_id=$2 WHERE id=$1",
          [v.script_id, v.id],
          db,
        );
        await transitionProduction(
          id,
          "SCRIPT_APPROVED",
          { actor, reason: `human approved script v${v.version}` },
          db,
        );
        return v;
      });
      if (!approved)
        return reply.code(409).send({ error: "no script version found" });
      const job = await enqueue(BOTS.storyboard.queue, {
        productionId: id,
        stage: "storyboard",
        inputHash: digest({ approveScript: Date.now(), versionId: approved.id }),
        payload: {},
        requestedBy: actor,
      });
      await audit({
        actor,
        action: "intelligence.approve_script",
        entityType: "production",
        entityId: id,
        data: { versionId: approved.id, version: approved.version, jobId: job.jobId },
        ip: req.ip,
      });
      return { ok: true, versionId: approved.id, version: approved.version, jobId: job.jobId };
    },
  );
  app.put<{ Params: { id: string } }>(
    "/api/intelligence/:id/script",
    { preHandler: requireRole("editor") },
    async (req, reply) => {
      const id = uuid.parse(req.params.id);
      const body = z
        .object({ script: scriptSchema, expectedVersionId: uuid })
        .parse(req.body);
      const script = body.script;
      const cfg = await getSetting("story.config", {
        wordsPerMinute: 145,
        maxRevisions: 2,
      });
      const version = await withTransaction(async (db) => {
        const p = await queryOne(
          "SELECT * FROM productions WHERE id=$1 FOR UPDATE",
          [id],
          db,
        );
        if (
          !p ||
          ![
            "SCRIPTING",
            "SCRIPT_REVIEW",
            "SCRIPT_APPROVED",
            "STORYBOARDING",
            "NEEDS_MANUAL_REVIEW",
          ].includes(p.state)
        )
          return undefined;
        const latest = await queryOne(
          "SELECT v.id FROM script_versions v JOIN story_scripts s ON s.id=v.script_id WHERE s.production_id=$1 ORDER BY version DESC LIMIT 1",
          [id],
          db,
        );
        if (latest?.id !== body.expectedVersionId) return undefined;
        const claims = await query<{ id: string; text: string }>(
          "SELECT claim_key id,claim text FROM verified_claims WHERE production_id=$1 AND verification_status='VERIFIED'",
          [id],
          db,
        );
        validateScript(script, claims);
        if (["SCRIPT_APPROVED", "STORYBOARDING"].includes(p.state))
          await transitionProduction(
            id,
            "NEEDS_MANUAL_REVIEW",
            {
              actor: `user:${req.user!.id}`,
              reason: "script edited; approval invalidated",
            },
            db,
          );
        if (p.state === "SCRIPT_REVIEW")
          await transitionProduction(
            id,
            "SCRIPTING",
            { actor: `user:${req.user!.id}`, reason: "script edited" },
            db,
          );
        if (
          ["SCRIPT_APPROVED", "STORYBOARDING", "NEEDS_MANUAL_REVIEW"].includes(
            p.state,
          )
        )
          await transitionProduction(
            id,
            "SCRIPTING",
            { actor: `user:${req.user!.id}`, reason: "review edited script" },
            db,
          );
        const v = await persistScript(
          id,
          script,
          `user:${req.user!.id}`,
          cfg,
          db,
        );
        await query(
          "UPDATE story_scripts SET revision_cycles=0 WHERE production_id=$1",
          [id],
          db,
        );
        await query(
          "UPDATE storyboards SET valid=false WHERE production_id=$1",
          [id],
          db,
        );
        await audit(
          {
            actor: `user:${req.user!.id}`,
            action: "script.edit",
            entityId: id,
            data: { versionId: v!.id },
          },
          db,
        );
        return v;
      });
      if (!version)
        return reply
          .code(409)
          .send({ error: "production state or script version changed" });
      const job = await enqueue(BOTS["hook-specialist"].queue, {
        productionId: id,
        stage: "hook-specialist",
        inputHash: digest({ versionId: version.id }),
        payload: {},
        requestedBy: `user:${req.user!.id}`,
      });
      return { version, job };
    },
  );
}
