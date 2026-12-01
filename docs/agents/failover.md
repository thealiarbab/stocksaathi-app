# Failover infrastructure (not deployed)

Notes for coding agents. If this file and the code disagree, the code wins: fix this file.

Read before touching: `edge/front-door/`, `api-backup/`, or when adding an `api/` handler.

## Failover infrastructure

**NOT DEPLOYED — this section describes intent, not production.** Verified
2026-09-14: `stocksaathi.co.in` resolves straight to Vercel (`Server: Vercel`,
`X-Vercel-Id: bom1::...`, no `cf-ray`), the Worker's KV id is still a
placeholder, and the deploy secrets (`CLOUDFLARE_API_TOKEN`,
`CLOUDFLARE_ACCOUNT_ID`, `FLY_API_TOKEN`) are absent. Deploying it is a
production cutover of the entire serving path, not a config tweak.

The intended design: primary serving path Cloudflare Worker (`edge/front-door/`) → Vercel. On Vercel 5xx / timeout / network error, the Worker falls back to:
- **Cloudflare Pages** (`stocksaathi.pages.dev`) for static assets
- **Fly.io** (`stocksaathi-backup.fly.dev`) for `/api/*.py`
- **Inline in the Worker** for `/api/chat` + `/api/ai` (Vercel's edge JS is imported directly)

### Adding a new `/api/<name>.py` handler

1. Create `api/<name>.py` as usual (BaseHTTPRequestHandler subclass, `class handler`).
2. Register it in `api-backup/main.py`'s `_ROUTES` dict: `"/api/<name>": "<name>",`.
3. The parity test (`api-backup/tests/test_route_parity.py`) fails CI if you skip step 2.

### Adding a new `/api/<name>.js` Edge function

1. Create `api/<name>.js` with `export const config = { runtime: "edge" }` and a default-exported `handler(req)`.
2. Import it in `edge/front-door/src/index.js`, add its path to `INLINE_EDGE_PATHS`, and route it in `serveBackup`.
3. Env vars are read via `globalThis.process.env.X` — the Worker installs that shim per-request.

### Testing failover

- **Laptop test:** `curl -H "X-Force-Backup: 1" https://stocksaathi.co.in/api/health` — expect `"runtime":"fly"`. Requires your IP in the Worker's `TEST_IP_ALLOWLIST` secret.
- **CI health-gate:** `.github/workflows/backup-deploy.yml` fails the deploy if either Vercel `/api/health` or Fly `/api/health` is unhealthy.
- **Never simulate by killing Vercel.** Use the header switch.

### Cache coherency

`sw.js` caches hashed `/assets/` files forever and the rest per build id. Pages would need the same `node build/bundle.mjs` build step as Vercel, or it serves the unbundled source (which also works).

