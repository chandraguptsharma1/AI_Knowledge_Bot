"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { usePoll } from "@/lib/hooks";
import { ErrorNote } from "@/components/ui";
const bots = [
  "default",
  "topic-intelligence",
  "research",
  "fact-checker",
  "story-writer",
  "hook-specialist",
  "script-critic",
  "storyboard",
];
export default function AIPage() {
  const { data, error, reload } = usePoll<any>("/api/ai", 8000);
  const [draft, setDraft] = useState<any>();
  const [message, setMessage] = useState("");
  const [models, setModels] = useState<Record<string, string[]>>({});
  const [registry, setRegistry] = useState("");
  const [owner, setOwner] = useState(false);
  useEffect(() => {
    api("/api/auth/me")
      .then((r) => setOwner(r.user.role === "owner"))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (data && !draft) {
      setDraft(data.config);
      setRegistry(JSON.stringify(data.config.models, null, 2));
    }
  }, [data, draft]);
  async function save(c = draft) {
    try {
      await api("/api/ai/config", { method: "PUT", body: c });
      setMessage("Configuration saved");
      await reload();
      return true;
    } catch (e) {
      setMessage((e as Error).message);
      return false;
    }
  }
  async function test(id: string) {
    try {
      const r = await api(`/api/ai/${id}/test`, { method: "POST" });
      setModels((m) => ({ ...m, [id]: r.models }));
      setMessage(`${id}: ${r.status}`);
      await reload();
    } catch (e) {
      setMessage((e as Error).message);
    }
  }
  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">AI Configuration</h1>
          <p className="page-sub">
            Server-side providers, explicit model assignments and spending
            limits.
          </p>
        </div>
      </div>
      <ErrorNote error={error} />
      {message && <p role="status">{message}</p>}
      {data && draft && (
        <>
          <div className="card stack">
            <div className="row between wrap">
              <strong>
                {data.config.paused
                  ? "AI production paused"
                  : "AI production enabled"}
              </strong>
              <button
                className="btn"
                disabled={!owner}
                onClick={() => {
                  const c = { ...draft, paused: !data.config.paused };
                  setDraft(c);
                  void save(c);
                }}
              >
                {data.config.paused ? "Resume AI" : "Pause AI"}
              </button>
            </div>
            <p className="muted">
              Independent multi-provider review:{" "}
              {data.independentProviderReviewAvailable
                ? "available by configuration"
                : "unavailable"}
              . Connection tests list models; they do not validate generation
              quality.
            </p>
            <div className="row wrap">
              <span>
                Daily remaining: $
                {Number(data.budgets.dailyRemaining).toFixed(4)}
              </span>
              <span>
                Monthly remaining: $
                {Number(data.budgets.monthlyRemaining).toFixed(4)}
              </span>
            </div>
            <p className="muted">
              Remaining budgets use conservative request reservations, including
              uncertain failed requests. Recorded costs below distinguish
              provider reports from configured-rate estimates.
            </p>
          </div>
          <div className="card mt stack">
            <h2>Providers</h2>
            {data.availableProviders.map((id: string) => {
              const p = data.providers.find((p: any) => p.id === id);
              const usage = data.usage.filter((u: any) => u.provider === id);
              return (
                <div
                  className="stack"
                  key={id}
                  style={{
                    borderBottom: "1px solid var(--line)",
                    paddingBottom: 12,
                  }}
                >
                  <div className="row wrap between">
                    <strong>{id}</strong>
                    <label className="switch">
                      <input
                        type="checkbox"
                        disabled={!owner}
                        checked={draft.providers.some(
                          (p: any) => p.id === id && p.enabled,
                        )}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            providers: [
                              ...draft.providers.filter(
                                (p: any) => p.id !== id,
                              ),
                              { id, enabled: e.target.checked },
                            ],
                          })
                        }
                      />{" "}
                      Enabled
                    </label>
                    <button
                      className="btn sm"
                      disabled={!owner}
                      onClick={() => test(id)}
                    >
                      Test connection
                    </button>
                  </div>
                  <div className="muted">
                    Credentials:{" "}
                    {p?.configured
                      ? "configured on server"
                      : "not configured or not registered"}{" "}
                    · Status: {p?.health?.status ?? "untested"}
                  </div>
                  {p?.health?.rate_limited_until && (
                    <div>Rate limited until {p.health.rate_limited_until}</div>
                  )}
                  {models[id]?.length > 0 && (
                    <div className="intelligence-text">
                      Available model IDs: {models[id].join(", ")}
                    </div>
                  )}
                  {usage.map((u: any) => (
                    <div key={u.model} className="intelligence-text">
                      {u.model}: {u.requests} requests · {u.failed} failed ·{" "}
                      {u.cached} cached · tokens in/out{" "}
                      {u.input_tokens ?? "unreported"}/
                      {u.output_tokens ?? "unreported"} · provider cost{" "}
                      {u.provider_reported_usd == null
                        ? "unreported"
                        : `$${u.provider_reported_usd}`}{" "}
                      · estimated{" "}
                      {u.estimated_usd == null
                        ? "unreported"
                        : `$${u.estimated_usd}`}
                    </div>
                  ))}
                </div>
              );
            })}
            <button className="btn" disabled={!owner} onClick={() => save()}>
              Save provider settings
            </button>
          </div>
          <div className="card mt stack">
            <h2>Budgets (USD)</h2>
            {[
              ["dailyUsd", "Daily"],
              ["monthlyUsd", "Monthly"],
              ["productionUsd", "Per production"],
            ].map(([key, label]) => (
              <label key={key} className="stack">
                {label}
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  disabled={!owner}
                  value={draft[key]}
                  onChange={(e) =>
                    setDraft({ ...draft, [key]: Number(e.target.value) })
                  }
                />
              </label>
            ))}
            <button className="btn" disabled={!owner} onClick={() => save()}>
              Save budgets
            </button>
          </div>
          <div className="card mt stack">
            <h2>Model registry</h2>
            <p className="muted">
              Supply model IDs, current pricing, token limits, JSON capability,
              token parameter and a conservative maximum request charge. No
              model or price is assumed. See API_SETUP.md for the schema.
            </p>
            <textarea
              aria-label="Model registry JSON"
              className="input mono intelligence-editor"
              disabled={!owner}
              value={registry}
              onChange={(e) => setRegistry(e.target.value)}
            />
            <button
              className="btn"
              disabled={!owner}
              onClick={async () => {
                try {
                  const c = { ...draft, models: JSON.parse(registry) };
                  if (await save(c)) setDraft(c);
                } catch {
                  setMessage("Invalid model registry JSON");
                }
              }}
            >
              Save model registry
            </button>
          </div>
          <div className="card mt stack">
            <h2>Assignments and fallbacks</h2>
            {bots.map((bot) => {
              const a = draft.assignments[bot];
              return (
                <div className="stack" key={bot}>
                  <label>
                    {bot}
                    <select
                      className="input"
                      disabled={!owner}
                      value={a?.model ?? ""}
                      onChange={(e) => {
                        const assignments = { ...draft.assignments };
                        if (!e.target.value) delete assignments[bot];
                        else {
                          const model = draft.models.find(
                            (m: any) => m.key === e.target.value,
                          );
                          assignments[bot] = {
                            model: model.key,
                            fallbacks: [],
                            allowedProviders: [model.provider],
                          };
                        }
                        setDraft({ ...draft, assignments });
                      }}
                    >
                      <option value="">
                        {bot === "default" ? "Unassigned" : "Use default"}
                      </option>
                      {draft.models.map((m: any) => (
                        <option key={m.key} value={m.key}>
                          {m.key} ({m.provider}/{m.model})
                        </option>
                      ))}
                    </select>
                  </label>
                  {a && (
                    <label>
                      Fallback models (explicitly permits their providers;
                      higher priced models are still blocked)
                      <select
                        className="input"
                        multiple
                        disabled={!owner}
                        value={a.fallbacks}
                        onChange={(e) => {
                          const fallbacks = Array.from(
                            e.target.selectedOptions,
                            (o) => o.value,
                          );
                          const allowedProviders = [
                            ...new Set(
                              [a.model, ...fallbacks].map(
                                (k) =>
                                  draft.models.find((m: any) => m.key === k)
                                    ?.provider,
                              ),
                            ),
                          ];
                          setDraft({
                            ...draft,
                            assignments: {
                              ...draft.assignments,
                              [bot]: { ...a, fallbacks, allowedProviders },
                            },
                          });
                        }}
                      >
                        {draft.models
                          .filter((m: any) => m.key !== a.model)
                          .map((m: any) => (
                            <option key={m.key} value={m.key}>
                              {m.key}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                </div>
              );
            })}
            <button className="btn" disabled={!owner} onClick={() => save()}>
              Save assignments
            </button>
          </div>
        </>
      )}
    </>
  );
}
