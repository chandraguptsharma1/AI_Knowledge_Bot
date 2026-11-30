/** Collect evidence for three existing real topics. No mock AI is used here. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  query,
  queryOne,
  promoteTopic,
  closePool,
  repoRoot,
} from "../packages/database/src/index.js";
import {
  closeQueues,
  closeSharedRedis,
  enqueue,
} from "../packages/queue-sdk/src/index.js";
import {
  getAIConfig,
  deployment,
  digest,
} from "../packages/ai-gateway/src/index.js";
import { collectSources } from "../bots/src/research/sources.js";
const examples = [
  {
    match: "English mathematician Alan Turing%",
    urls: [
      "https://turingarchive.kings.cam.ac.uk/about-alan-turing",
      "https://www.computinghistory.org.uk/det/6028/In%201936",
    ],
  },
  {
    match: "Flying Scotsman became%",
    urls: [
      "https://www.nationalarchives.gov.uk/education/resources/thirties-britain/flying-scotsman/",
      "https://www.memorialfund.org.uk/projects/flying-scotsman",
    ],
  },
  {
    match: "A meteorite crashed through a roof in Sylacauga%",
    urls: [
      "https://science.nasa.gov/solar-system/meteors-meteorites/facts/",
      "https://collections.museums.ua.edu/earth-sciences-geology-collection/",
      "https://museums.ua.edu/hodges-meteorite-anniversary/",
      "https://arctos.museums.ua.edu/dashboard/specimens/ALMNH%3AGeo%3A20",
    ],
  },
];
async function main() {
  const results: unknown[] = [];
  try {
    const config = await getAIConfig();
    const available = config.providers.some(
      (p) => p.enabled && deployment(p.id).configured,
    );
    for (const example of examples) {
      const topic = await queryOne(
        "SELECT * FROM topics WHERE title LIKE $1 ORDER BY created_at LIMIT 1",
        [example.match],
      );
      if (!topic) {
        results.push({ match: example.match, status: "TOPIC_NOT_FOUND" });
        continue;
      }
      let p = await queryOne(
        "SELECT * FROM productions WHERE topic_id=$1 ORDER BY created_at LIMIT 1",
        [topic.id],
      );
      if (!p) {
        const promoted = await promoteTopic(
          topic.id,
          "validation:live-research",
        );
        p = await queryOne("SELECT * FROM productions WHERE id=$1", [
          promoted.productionId,
        ]);
      }
      // URLs were located in institutional catalogues, never invented by an LLM.
      await query(
        "UPDATE topics SET source_urls=ARRAY(SELECT DISTINCT unnest(source_urls||$2::text[])) WHERE id=$1",
        [topic.id, example.urls],
      );
      const collection = await collectSources(
        p!.id,
        topic.title,
        example.urls,
        AbortSignal.timeout(55000),
      );
      const result = {
        topicId: topic.id,
        productionId: p!.id,
        title: topic.title,
        status: available
          ? "AI_CONFIGURED_NOT_YET_LIVE_VALIDATED"
          : "LIVE_AI_BLOCKED_NO_CREDENTIALS",
        sources: collection.sources.map((s) => ({
          id: s.id,
          url: s.url,
          title: s.title,
          type: s.source_type,
          contentHash: s.content_hash,
          characters: s.content.length,
        })),
        errors: collection.errors,
        dossier: null,
        verification: null,
        narration: null,
        hooks: null,
        review: null,
        storyboard: null,
      };
      results.push(result);
      await query(
        `INSERT INTO intelligence_artifacts(production_id,stage,input_hash,document) VALUES($1,'live-source-validation',$2,$3) ON CONFLICT DO NOTHING`,
        [p!.id, digest(result.sources), JSON.stringify(result)],
      );
      // Persist a real pending job; provider absence is handled by worker delay, not success.
      await enqueue("research", {
        productionId: p!.id,
        stage: "research",
        payload: {},
        requestedBy: "validation:live-research",
      });
      console.log(
        JSON.stringify({
          productionId: p!.id,
          title: topic.title,
          sources: result.sources.length,
          status: result.status,
        }),
      );
    }
    const dir = join(repoRoot(), "output", "live-intelligence");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "results.json"),
      JSON.stringify({ at: new Date().toISOString(), results }, null, 2),
    );
  } finally {
    await closeQueues();
    await closeSharedRedis();
    await closePool();
  }
}
void main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
