"use client";
import Link from "next/link";
import { usePoll } from "@/lib/hooks";
import { ErrorNote } from "@/components/ui";
export default function ResearchPage() {
  const { data, error } = usePoll<any[]>("/api/intelligence", 5000);
  const { data: ai } = usePoll<any>("/api/ai", 8000);
  return (
    <>
      <h1 className="page-title">Research Center</h1>
      <p className="page-sub">
        Evidence, scripts and storyboards from real productions.
      </p>
      <ErrorNote error={error} />
      {ai && !ai.providers.some((p: any) => p.configured && p.enabled) && (
        <div className="card mt">
          Live AI integration blocked: no enabled provider credentials.
          Collected sources are preserved and production jobs remain pending.
        </div>
      )}
      <div className="stack mt">
        {data?.map((p) => (
          <Link className="card stack" href={`/research/${p.id}`} key={p.id}>
            <strong>
              {p.code} · {p.title}
            </strong>
            <span>
              {p.state} · {p.sources} collected sources · {p.verified_claims}{" "}
              verified claims · {p.script_versions} script versions
            </span>
          </Link>
        ))}
        {data?.length === 0 && (
          <div className="card empty">
            Approve a suitable discovered topic to start research.
          </div>
        )}
      </div>
    </>
  );
}
