import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaults, digest, type AIConfig } from "@tkt/ai-gateway";
import {
  closePool,
  getSetting,
  migrate,
  query,
  queryOne,
  setSetting,
  createProduction,
  transitionProduction,
} from "@tkt/database";
import {
  closeQueues,
  closeSharedRedis,
  enqueue,
  getQueue,
} from "@tkt/queue-sdk";
import { BOTS } from "@tkt/shared-types";
import { retrieveSource } from "../../bots/src/research/sources.js";
import { buildApp } from "../../apps/api/src/app.js";
import { signSession } from "../../apps/api/src/auth.js";
import { killAll, spawnBot, waitFor, waitForWorkers } from "./helpers.js";

const fact =
  "The archive opened in 1901 and its collection preserves written records for students and historians to study today.";
const urls = [
  "https://tkt-fixture.gov/archive",
  "https://tkt-fixture.edu/history",
];
const bots = [
  "research",
  "fact-checker",
  "story-writer",
  "hook-specialist",
  "script-critic",
  "storyboard",
] as const;
let server: Server;
let base = "";
let saved: any;
let savedAutoMedia: unknown;
let localBefore: string | undefined;
let app: Awaited<ReturnType<typeof buildApp>>;
let failCritic = false;
let holdResearch = false;
let researchRequests = 0;
let researchWorker: ChildProcess;
const ids: string[] = [];
const topicIds: string[] = [];
function reply(system: string, input: any): any {
  if (system.startsWith("Build an evidence-grounded")) {
    researchRequests++;
    return {
      topicId: input.topicId,
      storyAngle: "How archives keep the past alive",
      centralQuestion: "How do archives preserve our past?",
      claims: [
        {
          id: "archive-opened",
          text: fact,
          kind: "date",
          importance: "critical",
          evidence: input.sources.map((s: any) => ({
            sourceId: s.id,
            excerpt: fact,
            stance: "supports",
          })),
        },
      ],
      contextClaimIds: ["archive-opened"],
      peopleClaimIds: [],
      datesAndLocationsClaimIds: ["archive-opened"],
      eventClaimIds: [],
      detailClaimIds: [],
      narrativeTwists: [],
      contradictions: [],
      uncertainties: [],
      visualScenes: ["A timeline showing the archive opening"],
      requiredAssets: ["visual.timeline"],
    };
  }
  if (system.startsWith("Independently compare"))
    return {
      claims: input.dossier.claims.map((c: any) => ({
        claimId: c.id,
        status: "VERIFIED",
        reason:
          "Both independently collected institutional documents include the exact sentence.",
        evidence: input.sources.map((s: any) => ({
          sourceId: s.id,
          excerpt: fact,
          stance: "supports",
        })),
      })),
    };
  if (system.startsWith("Write original"))
    return {
      title: "Fixture archive story",
      segments: [1, 2, 3].map((n) => ({
        id: `segment-${n}`,
        text: Array(4).fill(fact).join(" "),
        claimIds: ["archive-opened"],
      })),
    };
  if (system.startsWith("Generate one"))
    return {
      candidates: [
        {
          text: fact,
          claimIds: ["archive-opened"],
          curiosity: 6,
          clarity: 9,
          engagement: 6,
          visualPotential: 7,
          reason: "Accurate archive opening hook for this fixture",
        },
      ],
    };
  if (system.startsWith("Critique the exact"))
    return {
      factualConsistency: !failCritic,
      criticalIssues: failCritic
        ? ["Fixture forces a critical factual issue"]
        : [],
      suggestions: [],
      dimensions: {
        clarity: 8,
        opening: 7,
        audience: 7,
        pacing: 8,
        originality: 6,
        english: 8,
        education: 8,
        visuals: 8,
        ending: 7,
      },
    };
  if (system.startsWith("Convert the approved"))
    return {
      schemaVersion: "1.0",
      scenes: input.segments.map((s: any, i: number) => ({
        id: `scene-${i + 1}`,
        segmentIds: [s.id],
        durationSeconds: input.estimatedSeconds / 3,
        description: "A lightweight view of archival records",
        assets: ["visual.timeline"],
        actions: [],
        environment: "background.layers",
        camera: "camera.static",
      })),
    };
  throw new Error("Unexpected fixture prompt");
}
async function fixtureProduction(label: string) {
  const topic = await queryOne(
    `INSERT INTO topics(title,normalized_key,fingerprint,status,total_score,source_urls) VALUES($1,$2,'{}','in_production',90,$3) RETURNING id`,
    [`TEST: intelligence ${label}`, `test-intelligence-${randomUUID()}`, urls],
  );
  topicIds.push(topic!.id);
  const p = await createProduction(
    { title: `TEST: intelligence ${label}`, topicId: topic!.id },
    "test",
  );
  ids.push(p.id);
  await transitionProduction(p.id, "SCORED", { actor: "test" });
  for (const [i, url] of urls.entries())
    await retrieveSource(p.id, url, undefined, async () => ({
      url,
      type: "text/html",
      text: `<title>Institutional archive ${i}</title><article>${fact} ${i === 0 ? "Original archival catalogue." : "Independent university description."}</article>`,
    }));
  return p;
}
beforeAll(async () => {
  await migrate(() => {});
  saved = await getSetting("ai.config", defaults);
  savedAutoMedia = await getSetting("pipeline.auto_media_from_storyboard", null);
  await setSetting("pipeline.auto_media_from_storyboard", false, "test");
  localBefore = process.env.AI_LOCAL_BASE_URL;
  server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const input = JSON.parse(body.messages[1].content);
    const system = body.messages[0].content;
    try {
      const result = reply(system, input);
      if (holdResearch && system.startsWith("Build an evidence-grounded"))
        await new Promise((ok) => setTimeout(ok, 12000));
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(result) } }],
          usage: { prompt_tokens: 100, completion_tokens: 100 },
        }),
      );
    } catch {
      res.writeHead(500).end("{}");
    }
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.AI_LOCAL_BASE_URL = base;
  const config: AIConfig = {
    ...defaults,
    providers: [{ id: "local", enabled: true }],
    models: [
      {
        key: "fixture",
        model: "fixture",
        provider: "local",
        inputUsdPerMillion: 0,
        outputUsdPerMillion: 0,
        maxInputTokens: 100000,
        maxOutputTokens: 5000,
        maxRequestUsd: 0,
        jsonMode: "json_object",
        tokenParameter: "max_tokens",
      },
    ],
    assignments: {
      default: { model: "fixture", fallbacks: [], allowedProviders: ["local"] },
    },
    dailyUsd: 100,
    monthlyUsd: 100,
    productionUsd: 10,
    retries: 0,
  };
  await setSetting("ai.config", config, "test");
  for (const bot of bots) {
    await getQueue(BOTS[bot].queue).resume();
    const child = spawnBot(bot, { AI_LOCAL_BASE_URL: base });
    if (bot === "research") researchWorker = child;
  }
  await Promise.all(bots.map((bot) => waitForWorkers(1, bot)));
  app = await buildApp();
});
afterAll(async () => {
  await killAll();
  for (const bot of bots) {
    const q = getQueue(BOTS[bot].queue);
    for (const job of await q.getJobs(
      ["completed", "failed", "waiting", "delayed", "prioritized"],
      0,
      2000,
    ))
      if (ids.includes(job.data.productionId))
        await job.remove().catch(() => {});
  }
  if (ids.length) {
    await query("DELETE FROM ai_requests WHERE production_id=ANY($1::uuid[])", [
      ids,
    ]);
    await query("DELETE FROM productions WHERE id=ANY($1::uuid[])", [ids]);
  }
  if (topicIds.length)
    await query("DELETE FROM topics WHERE id=ANY($1::uuid[])", [topicIds]);
  await query("DELETE FROM source_cache WHERE url=ANY($1::text[])", [urls]);
  await query("DELETE FROM ai_cache WHERE provider='local'");
  await query("DELETE FROM ai_provider_health WHERE provider='local'");
  await setSetting("ai.config", saved, "test");
  if (savedAutoMedia !== null)
    await setSetting("pipeline.auto_media_from_storyboard", savedAutoMedia, "test");
  if (localBefore === undefined) delete process.env.AI_LOCAL_BASE_URL;
  else process.env.AI_LOCAL_BASE_URL = localBefore;
  await app?.close();
  server.closeAllConnections();
  await new Promise<void>((ok) => server.close(() => ok()));
  await closeQueues();
  await closeSharedRedis();
  await closePool();
}, 60000);
describe("intelligence workers on persistent infrastructure", () => {
  it("persists collected evidence, source cache and content deduplication", async () => {
    const p = await fixtureProduction("sources");
    const again = await retrieveSource(p.id, urls[0]!, undefined, async () => {
      throw new Error("cache must prevent download");
    });
    expect(again?.content).toContain(fact);
    const duplicate = await retrieveSource(
      p.id,
      "https://tkt-fixture.gov/duplicate",
      undefined,
      async () => ({
        url: "https://tkt-fixture.gov/duplicate",
        type: "text/html",
        text: `<title>Duplicate</title><article>${fact} Original archival catalogue.</article>`,
      }),
    );
    expect(duplicate!.id).toBe(again!.id);
    expect(
      await query("SELECT * FROM research_sources WHERE production_id=$1", [
        p.id,
      ]),
    ).toHaveLength(2);
  });
  it("runs three productions concurrently through all six actual worker processes", async () => {
    const productions = await Promise.all(
      ["a", "b", "c"].map(fixtureProduction),
    );
    await Promise.all(
      productions.map((p) =>
        enqueue(BOTS.research.queue, {
          productionId: p.id,
          stage: "research",
          payload: {},
          requestedBy: "test",
        }),
      ),
    );
    await waitFor(async () => {
      const rows = await query(
        "SELECT * FROM storyboards WHERE production_id=ANY($1::uuid[])",
        [productions.map((p) => p.id)],
      );
      return rows.length === 3 ? rows : undefined;
    }, 45000);
    for (const p of productions) {
      const claims = await query(
        "SELECT * FROM verified_claims WHERE production_id=$1",
        [p.id],
      );
      expect(claims[0]!.verification_status).toBe("VERIFIED");
      expect(
        await query("SELECT * FROM claim_evidence WHERE claim_id=$1", [
          claims[0]!.id,
        ]),
      ).toHaveLength(2);
      const v = await queryOne(
        "SELECT v.*,s.approved_version_id FROM script_versions v JOIN story_scripts s ON s.id=v.script_id WHERE s.production_id=$1",
        [p.id],
      );
      expect(v!.approved_version_id).toBe(v!.id);
      expect(v!.critic_report.independentProviderReview).toBe(false);
      expect(v!.hook_candidates).toHaveLength(1);
      const board = await queryOne(
        "SELECT * FROM storyboards WHERE production_id=$1",
        [p.id],
      );
      expect(board!.document.renderReady).toBe(false);
      expect(board!.valid).toBe(true);
      expect(
        await query(
          "SELECT * FROM stage_checkpoints WHERE production_id=$1 AND status='completed'",
          [p.id],
        ),
      ).toHaveLength(6);
    }
  });
  it("limits automated revisions to two and preserves three script versions", async () => {
    failCritic = true;
    await query("DELETE FROM ai_cache WHERE provider='local'");
    const p = await fixtureProduction("revision");
    await enqueue(BOTS.research.queue, {
      productionId: p.id,
      stage: "research",
      payload: {},
      requestedBy: "test",
    });
    await waitFor(async () => {
      const row = await queryOne("SELECT state FROM productions WHERE id=$1", [
        p.id,
      ]);
      if (row?.state === "FAILED") throw new Error("revision pipeline failed");
      return row?.state === "NEEDS_MANUAL_REVIEW";
    }, 45000);
    const s = await queryOne(
      "SELECT * FROM story_scripts WHERE production_id=$1",
      [p.id],
    );
    expect(s!.revision_cycles).toBe(2);
    expect(
      await query("SELECT * FROM script_versions WHERE script_id=$1", [s!.id]),
    ).toHaveLength(3);
    expect(s!.approved_version_id).toBeNull();
    failCritic = false;
  });
  it("replays completed research without another provider request or dossier version", async () => {
    const pid = ids[1]!;
    const cp = await queryOne(
      "SELECT input_hash FROM stage_checkpoints WHERE production_id=$1 AND stage='research'",
      [pid],
    );
    const before = researchRequests;
    await enqueue(
      BOTS.research.queue,
      {
        productionId: pid,
        stage: "research",
        inputHash: cp!.input_hash,
        payload: {},
        requestedBy: "test",
      },
      { jobId: `replay-${randomUUID()}` },
    );
    await waitFor(async () => {
      const r = await queryOne(
        "SELECT count(*)::int n FROM job_runs WHERE production_id=$1 AND status='skipped'",
        [pid],
      );
      return r!.n > 0;
    });
    expect(researchRequests).toBe(before);
    expect(
      await query("SELECT * FROM research_documents WHERE production_id=$1", [
        pid,
      ]),
    ).toHaveLength(1);
  });
  it("recovers a crashed research process and commits its dossier once", async () => {
    await query("DELETE FROM ai_cache WHERE provider='local'");
    const p = await fixtureProduction("crash");
    holdResearch = true;
    const before = researchRequests;
    await enqueue(BOTS.research.queue, {
      productionId: p.id,
      stage: "research",
      payload: {},
      requestedBy: "test",
    });
    await waitFor(async () => researchRequests > before);
    holdResearch = false;
    const oldPid = researchWorker.pid!;
    researchWorker.kill("SIGKILL");
    researchWorker = spawnBot("research", { AI_LOCAL_BASE_URL: base });
    await waitForWorkers(1, "research", [oldPid]);
    await waitFor(async () => {
      const r = await queryOne(
        "SELECT id FROM storyboards WHERE production_id=$1",
        [p.id],
      );
      return r;
    }, 30000);
    expect(
      await query("SELECT * FROM research_documents WHERE production_id=$1", [
        p.id,
      ]),
    ).toHaveLength(1);
    expect(
      await query(
        "SELECT * FROM ai_requests WHERE production_id=$1 AND bot_id='research' AND status='success'",
        [p.id],
      ),
    ).toHaveLength(1);
  });
  it("saves manual script versions, invalidates approval and requires fresh review", async () => {
    const pid = ids[1]!;
    await getQueue(BOTS["hook-specialist"].queue).pause();
    const v = await queryOne(
      "SELECT v.* FROM script_versions v JOIN story_scripts s ON s.id=v.script_id WHERE s.production_id=$1 ORDER BY version DESC LIMIT 1",
      [pid],
    );
    const owner = `tkt_session=${signSession({ id: randomUUID(), email: "test@example.org", role: "owner" })}`;
    const r = await app.inject({
      method: "PUT",
      url: `/api/intelligence/${pid}/script`,
      headers: { cookie: owner, "x-tkt-request": "1" },
      payload: {
        expectedVersionId: v!.id,
        script: { title: "Manual fixture edit", segments: v!.segments },
      },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().version.version).toBe(2);
    expect(
      (await queryOne(
        "SELECT approved_version_id FROM story_scripts WHERE production_id=$1",
        [pid],
      ))!.approved_version_id,
    ).toBeNull();
    expect(
      (await queryOne(
        "SELECT valid FROM storyboards WHERE production_id=$1 ORDER BY version DESC LIMIT 1",
        [pid],
      ))!.valid,
    ).toBe(false);
    const stale = await app.inject({
      method: "PUT",
      url: `/api/intelligence/${pid}/script`,
      headers: { cookie: owner, "x-tkt-request": "1" },
      payload: {
        expectedVersionId: v!.id,
        script: { title: "Stale fixture edit", segments: v!.segments },
      },
    });
    expect(stale.statusCode).toBe(409);
    await getQueue(BOTS["hook-specialist"].queue).resume();
    await waitFor(async () => {
      const r = await queryOne(
        "SELECT count(*)::int n FROM storyboards WHERE production_id=$1",
        [pid],
      );
      return r!.n === 2;
    });
  });
  it("retains AI jobs safely while paused without stopping discovery", async () => {
    const c = await getSetting<AIConfig>("ai.config", defaults);
    await setSetting("ai.config", { ...c, paused: true }, "test");
    const p = await fixtureProduction("paused");
    const { jobId } = await enqueue(BOTS.research.queue, {
      productionId: p.id,
      stage: "research",
      payload: {},
      requestedBy: "test",
    });
    await waitFor(
      async () =>
        (await (
          await getQueue(BOTS.research.queue).getJob(jobId)
        )?.getState()) === "delayed",
    );
    expect(
      (await queryOne("SELECT state FROM productions WHERE id=$1", [p.id]))!
        .state,
    ).toBe("RESEARCHING");
    expect(
      (await getQueue(BOTS.research.queue).getJob(jobId))!.attemptsMade,
    ).toBe(0);
    await setSetting("ai.config", c, "test");
  });
  it("enforces dashboard roles and never returns deployment credentials", async () => {
    expect((await app.inject({ url: "/api/ai" })).statusCode).toBe(401);
    const viewer = `tkt_session=${signSession({ id: randomUUID(), email: "test@example.org", role: "viewer" })}`;
    const r = await app.inject({ url: "/api/ai", headers: { cookie: viewer } });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain(base);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: "/api/ai/config",
          headers: { cookie: viewer, "x-tkt-request": "1" },
          payload: defaults,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/intelligence/${ids[0]}/retry`,
          headers: { cookie: viewer, "x-tkt-request": "1" },
          payload: { stage: "research" },
        })
      ).statusCode,
    ).toBe(403);
  });
});
