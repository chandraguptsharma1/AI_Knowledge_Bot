import { z } from "zod";
import { getDomain } from "tldts";
export const evidenceSchema = z
  .object({
    sourceId: z.string().uuid(),
    excerpt: z.string().min(20).max(2500),
    stance: z.enum(["supports", "contradicts", "partial"]),
  })
  .strict();
export const claimSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/),
    text: z.string().min(10).max(1500),
    kind: z.enum([
      "name",
      "date",
      "location",
      "explanation",
      "sequence",
      "number",
      "quotation",
      "causation",
      "other",
    ]),
    importance: z.enum(["critical", "normal", "minor"]),
    evidence: z.array(evidenceSchema).min(1).max(8),
  })
  .strict();
export const dossierSchema = z
  .object({
    topicId: z.string().uuid(),
    storyAngle: z.string().min(5).max(500),
    centralQuestion: z.string().min(5).max(500),
    claims: z.array(claimSchema).min(1).max(45),
    contextClaimIds: z.array(z.string()),
    peopleClaimIds: z.array(z.string()),
    datesAndLocationsClaimIds: z.array(z.string()),
    eventClaimIds: z.array(z.string()),
    detailClaimIds: z.array(z.string()),
    narrativeTwists: z
      .array(
        z
          .object({
            idea: z.string().max(500),
            claimIds: z.array(z.string()).min(1),
          })
          .strict(),
      )
      .max(8),
    contradictions: z.array(z.string().max(1000)),
    uncertainties: z.array(z.string().max(1000)),
    visualScenes: z.array(z.string().max(500)).max(24),
    requiredAssets: z.array(z.string().max(200)).max(30),
  })
  .strict();
export type Dossier = z.infer<typeof dossierSchema>;
export const verificationSchema = z
  .object({
    claims: z
      .array(
        z
          .object({
            claimId: z.string(),
            status: z.enum([
              "VERIFIED",
              "PARTIALLY_VERIFIED",
              "DISPUTED",
              "UNSUPPORTED",
              "REQUIRES_MANUAL_REVIEW",
            ]),
            reason: z.string().min(5).max(1500),
            evidence: z.array(evidenceSchema),
          })
          .strict(),
      )
      .min(1)
      .max(30),
  })
  .strict();
export const segmentSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/),
    text: z.string().min(5).max(1800),
    claimIds: z.array(z.string()).min(1).max(12),
  })
  .strict();
export const scriptSchema = z
  .object({
    title: z.string().max(200),
    segments: z.array(segmentSchema).min(3).max(24),
  })
  .strict();
export type Script = z.infer<typeof scriptSchema>;
export const hooksSchema = z
  .object({
    candidates: z
      .array(
        z
          .object({
            text: z.string().min(10).max(250),
            claimIds: z.array(z.string()).min(1),
            curiosity: z.number().min(0).max(10),
            clarity: z.number().min(0).max(10),
            engagement: z.number().min(0).max(10),
            visualPotential: z.number().min(0).max(10),
            reason: z.string().max(500),
          })
          .strict(),
      )
      .min(1)
      .max(3),
  })
  .strict();
export const criticSchema = z
  .object({
    factualConsistency: z.boolean(),
    criticalIssues: z.array(z.string().max(1000)),
    suggestions: z.array(z.string().max(1000)),
    dimensions: z
      .object({
        clarity: z.number().min(0).max(10),
        opening: z.number().min(0).max(10),
        audience: z.number().min(0).max(10),
        pacing: z.number().min(0).max(10),
        originality: z.number().min(0).max(10),
        english: z.number().min(0).max(10),
        education: z.number().min(0).max(10),
        visuals: z.number().min(0).max(10),
        ending: z.number().min(0).max(10),
      })
      .strict(),
  })
  .strict();
export const topicAssessmentSchema = z
  .object({
    suitable: z.boolean(),
    reason: z.string().min(10).max(1500),
    angles: z.array(z.string().min(10).max(500)).max(3),
    dimensions: z
      .object({
        internationalRelevance: z.number().min(0).max(10),
        storytelling: z.number().min(0).max(10),
        novelty: z.number().min(0).max(10),
        education: z.number().min(0).max(10),
        emotion: z.number().min(0).max(10),
        visuals: z.number().min(0).max(10),
        animationFeasibility: z.number().min(0).max(10),
        misinformationRisk: z.number().min(0).max(10),
      })
      .strict(),
  })
  .strict();

// These are vocabulary contracts, not an assertion that a renderer exists.
export const CAPABILITIES = {
  "character.svg": { kind: "asset", status: "planned" },
  "background.layers": { kind: "environment", status: "planned" },
  "environment.lowpoly": { kind: "environment", status: "planned" },
  "prop.reusable": { kind: "asset", status: "planned" },
  "action.walk": { kind: "action", status: "planned" },
  "action.gesture": { kind: "action", status: "planned" },
  "action.face": { kind: "action", status: "planned" },
  "camera.pan": { kind: "camera", status: "planned" },
  "camera.push": { kind: "camera", status: "planned" },
  "camera.static": { kind: "camera", status: "planned" },
  "effect.parallax": { kind: "action", status: "planned" },
  "visual.map": { kind: "asset", status: "planned" },
  "visual.timeline": { kind: "asset", status: "planned" },
  "visual.diagram": { kind: "asset", status: "planned" },
} as const;
export const storyboardSchema = z
  .object({
    schemaVersion: z.literal("1.0"),
    scenes: z
      .array(
        z
          .object({
            id: z.string().regex(/^[A-Za-z0-9_-]{1,60}$/),
            segmentIds: z.array(z.string()).min(1),
            durationSeconds: z.number().positive().max(120),
            description: z.string().min(5).max(1000),
            assets: z.array(z.string()).max(15),
            actions: z.array(z.string()).max(10),
            environment: z.string(),
            camera: z.string(),
          })
          .strict(),
      )
      .min(1)
      .max(30),
  })
  .strict();
export type Source = {
  id: string;
  content: string;
  domain: string;
  content_hash: string;
  source_type: string;
  publisher?: string;
};
const normalized = (s: string) => s.replace(/\s+/g, " ").trim();
export function validateEvidence(
  e: z.infer<typeof evidenceSchema>,
  sources: Source[],
) {
  const s = sources.find((s) => s.id === e.sourceId);
  if (!s || !normalized(s.content).includes(normalized(e.excerpt)))
    throw new Error("EVIDENCE_NOT_IN_COLLECTED_SOURCE");
}
const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/**
 * Models often paraphrase or splice excerpts instead of copying them verbatim.
 * Snap each non-verbatim excerpt to the best-matching real passage of its
 * source (>=60% token overlap); drop evidence that cannot be matched, then
 * drop claims left without evidence. The strict validator still runs after.
 */
export function makeSnapper(sources: Source[]) {
  const bySource = new Map(
    sources.map((s) => {
      const text = normalized(s.content);
      const spans: { start: number; end: number; tokens: Set<string> }[] = [];
      const re = /[^.!?]+[.!?]+["'”’)]*\s*|[^.!?]+$/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        const t = m[0].trim();
        if (t.length > 8)
          spans.push({ start: m.index, end: m.index + m[0].trimEnd().length, tokens: new Set(words(t)) });
      }
      return [s.id, { text, spans }] as const;
    }),
  );
  const snap = (sourceId: string, excerpt: string): string | undefined => {
    const src = bySource.get(sourceId);
    if (!src) return undefined;
    if (src.text.includes(normalized(excerpt))) return normalized(excerpt);
    const want = new Set(words(excerpt));
    if (want.size < 4) return undefined;
    let best: { score: number; text: string } | undefined;
    for (let i = 0; i < src.spans.length; i++) {
      for (let w = 1; w <= 2 && i + w <= src.spans.length; w++) {
        const a = src.spans[i]!, b = src.spans[i + w - 1]!;
        const tokens = w === 1 ? a.tokens : new Set([...a.tokens, ...b.tokens]);
        let hit = 0;
        for (const t of want) if (tokens.has(t)) hit++;
        const score = hit / want.size;
        const text = src.text.slice(a.start, b.end);
        if (text.length >= 20 && text.length <= 2500 && (!best || score > best.score)) best = { score, text };
      }
    }
    return best && best.score >= 0.6 ? best.text : undefined;
  };
  return snap;
}
export function snapEvidenceToSources(d: Dossier, sources: Source[]): Dossier {
  const snap = makeSnapper(sources);
  const claims = d.claims
    .map((c) => ({
      ...c,
      evidence: c.evidence.flatMap((e) => {
        const excerpt = snap(e.sourceId, e.excerpt);
        return excerpt ? [{ ...e, excerpt }] : [];
      }),
    }))
    .filter((c) => c.evidence.length > 0);
  const keep = new Set(claims.map((c) => c.id));
  const ids = (a: string[]) => a.filter((id) => keep.has(id));
  return {
    ...d,
    claims,
    contextClaimIds: ids(d.contextClaimIds),
    peopleClaimIds: ids(d.peopleClaimIds),
    datesAndLocationsClaimIds: ids(d.datesAndLocationsClaimIds),
    eventClaimIds: ids(d.eventClaimIds),
    detailClaimIds: ids(d.detailClaimIds),
    narrativeTwists: d.narrativeTwists
      .map((t) => ({ ...t, claimIds: ids(t.claimIds) }))
      .filter((t) => t.claimIds.length > 0),
  };
}
export function validateDossier(d: Dossier, sources: Source[]) {
  if (new Set(d.claims.map((c) => c.id)).size !== d.claims.length)
    throw new Error("DUPLICATE_CLAIM_ID");
  for (const c of d.claims)
    for (const e of c.evidence) validateEvidence(e, sources);
  const refs = [
    ...d.contextClaimIds,
    ...d.peopleClaimIds,
    ...d.datesAndLocationsClaimIds,
    ...d.eventClaimIds,
    ...d.detailClaimIds,
    ...d.narrativeTwists.flatMap((t) => t.claimIds),
  ];
  if (refs.some((id) => !d.claims.some((c) => c.id === id)))
    throw new Error("UNKNOWN_CLAIM_REFERENCE");
}
export function verifyClaims(
  d: Dossier,
  review: z.infer<typeof verificationSchema>,
  sources: Source[],
) {
  if (
    review.claims.length !== d.claims.length ||
    new Set(review.claims.map((c) => c.claimId)).size !== d.claims.length ||
    review.claims.some((c) => !d.claims.some((x) => x.id === c.claimId))
  )
    throw new Error("INCOMPLETE_VERIFICATION");
  const snap = makeSnapper(sources);
  return d.claims.map((c) => {
    const r = review.claims.find((r) => r.claimId === c.id)!;
    r.evidence = r.evidence.flatMap((e) => {
      const excerpt = snap(e.sourceId, e.excerpt);
      return excerpt ? [{ ...e, excerpt }] : [];
    });
    for (const e of r.evidence) validateEvidence(e, sources);
    let status = r.status;
    const supports = r.evidence.filter((e) => e.stance === "supports");
    const supporting = supports.map(
      (e) => sources.find((s) => s.id === e.sourceId)!,
    );
    const origins = new Set(
      supporting.map((s) => getDomain(s.domain) ?? s.domain),
    );
    const hashes = new Set(supporting.map((s) => s.content_hash));
    const authoritative = supporting.some((s) =>
      [
        "government",
        "university",
        "museum",
        "archive",
        "scientific",
        "primary",
        "paper",
        "publication",
      ].includes(s.source_type),
    );
    const nonEncyclopediaMulti =
      origins.size >= 2 &&
      hashes.size >= 2 &&
      supporting.some((s) => s.source_type !== "encyclopedia");
    // Semantic model judgement is only advisory. Auto approval requires the collected
    // excerpt to literally contain the claim; paraphrased claims need manual review.
    const literal = supports.some((e) =>
      normalized(e.excerpt).includes(normalized(c.text)),
    );
    if (
      r.evidence.some((e) => e.stance === "contradicts") ||
      c.evidence.some((e) => e.stance === "contradicts")
    )
      status = "DISPUTED";
    else if (!supports.length) status = "UNSUPPORTED";
    else if (
      status === "VERIFIED" &&
      (!literal ||
        (!authoritative && !nonEncyclopediaMulti) ||
        (c.importance === "critical" && (origins.size < 2 || hashes.size < 2)))
    )
      status = "REQUIRES_MANUAL_REVIEW";
    return { ...c, status, reason: r.reason, verificationEvidence: r.evidence };
  });
}
export function validateScript(
  s: Script,
  claims: { id: string; text: string }[],
) {
  if (new Set(s.segments.map((s) => s.id)).size !== s.segments.length)
    throw new Error("DUPLICATE_SEGMENT_ID");
  for (const segment of s.segments) {
    const selected = segment.claimIds.map((id) =>
      claims.find((c) => c.id === id),
    );
    if (selected.some((c) => !c))
      throw new Error("UNVERIFIED_SCRIPT_REFERENCE");
    const evidence = selected.map((c) => c!.text).join(" ");
    const numbers = segment.text.match(/\b\d[\d,.]*(?:%|\b)/g) ?? [];
    if (numbers.some((n) => !evidence.includes(n)))
      throw new Error("UNSUPPORTED_SCRIPT_NUMBER");
    for (const match of segment.text.matchAll(/[“"]([^”"]{3,})[”"]/g))
      if (!evidence.includes(match[1]!))
        throw new Error("UNSUPPORTED_SCRIPT_QUOTATION");
    if (segment.claimIds.some((id) => segment.text.includes(id)))
      throw new Error("INTERNAL_ID_IN_NARRATION");
  }
}
export function storyboardCapabilities(d: z.infer<typeof storyboardSchema>) {
  const requested = [
    ...new Set(
      d.scenes.flatMap((s) => [
        ...s.assets,
        ...s.actions,
        s.environment,
        s.camera,
      ]),
    ),
  ];
  const unknown = requested.filter((k) => !(k in CAPABILITIES));
  if (unknown.length)
    throw new Error(`UNKNOWN_CAPABILITY: ${unknown.join(",")}`);
  for (const s of d.scenes) {
    for (const k of s.assets)
      if (CAPABILITIES[k as keyof typeof CAPABILITIES].kind !== "asset")
        throw new Error("INVALID_ASSET_CAPABILITY");
    for (const k of s.actions)
      if (CAPABILITIES[k as keyof typeof CAPABILITIES].kind !== "action")
        throw new Error("INVALID_ACTION_CAPABILITY");
    if (
      CAPABILITIES[s.environment as keyof typeof CAPABILITIES].kind !==
        "environment" ||
      CAPABILITIES[s.camera as keyof typeof CAPABILITIES].kind !== "camera"
    )
      throw new Error("INVALID_SCENE_CAPABILITY");
  }
  return {
    renderReady: false,
    unsupported: requested.filter(
      (k) => CAPABILITIES[k as keyof typeof CAPABILITIES].status === "planned",
    ),
  };
}
export function narrationDuration(s: Script, wpm: number) {
  return (
    (s.segments.reduce((n, s) => n + s.text.trim().split(/\s+/).length, 0) /
      wpm) *
    60
  );
}
