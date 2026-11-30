import { describe, expect, it } from "vitest";
import {
  normalizeUrl,
  publicAddress,
  extractDocument,
  safeDownload,
} from "../../bots/src/research/sources.js";
import {
  validateDossier,
  verifyClaims,
  validateScript,
  storyboardSchema,
  storyboardCapabilities,
  type Dossier,
} from "../../bots/src/intelligence/contracts.js";
const a = "00000000-0000-4000-8000-000000000001",
  b = "00000000-0000-4000-8000-000000000002";
const text =
  "The test archive opened in 1901 and contains carefully preserved historical records.";
const sources = [
  {
    id: a,
    domain: "museum.gov",
    content: text,
    content_hash: "a",
    source_type: "government",
  },
  {
    id: b,
    domain: "history.edu",
    content: "An independent archive. " + text,
    content_hash: "b",
    source_type: "university",
  },
];
const claim = {
  id: "c1",
  text,
  importance: "critical" as const,
  kind: "date" as const,
  evidence: [{ sourceId: a, excerpt: text, stance: "supports" as const }],
};
const dossier: Dossier = {
  topicId: a,
  storyAngle: "How archives preserve history",
  centralQuestion: "How can we preserve old records?",
  claims: [claim],
  contextClaimIds: ["c1"],
  peopleClaimIds: [],
  datesAndLocationsClaimIds: ["c1"],
  eventClaimIds: [],
  detailClaimIds: [],
  narrativeTwists: [],
  contradictions: [],
  uncertainties: [],
  visualScenes: [],
  requiredAssets: [],
};
describe("source and evidence boundaries", () => {
  it("normalizes tracking URLs and rejects credentials, ports and unsafe schemes", () => {
    expect(normalizeUrl("https://example.org/a?utm_source=x&b=2#part")).toBe(
      "https://example.org/a?b=2",
    );
    for (const u of [
      "http://example.org",
      "https://x:y@example.org",
      "file:///etc/passwd",
      "https://example.org:445",
    ])
      expect(() => normalizeUrl(u)).toThrow();
  });
  it("rejects loopback, private, metadata, mapped IPv4 and special IPv6 addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "10.0.0.1",
      "169.254.169.254",
      "192.168.1.1",
      "100.64.0.1",
      "::1",
      "::ffff:127.0.0.1",
      "fc00::1",
      "fe80::1",
      "0.0.0.0",
      "224.0.0.1",
    ])
      expect(publicAddress(ip), ip).toBe(false);
    expect(publicAddress("8.8.8.8")).toBe(true);
  });
  it("blocks private hosts before opening a connection", async () => {
    await expect(
      safeDownload("https://127.0.0.1/", {
        maxBytes: 1000,
        timeoutMs: 1000,
        allowedDomains: [],
      }),
    ).rejects.toThrow("SSRF_BLOCKED");
  });
  it("extracts metadata and discards executable markup", () => {
    const d = extractDocument({
      url: "https://example.org/a",
      type: "text/html",
      text: `<html><head><title>Archive</title><meta property="article:published_time" content="2020-01-02"></head><body><script>execute_secret()</script><article>${text.repeat(2)}</article></body></html>`,
    });
    expect(d.publishedAt).toBe("2020-01-02");
    expect(d.content).not.toContain("execute_secret");
  });
  it("rejects invented source IDs and altered excerpts", () => {
    expect(() => validateDossier(dossier, sources)).not.toThrow();
    expect(() =>
      validateDossier(
        {
          ...dossier,
          claims: [
            {
              ...claim,
              evidence: [
                {
                  sourceId: b,
                  excerpt: "Invented source quotation which does not exist",
                  stance: "supports",
                },
              ],
            },
          ],
        },
        sources,
      ),
    ).toThrow("EVIDENCE_NOT_IN_COLLECTED_SOURCE");
  });
  it("requires independent authoritative literal evidence for critical claims", () => {
    const review = {
      claims: [
        {
          claimId: "c1",
          status: "VERIFIED" as const,
          reason: "Compared source texts",
          evidence: [
            { sourceId: a, excerpt: text, stance: "supports" as const },
          ],
        },
      ],
    };
    expect(verifyClaims(dossier, review, sources)[0]!.status).toBe(
      "REQUIRES_MANUAL_REVIEW",
    );
    review.claims[0]!.evidence.push({
      sourceId: b,
      excerpt: text,
      stance: "supports",
    });
    expect(verifyClaims(dossier, review, sources)[0]!.status).toBe("VERIFIED");
  });
  it("marks unsupported and contradictory claims without allowing model consensus to approve", () => {
    const review = {
      claims: [
        {
          claimId: "c1",
          status: "VERIFIED" as const,
          reason: "No actual support exists",
          evidence: [],
        },
      ],
    };
    expect(verifyClaims(dossier, review, sources)[0]!.status).toBe(
      "UNSUPPORTED",
    );
    expect(
      verifyClaims(
        dossier,
        {
          claims: [
            {
              ...review.claims[0]!,
              evidence: [{ sourceId: b, excerpt: text, stance: "contradicts" }],
            },
          ],
        },
        sources,
      )[0]!.status,
    ).toBe("DISPUTED");
  });
  it("rejects unknown claim references, fabricated quantities and quotations in narration", () => {
    for (const segment of [
      { id: "s1", text: "An archive opened in 1902.", claimIds: ["c1"] },
      { id: "s1", text: "The archive is old.", claimIds: ["missing"] },
      { id: "s1", text: 'He said "a fabricated quotation".', claimIds: ["c1"] },
    ])
      expect(() =>
        validateScript({ title: "Test", segments: [segment] }, [claim]),
      ).toThrow();
  });
  it("validates declarative storyboards and marks every unimplemented capability", () => {
    const d = storyboardSchema.parse({
      schemaVersion: "1.0",
      scenes: [
        {
          id: "s1",
          segmentIds: ["s1"],
          durationSeconds: 10,
          description: "A simple historical archive",
          assets: ["visual.timeline"],
          actions: [],
          environment: "background.layers",
          camera: "camera.static",
        },
      ],
    });
    expect(storyboardCapabilities(d)).toMatchObject({
      renderReady: false,
      unsupported: ["visual.timeline", "background.layers", "camera.static"],
    });
    expect(() =>
      storyboardCapabilities({
        ...d,
        scenes: [{ ...d.scenes[0]!, assets: ["run.shell"] }],
      }),
    ).toThrow("UNKNOWN_CAPABILITY");
  });
});
