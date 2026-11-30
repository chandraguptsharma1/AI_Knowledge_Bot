# Security

## Implemented (Phase 1)

| Control | Where |
|---|---|
| Passwords hashed with scrypt (random 16-byte salt, 64-byte key), constant-time compare | [apps/api/src/auth.ts](../apps/api/src/auth.ts) |
| Session: HMAC-SHA256 signed token, 7-day expiry, `HttpOnly`, `SameSite=Strict`, `Secure` when `COOKIE_SECURE=true` | auth.ts, routes/auth.ts |
| API refuses to start sessions if `SESSION_SECRET` is missing, short (<32 chars) or the placeholder | auth.ts |
| Owner bootstrap only when the users table is empty and `ADMIN_PASSWORD` is at least 10 characters | `ensureOwner()` |
| Roles: `viewer` (read), `editor` (operate bots/productions), `owner` (settings, and later publishing) | `requireRole()` |
| CSRF: every non-GET request needs an `X-TKT-Request: 1` header, which a cross-site form can't set | `requireRole()`, login route |
| Login throttle: 5 failures per IP per 15 minutes | auth.ts |
| Input validation with zod on every mutating route; 1 MB body limit | routes/* |
| Secrets live only in the server `.env`; the dashboard reaches the API through a same-origin proxy and never sees keys | next.config.mjs |
| Settings page never shows API keys (they aren't stored in the DB) | — |
| Security headers: `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy` | app.ts, next.config.mjs |
| Postgres, Redis and the API bind to 127.0.0.1 only | docker-compose.yml |
| Audit log: logins, failed logins, bot controls, setting changes, production actions, dead-letter retries | `audit_log` table |
| Human-only production states enforced in the DB layer, not only in the UI | `transitionProduction()` |
| Global production pause and publishing emergency stop | `/api/system/pause`, `/api/system/emergency-stop` |
| Service worker never caches `/api/*` | public/sw.js |
| Docker image runs as a non-root user | Dockerfile |

## Planned

| Control | Phase |
|---|---|
| AES-256-GCM encryption of YouTube OAuth tokens (`youtube_channels.encrypted_tokens`, key `TOKEN_ENCRYPTION_KEY`) | 7 |
| Approval bound to render sha256 + metadata hash + thumbnail; auto-invalidated on change (schema in place: `user_approvals`) | 6–7 |
| Signed, short-lived R2/S3 URLs for streaming | 6 |
| Prompt-injection defenses: web content passed to LLMs only as delimited data, never as instructions; outputs schema-validated; no tool or shell access for models | 2–3 |
| Storyboards are JSON validated against an allowlist schema; never executed | 3–4 |
| Asset import allowlist (license check, MIME/magic-byte validation, size limits, no executable formats) | 4 |
| Automated nightly `pg_dump` backups | 6 |
| Rate limits on all API routes | 6 |

## Operating notes

- Generate secrets with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
- Before exposing the dashboard beyond localhost, put it behind HTTPS (for example a Cloudflare Tunnel or Tailscale), set `COOKIE_SECURE=true` and `TRUST_PROXY=true`.
- Never paste credentials into chat or commit `.env`.
