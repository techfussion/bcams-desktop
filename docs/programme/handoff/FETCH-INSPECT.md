# FETCH-INSPECT: Root Cause Investigation of "Unable to Fetch"

## 1. Backend Configuration
- **Port:** `3000` (`bcams-be/src/common/config/env.validation.ts#L26` default, `bcams-be/.env#L3`, `bcams-be/docker-compose.yml#L31` [read]).
- **Health Path:** `GET /health` (liveness), `GET /health/ready` (readiness with DB check) (`bcams-be/src/modules/health/health.controller.ts#L11-L22` [read]).
- **CORS Origins:**
  - Config schema default: `'http://localhost:5173,http://localhost:3000,app://app'` (`bcams-be/src/common/config/env.validation.ts#L34` [read]).
  - Host environment (`.env`): `CORS_ORIGIN="http://localhost:5173,http://localhost:3000,app://app"` (`bcams-be/.env#L6` [read]).
  - Docker Compose: `CORS_ORIGIN: "http://localhost:5173,http://localhost:3000"` (`bcams-be/docker-compose.yml#L34` [read]).
- **Startup Validated Environment Variable Names (names only):**
  - `NODE_ENV`
  - `PORT`
  - `DATABASE_URL`
  - `CORS_ORIGIN`
  - `RATE_LIMIT_TTL_MS`
  - `RATE_LIMIT_MAX`
  - `BODY_SIZE_LIMIT`
  - `JWT_SECRET`
  - `DRIFT_THRESHOLD_SECONDS`
  - `OFFLINE_LEASE_DAYS`
  *(All validated via `validateEnvironment` / `class-validator` in `bcams-be/src/common/config/env.validation.ts#L18-L63` [read]).*

---

## 2. Docker Architecture Summary
- **Compose Services:**
  - `postgres` (image `postgres:16-alpine`, container `bcams-postgres` [read]).
  - `backend` (build context `.`, Dockerfile, container `bcams-backend` [read]).
- **Port Mappings:**
  - `postgres`: `"5432:5432"` [read]
  - `backend`: `"3000:3000"` [read]
- **Environment Source:**
  - Both services use explicit inline `environment` blocks in `docker-compose.yml` (`postgres` lines 6–9; `backend` lines 29–40 [read]). Neither service uses `env_file`.
- **Database Host in `DATABASE_URL` (credentials masked):**
  - Container run (`docker-compose.yml#L32`): `postgresql://***:***@postgres:5432/bcams_db?schema=public` (host portion: **`postgres:5432`**) [read].
  - Host run (`.env#L1`): `postgresql://***:***@localhost:5432/bcams_db?schema=public` (host portion: **`localhost:5432`**) [read].

---

## 3. Desktop Application Configuration
- **API Base URL Configuration & Read Locations:**
  - **Renderer Process:** `bcams-desktop/src/api/client.ts#L37-L38` [read] reads `import.meta.env?.VITE_API_URL || 'http://localhost:8000'`. Fallback default is hardcoded to **`http://localhost:8000`**. Also `src/services/websocket-service.ts#L37` [read] falls back to `'ws://localhost:8000/ws/events'`.
  - **Main Process:** `bcams-desktop/electron/config/api-origin.js#L145-L156` [read] resolves from `process.env.BCAMS_API_URL`, machine provisioning file (`api-origin.json`), or unpackaged dev fallback `process.env.VITE_API_URL || 'http://localhost:8000'`.
  - **Electron Main Entry:** `bcams-desktop/electron/main.js#L98` [read] sets `API_BASE_URL = resolvedApiOrigin || (app.isPackaged ? '' : 'http://localhost:8000')`.
- **Content Security Policy (`connect-src`):**
  - Configured in `bcams-desktop/electron/security-config.js#L55-L78` [read].
  - When `!isPackaged`: baseline is `'self' http://localhost:8000 ws://localhost:8000 http://localhost:5173 ws://localhost:5173`.
  - `http://localhost:3000` is **absent** from `connect-src` unless explicitly passed via `apiUrl` or `process.env.VITE_API_URL` [read].
- **Auth Calls Pathway:**
  - Direct HTTP calls (`/auth/login`, `/auth/refresh`, `/auth/me`, etc.) are made directly from the **renderer process** via browser `window.fetch()` inside `RealApiClient.request()` (`bcams-desktop/src/api/client.ts#L182` [read]).
  - The main process is invoked via IPC only to retrieve the stored token (`auth:getAccessToken`) or persist tokens (`auth:storeTokens`) [read]. Auth network traffic does not proxy through Electron main.

---

## 4. Host Verification Results (Read-Only)
Full raw logs recorded in `docs/programme/handoff/logs/FETCH-INSPECT.txt`.
- **Port 3000 Check:**
  - `curl -v http://localhost:3000/health` -> **HTTP 200 OK** (`{"status":"ok","timestamp":"2026-11-01T06:06:40.243Z","uptimeSeconds":505}`).
  - `curl -v http://127.0.0.1:3000/health` -> **HTTP 200 OK** (`{"status":"ok","timestamp":"2026-11-01T06:06:40.269Z","uptimeSeconds":505}`).
  - Active listener: Node PID `95207` executing `/Users/mac/Documents/projects/bcams-be/dist/src/main` on TCP `*:3000` [read].
- **Port 8000 Check:**
  - `curl -v http://localhost:8000/health` -> **Connection refused** (`curl: (7) Failed to connect to localhost:8000 after 0 ms`) [read].
  - `curl -v http://127.0.0.1:8000/health` -> **Connection refused** (`curl: (7) Failed to connect to 127.0.0.1:8000 after 0 ms`) [read].

---

## 5. Root Cause & Ranked Candidates

### Ranked Candidates
1. **Primary Root Cause: Development Port Discrepancy (Backend 3000 vs Desktop 8000) [read]**
   - The NestJS backend is listening on port `3000` (`bcams-be/src/common/config/env.validation.ts#L26`, `bcams-be/.env#L3`, active PID 95207).
   - In `bcams-desktop`, no `.env` file exists [read]. `RealApiClient` defaults to `http://localhost:8000` (`bcams-desktop/src/api/client.ts#L37` [read]).
   - When the renderer executes `fetch('http://localhost:8000/auth/login')`, the OS immediately rejects the TCP connection because port 8000 is closed.
   - Chromium's `fetch()` throws `TypeError: Failed to fetch`, which surfaces on the login screen as `"unable to fetch"` / `"Failed to fetch"` [read].
   - **Smallest fix:** Align desktop dev fallback to port 3000 or create a `.env` in `bcams-desktop` containing `VITE_API_URL=http://localhost:3000`.
   - **Files touched:** `bcams-desktop/src/api/client.ts`, `bcams-desktop/electron/config/api-origin.js`, `bcams-desktop/electron/security-config.js` (and/or create `bcams-desktop/.env`).

2. **Secondary Cause: CSP `connect-src` Blocks Port 3000 in Electron [read]**
   - In `bcams-desktop/electron/security-config.js#L56`, `connectOrigins` defaults to `localhost:8000` and `localhost:5173`. Port `3000` is omitted.
   - If a developer sets `VITE_API_URL=http://localhost:3000` only at Vite bundle time without passing it to the Electron main CSP builder, CSP blocks requests to `http://localhost:3000`, generating a CSP violation and `Failed to fetch`.
   - **Smallest fix:** Add `'http://localhost:3000', 'ws://localhost:3000'` to `connectOrigins` in `bcams-desktop/electron/security-config.js` when `!isPackaged`.
   - **Files touched:** `bcams-desktop/electron/security-config.js`.

3. **Tertiary Cause: Browser Preview Port CORS Rejection (Port 4173) [inferred]**
   - If the user executed `npm run preview` (Vite preview), the UI is served on `http://localhost:4173`.
   - The backend's `CORS_ORIGIN` only allows `http://localhost:5173,http://localhost:3000,app://app` (`bcams-be/.env#L6` [read]).
   - Browser preflight (`OPTIONS`) from `http://localhost:4173` omits `Access-Control-Allow-Origin` (confirmed by curl in raw logs [read]), triggering browser CORS blocking and `TypeError: Failed to fetch`.
   - **Smallest fix:** Add `http://localhost:4173` to `CORS_ORIGIN` in `bcams-be/.env` and `bcams-be/src/common/config/env.validation.ts`.
   - **Files touched:** `bcams-be/.env`, `bcams-be/src/common/config/env.validation.ts`, `bcams-be/docker-compose.yml`.

### Single Separating Check
Inspect the failed request URL in DevTools or run:
```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8000/health || echo "8000_REFUSED"
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/health || echo "3000_REFUSED"
```
- If port 8000 returns `8000_REFUSED` while port 3000 returns `200`, the failure is caused by Candidate 1 (desktop calling port 8000 instead of 3000).

