# API-ORIGIN: Consistent Desktop API Origin & CORS Alignment

## 1. Objective & Scope
Consolidate the unpackaged development API origin across the BCAMS desktop application to a single authoritative source of truth defaulting to `http://localhost:3000` (matching the backend's `PORT`), dynamically derive CSP `connect-src` and WebSocket URLs, align Docker Compose CORS origins to accept Electron renderer requests (`app://app`), and document environment variables in `.env.example` without committing secrets or altering git configuration.

---

## 2. Hardcoded Origins Elimination (Step 1 Audit)
Every occurrence of hardcoded port `8000` has been systematically removed or re-anchored to the single source of truth:
- **Renderer (`src/api/client.ts`):** Removed `'http://localhost:8000'` default; introduced `getClientApiBaseUrl()` resolving from `VITE_API_URL || DEFAULT_DEV_API_ORIGIN`.
- **WebSocket Service (`src/services/websocket-service.ts`):** Removed `'ws://localhost:8000/ws/events'`; introduced `getWebsocketUrl()` dynamically converting HTTP(S) API origins to WS(S) streams (`/ws/events`) or honoring `VITE_WS_URL`.
- **Main Process (`electron/config/api-origin.js` & `electron/main.js`):** Anchored unpackaged fallback to `DEFAULT_DEV_API_ORIGIN` (`http://localhost:3000`).
- **CSP Builder (`electron/security-config.js`):** Removed hardcoded `'http://localhost:8000'` and `'ws://localhost:8000'`. `connect-src` now strictly derives from the configured API origin plus its corresponding WebSocket origin and Vite HMR (`localhost:5173`).
- **Sync Subsystem (`electron/sync/sync-service.js`):** Default `getApiBaseUrl` parameter bound to `DEFAULT_DEV_API_ORIGIN`.
- **Test Doubles (`src/__tests__/mocks/msw-handlers.ts`):** Dynamic `BASE_URL` matching `(import.meta.env?.VITE_API_URL) || DEFAULT_DEV_API_ORIGIN`.
- **Packaged Builds Invariant:** Packaged mode (`isPackaged === true`) strictly requires machine-level provisioning (`api-origin.json`) or build-time constant, resolving to `null` and locking CSP strictly to `'self'` when unprovisioned (zero silent localhost fallback).

---

## 3. Implementation Details
1. **Single Source of Truth:**
   - Authoritative constants declared in `electron/config/api-origin.constants.json` and mirrored in `electron/config/api-origin.constants.js` with TypeScript definitions in `electron/config/api-origin.constants.d.ts`.
   - `DEFAULT_DEV_API_ORIGIN = 'http://localhost:3000'`.
2. **Environment Template (`.env.example`):**
   - Added `bcams-desktop/.env.example` documenting `VITE_API_URL` and `BCAMS_API_URL`.
   - `.env` remains strictly ignored by `.gitignore` (uncommitted).
3. **Backend CORS Alignment (`bcams-be/docker-compose.yml`):**
   - Updated line 34: `CORS_ORIGIN: "http://localhost:5173,http://localhost:3000,app://app"` matching the host `.env` configuration.

---

## 4. Test Verification & Acceptance Proof
- **Suite `src/__tests__/api-origin-consistency.test.ts` (10 tests, 100% pass):**
  - Unpackaged dev origin defaults to `http://localhost:3000`.
  - CSP `connect-src` contains configured origin and Vite HMR; zero port `8000` artifacts.
  - Updating `VITE_API_URL` dynamically updates CSP connect-src and WebSocket protocol (`ws://` vs `wss://`).
  - Packaged mode without provisioned origin returns `null` and produces `connect-src 'self'`.
- **Full Test Suite Status:**
  - Desktop: **60 test files passed, 480 tests passed, 0 failures** (`Duration: 86.47s`).
  - Backend: **66 test files passed, 487 tests passed, 0 failures** (`Duration: 35.11s`).
  - Lint: **0 errors**, 166 warnings (matching locked baseline).
  - Typecheck & Build: `tsc --noEmit` and `vite build` 100% clean.
- **Backend Login Connectivity Verification:**
  - `POST http://localhost:3000/auth/login` from `Origin: http://localhost:5173` -> `HTTP 401 Unauthorized` with structured JSON (`Invalid username/email or password`), CORS header `Access-Control-Allow-Origin: http://localhost:5173` present.
  - `POST http://localhost:3000/auth/login` from `Origin: app://app` -> `HTTP 401 Unauthorized` with structured JSON, CORS header `Access-Control-Allow-Origin: app://app` present.
  - Zero "unable to fetch" or connection-refused errors.

