# Deployment

## Local development (verified on Windows 11, Node 20.20, Docker 29.5)

```bash
cp .env.example .env     # set SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm install
npm run infra:up         # postgres + redis containers
npm run db:migrate
npm run api              # :4410
npm run bots:all         # supervisor
npm run dashboard        # :3410 (next dev)
```

Production-mode dashboard: `npm run build -w @tkt/dashboard && npx next start -p 3410` from `apps/dashboard`.

### Ports

| Service | Host port | Bind |
|---|---|---|
| Postgres | 15432 | 127.0.0.1 |
| Redis | 16379 | 127.0.0.1 |
| API | 4410 | 127.0.0.1 |
| Dashboard | 3410 | localhost |

On Windows, check reserved ranges before changing ports: `netsh interface ipv4 show excludedportrange protocol=tcp`.

## Docker Compose (full stack)

```bash
docker compose --profile app up -d --build
docker compose ps
docker compose logs -f bot-diagnostics
```

- One image (`tkt-app`), with a different command per service.
- Each bot is its own container with `restart: unless-stopped`, so Docker replaces the supervisor.
- `stop_grace_period: 60s` lets running jobs finish on shutdown.
- Data persists in the `tkt-pg` and `tkt-redis` volumes, and the `./output` bind mount.
- Add a new bot by copying the `bot-diagnostics` service and changing the bot id in `command`.

## Mobile access

The PWA needs HTTPS to install on a phone (except on `localhost`). Recommended options:

1. **Tailscale** (private): install it on the server and the phone, then run `next start -H 0.0.0.0` and open `http://<tailscale-ip>:3410`. Use `tailscale serve` for HTTPS.
2. **Cloudflare Tunnel** (public URL behind Cloudflare Access): `cloudflared tunnel --url http://localhost:3410`.

In both cases set `COOKIE_SECURE=true` (HTTPS) in `.env`, and `TRUST_PROXY=true` if a proxy sits in front of the API.

## Backups (manual until Phase 6)

```bash
docker compose exec postgres pg_dump -U tkt -Fc tkt > backup-$(date +%F).dump
docker compose exec -T postgres pg_restore -U tkt -d tkt --clean < backup.dump
```
