# BCAMS Integration Programme

Version 2.0, 13 November 2026. Lean edition. Replaces v1.x. It contains no architecture specification. The backend is built and is the baseline. This programme discovers what exists, integrates desktop and mobile with it, audits the result, and fixes what the audit finds.

## 1. How this works

1. **Discovery is done for the backend and desktop** (B0 and B0-R, results in Section 2). Mobile is discovered inside its own run.
2. **Integration**: finish the backend gaps clients need (A1, B2), then wire desktop (D1 to D4) and mobile (M1, M2) to the real backend.
3. **Audit** (AUDIT): one read-only run that checks everything against the owner decisions in Section 3 and against security basics.
4. **Fix** (FIX): apply the audit findings you approve.

**Backend first.** Agents do not redesign the backend. Where the code does something this document does not mention, they keep it and list the difference in `docs/programme/DRIFT.md`. They only change the code for (a) the owner decisions in Section 3 and (b) defects listed in `docs/programme/INVENTORY.md`.

## 2. Starting point (B0 and B0-R, 13 November)

Full tables: `docs/programme/INVENTORY.md`. Totals from the rerun: 81 met, 16 partial, 3 missing, 11 conflicts out of 111 rules. Mobile has nothing real yet.

**Defects to fix**
1. Desktop has a hard-coded fallback PIN `998877` in `electron/device/device-manager.js`.
2. Desktop login reads MFA enrolment state from a stale closure, so the enrolment modal fails on the first submit.
3. 10 backend end-to-end suites (213 tests) fail because they send legacy unsigned device headers.
4. Email leftovers in the backend schema, the auth controller and the desktop login label.
5. Desktop idle lock wipes tokens and forces a full login instead of a password unlock.
6. Mobile defaults to a mock API with a persona switcher, keeps tokens in unencrypted storage and has no token refresh.
7. Desktop sync store injects mock queue items when empty.
8. The backend failed-login delay map never expires entries.
9. A superseded refresh token revokes the whole token family and raises a theft alert instead of a normal rejection.

**Blockers**
- Backend branch `chunk/A3-single-session` is not merged.
- A migration for `revocationReason` on user sessions is needed.
- `POST /auth/session-unlock` does not exist.

**Where the code differs from the owner decisions** (Section 3, handled in B2)
- Students without capability have accounts, can be issued codes and can sign in.
- Only a Super Admin can grant capability today, an HOD can regenerate credentials, and revoking capability does not end sessions.
- The geofence is stored per offering and per session, not institution-wide.
- The exit-PIN hash is not provisioned by the device approval flow.
- Progression advances every active student with no carryover handling.
- Staff can sign in but every route denies them.
- `@bcams/core` is a local package at `bcams-desktop/packages/core`, wired by tsconfig paths, with 107 passing tests.

## 3. Owner decisions to build

These are the only specification. Everything else is "what the backend already does".

1. **Students have no accounts unless they hold `session_capture`** (a capturer). Capturers sign in to a restricted workspace only.
2. **Granting capability:** an HOD grants it for students of their own department and issues the activation code. The API enforces the department even if the request is manipulated. An HOD cannot revoke or regenerate. A Super Admin can grant, revoke and regenerate institution-wide. All with step-up and audit. Revoking ends the account's sessions at once and blocks sign-in.
3. **Existing student accounts without capability** are suspended, never deleted, after a dry run that lists them. Reversible by granting capability and issuing a new code.
4. **Capturer flow:** activate, register the capture device, sign in, see any active session or create one by choosing a course they are enrolled in, typing the venue (free text, label only) and choosing a lecturer from a dropdown of lecturers in their department (any of them can stand in). That lecturer's fingerprint starts and ends the session. A lecturer cannot start a session no capturer created, and capture is refused before authorisation.
5. **Capture devices:** on mobile only phones used for capture register (device type `mobile_capture`, enrolment code, Super Admin approval, key in Android Keystore). Any capturer may use any approved capture phone, so offline data on a phone is stored per user. Desktop keeps workstation and gate terminal as today.
6. **Desktop class capture is online only. Mobile may capture offline.** The server re-evaluates every class event on sync.
7. **Geofence:** one institution-wide zone (centre and radius) in the policy. The system default applies until a Super Admin configures it, with step-up and audit. It is enforced on session capture only. Everything else works from anywhere, and the gate uses no geofence and no registered location. Per-offering and per-session fields are left unused in the schema.
8. **Offline revocation:** a class event from a capturer whose capability was revoked before the event's reconstructed time is rejected with a reason.
9. **Offline lease:** 7 days. The lease warning appears at 48 hours.
10. **Gate exit PIN:** no default. The Super Admin sets it (minimum 6 digits) when approving the gate device. Stored as an Argon2id hash. The verifier reaches the device so the PIN works offline. Exiting never revokes the device.
11. **Single session per user,** with the "signed in on another device" message, `POST /auth/session-unlock` for the idle lock, sliding step-up (5 minutes, extended per critical action, capped at 30), failed-login delay entries expiring after 15 idle minutes. A superseded refresh is a normal rejection and carries the same code.
12. **Shared core:** it stays at `bcams-desktop/packages/core` and is copied into `bcams-mobile/packages/core` by a sync script with a drift check. No hosted package and no registry. A run that changes the core re-runs the sync.
13. **Carryover in progression:** undecided. No run changes progression behaviour until you decide.
14. **Unset or deferred:** the trusted proxy hop count stays unset and must be set before the pilot. The scanner choice is deferred, so mobile uses the simulated scanner behind a replaceable adapter.
15. **Out of scope:** timetable, lecturer attendance percentages.
16. **Mobile mirrors desktop** (wording, fields, scoping, quick actions).

## 4. Run plan

| Run | What | Repos | Status |
| --- | --- | --- | --- |
| Run 0 | You save this document into each repo | all | Next (you) |
| B0, B0-R | Discovery of backend and desktop | all | Done |
| A1 | Backend auth gaps clients need, merge A3, fix the failing baseline | backend | Queued |
| B2 | Backend changes for the owner decisions (Section 3) | backend | Queued |
| D1 | Desktop auth integration | desktop | Queued |
| D2 | Desktop: accounts, authorization, devices | desktop, backend | Queued |
| D3 | Desktop: sync, class capture and offline, biometrics, gate | desktop, backend | Queued |
| D4 | Desktop: review, audit, fleet health, academic, clearance | desktop, backend | Queued |
| M1 | Mobile: housekeeping, shared core copy, secure sign-in | mobile, desktop, backend | Queued |
| M2 | Mobile: capture device, capture workspace, offline sync | mobile, backend | Queued |
| AUDIT | Read-only audit of all repos | all | Queued |
| FIX | Apply the audit findings you approve | as needed | Queued |

Order matters: A1, then B2, then D1 to D4, then M1 and M2, then AUDIT, then FIX. Merged means the agent merged on green gates. Keep Docker Desktop running throughout.

## 5. Run prompts

### 5.1 Run 0 (you)

Save this document as `docs/programme/INTEGRATION_PROGRAMME.md` in each repo and commit it on that repo's integration branch as a docs-only commit. Branches: backend `main`, desktop `desktop/integration`, mobile `mobile/integration`.

### 5.2 Master rules (paste at the top of every run)

```text
BCAMS INTEGRATION RUN. Repos: ./bcams-be (NestJS, PostgreSQL, Prisma), ./bcams-desktop (Electron, React; the shared core is packages/core), ./bcams-mobile (React Native, only in M1 and M2 and the audit).

FIRST read docs/programme/INTEGRATION_PROGRAMME.md, then docs/programme/INVENTORY.md and the handoff files of earlier runs. The backend is the baseline. Change code only for (a) the owner decisions in Section 3 of the programme and (b) defects listed in INVENTORY.md or this run block. Where the code deliberately does something the programme does not mention, keep it and add it to docs/programme/DRIFT.md. Never redesign.

RULES
1. Work by branch name, not commit hash. Check git status first and preserve unrelated uncommitted work. Do not rewrite history, force anything, push, or delete branches or tags. Do not change git configuration.
2. Branches: chunk/<run-id>-<repo>. One commit per logical change. Tests first for every gap: write the failing test, fix, confirm green. Never weaken, skip or delete a test.
3. Real tests: start the project's local test database with its own docker compose file and run integration and end-to-end suites against it. Local throwaway data only. If Docker is not available, stop and write BLOCKED.md.
4. Schema changes only where the run block allows them: additive, nullable or defaulted, with a rollback script and a documented dry run on a copy. Never destructive.
5. UI: keep the existing style and design system. Reuse components and tokens. No new colour schemes, pages, badges, banners or extra text beyond what a run block asks. Mobile mirrors desktop.
6. No paid dependencies. No secrets, tokens or real biometric data in code, logs or fixtures.
7. Merge on green: when typecheck, lint, unit, integration, end-to-end (where they exist) and build all pass, merge the branch into the repo's integration branch with --no-ff. If any gate fails, do not merge: leave the branch, write docs/programme/handoff/<run-id>-BLOCKED.md with the failing output, and stop.
8. Ambiguity: if non-blocking, take the most conservative secure choice and add it to docs/programme/OPEN_QUESTIONS.md. If blocked or destructive, stop.
9. Handoff: write docs/programme/handoff/<run-id>.md with what changed per repo, real test counts, migrations, differences added to DRIFT.md, and items for manual checking. Update docs/programme/TRACKER.md (mark merged, not accepted).
10. FINAL CHAT REPLY: at most 12 lines: merged or blocked, branch names, test counts, migrations, drift items. No long report.
```

### 5.3 A1: backend auth gaps and baseline (bcams-be)

```text
RUN A1. Follow the BCAMS INTEGRATION RUN rules. Allowed migrations: a nullable revocationReason on user sessions, and nullable stepUpUntil and stepUpOriginalAt on user sessions.
0. Baseline gates first, in their own commits. 10 backend end-to-end suites (213 tests) fail because the tests send legacy unsigned device headers to DeviceAuthGuard. Fix the test side only: build one shared helper that signs device requests with a test key, use it in all 10 suites, and change no guard. If the fix needs more than that helper plus fixture changes, stop and report. If lint fails in bcams-be, fix the errors mechanically in a separate commit with no behaviour change.
1. Merge chunk/A3-single-session into main once its tests pass on the real database, including a concurrent-login test.
2. When a login supersedes sessions, record the reason. The session guard and POST /auth/refresh both return 401 with code SESSION_SUPERSEDED for those sessions, and the generic message for every other revoked session. A refresh with a superseded token is a normal rejection carrying that code and raises no token-theft alert. Reuse of a rotated token outside the grace window still raises it.
3. POST /auth/session-unlock: input is the refresh token plus the password. Verify the password, share failure counters and delays with login, never issue an MFA challenge, create no new session, return a fresh access token for the same session, audit every use. An unknown, revoked or expired refresh token returns the generic error.
4. Sliding step-up stored on the session: each successful critical action extends the window by 5 minutes up to 30 minutes after the first step-up. After the cap return the existing step-up-required error.
5. Expire failed-login delay entries after 15 idle minutes with a sweep, with a test.
6. Do not touch trust proxy settings.
7. Regenerate and commit the OpenAPI spec. The drift test must pass.
8. Real-database tests for: two logins (single session), SESSION_SUPERSEDED on guard and refresh, session-unlock (a wrong password counts toward the delay), the sliding window and its cap, delay expiry.
```

### 5.4 B2: backend changes for the owner decisions (bcams-be)

```text
RUN B2. Follow the BCAMS INTEGRATION RUN rules. Allowed migrations: additive only (new enum value mobile_capture, geofence centre and radius columns on the policy if missing, capability history table only if the audit entries cannot answer item 5).
Implement Section 3 of the programme on the backend. For each item first check what the backend already does and fix only the gaps.
1. Items 1 to 3 (capturer accounts): students cannot be issued codes or sign in unless they hold session_capture. HOD grant with activation code for own-department students, enforced server-side. HOD cannot revoke or regenerate a capturer. Super Admin can grant, revoke and regenerate. Revoking ends the account's sessions and blocks sign-in. All with step-up and audit. Provide the suspension script for existing student accounts: dry run lists them, then suspends, never deletes, with rollback.
2. Item 4 (capturer flow): confirm the backend supports it end to end (capturer creates a session for an offering they are enrolled in, free-text venue, lecturer chosen from the capturer's department, lecturer fingerprint authorises and ends it, no lecturer-initiated session, capture refused before authorisation). Fix only the gaps and record the rest in DRIFT.md.
3. Item 5: add device type mobile_capture with enrolment code and Super Admin approval, same request signing. Any capturer may use any approved capture device.
4. Item 7 (geofence): one institution-wide centre and radius in the policy. First report the default values the code already has and add defaults only if missing, so a geofence always exists. Super Admin sets it with step-up and audit. Move class-capture evaluation, online and on sync, to it. Stop reading the per-offering and per-session fields and leave them in the schema. Gate events are unaffected.
5. Item 8: reject a class event with a reason when the capturer's capability was revoked before the event's reconstructed time.
6. Item 10: the Super Admin sets the gate exit PIN (minimum 6 digits) during gate device approval. Store an Argon2id hash. Deliver the verifier to the device through the authenticated approval flow. No default PIN.
7. Report only, no change: how staff sign-in behaves, and how progression handles carryover.
8. Regenerate the OpenAPI spec and make the drift test pass. Real-database tests for each item, including an HOD trying to grant outside their department through the API and a revoked capturer's sessions ending.
```

### 5.5 Integration runs D1 to D4, M1 and M2

```text
RUN <id>: INTEGRATION. Follow the BCAMS INTEGRATION RUN rules. Do the steps in order for the scope in the table below.
1. Baseline: record branch names and test results before changing anything.
2. Gap analysis: using docs/programme/INVENTORY.md and the code, list for the scope what is wired to the real backend, what is mock or hard-coded, and what is missing. Write docs/programme/domains/<id>/GAP.md.
3. Backend: only if the scope needs a missing backend piece. Failing real-database test first, then the fix. Regenerate the OpenAPI spec. Run gates, merge on green.
4. Client: wire every screen in the scope to the generated API client. Remove mock paths and hard-coded data from production paths. Handle loading, empty, error and unauthorised states. Keep the existing look. Component tests use mocks that match the real contract.
5. Cross-check: every route the client uses has the expected guard, role scope and audit entry. No mock code in the production bundle.
6. End to end: automate the scope's headline flows against the Docker backend and run them.
7. Handoff, DRIFT.md and tracker as in the rules.
```

| Run | Scope |
| --- | --- |
| D1 | Desktop auth. Idle lock keeps tokens and unlocks through `/auth/session-unlock` (offline unlock uses the local credential check). On SESSION_SUPERSEDED, from any call including refresh, sign out at once without refreshing and show one message: This account was signed in on another device, using the existing session-expired style. Step-up modal follows the sliding window. Lease warning at under 48 hours using one new IPC channel and the existing alert style. Fix MFA enrolment state on first submit. Remove the hard-coded fallback PIN: a gate terminal without a PIN refuses kiosk exit with the existing error style (gate mode must not be used until D2 is merged). Make test mocks mirror the real backend. End-to-end: login with MFA, idle lock and unlock, a second login superseding the first, a sliding step-up |
| D2 | Desktop accounts, authorization and devices. HOD and Super Admin capturer management (grant, issue code, revoke for Super Admin) and a code-issuing screen that offers lecturers, staff and capturers only. Role gating and scoping for every sidebar item. Device enrolment, approval (including setting the gate exit PIN), revoke and wipe, request signing. Remove the email leftovers |
| D3 | Desktop sync, class capture and offline, biometrics and gate. Sync with per-event results and flagged feedback. Class capture online only on desktop with the capturer flow (create session, choose lecturer, lecturer fingerprint authorises and ends) and the institution-wide geofence. Offline workflows for the gate and local data. Biometrics against the simulated engine. Gate terminal with the working exit PIN. Remove the mock queue items from the sync store |
| D4 | Desktop review queue, audit viewer, fleet health, academic operations, reporting, progression (behaviour unchanged) and clearance passes (bulk print, each HOD uploads their own signature) |
| M1 | Mobile start. First commit the pending uncommitted mobile work and untrack the release APK. Then the shared core: in the desktop core remove any Electron or Node-only import, add crypto, storage and key ports, add shared test vectors (also run in the backend), write the sync script and drift check in mobile, and copy the core into `bcams-mobile/packages/core` and run its tests there. Then the generated client, secure token storage, refresh, login with MFA, the signed-in-elsewhere message, code redemption, MFA enrolment, step-up and idle lock. Remove the persona switcher and every mock from release builds. Mirror the desktop screens |
| M2 | Mobile capture. Capture device enrolment with an Android Keystore key and the approval wait screen. The capturer workspace (create session, choose lecturer, lecturer fingerprint, student capture). Offline queue and sync, per-user offline data on a shared phone, revocation wipe. The simulated scanner behind a replaceable adapter. Institution-wide geofence evaluated locally. Mobile mirrors desktop wording and scoping |

### 5.6 AUDIT (read-only)

```text
RUN AUDIT. Follow the BCAMS INTEGRATION RUN rules except where this block says otherwise. Change nothing except creating docs/programme/AUDIT.md and its handoff.
1. Run every gate in every repo against the real test database and record real counts and every failure with its cause.
2. Owner decisions: go through Section 3 of the programme item by item and mark each met, partial or not met, with file and symbol evidence.
3. Redo the inventory against docs/programme/INVENTORY.md and report what changed per domain.
4. Security checks: any hard-coded PIN, secret or token in code, logs or fixtures; mock or persona code in the desktop build and the mobile release bundle; tokens only in secure storage; every device route requires a signed request; a route table with method, path, guards, roles, step-up and audit action, flagging any route without a guard; no raw biometric template in any API response; an audit entry for every privileged action; the HOD department limit tested through the API.
5. List every item in DRIFT.md, OPEN_QUESTIONS.md and every handoff deviation.
OUTPUT: docs/programme/AUDIT.md with findings ranked blocker, major or minor, each with an id, file and symbol, and a proposed fix. Chat reply, at most 30 lines: gate counts, the Section 3 scorecard, the blockers and majors.
```

### 5.7 FIX

```text
RUN FIX. Follow the BCAMS INTEGRATION RUN rules. Apply only these finding ids from docs/programme/AUDIT.md: <list>. One commit per finding, test first, then merge on green. Anything else goes back to the owner.
```

## 6. Revision log

| Version | Date | Change |
| --- | --- | --- |
| 1.0 to 1.7 | 12 to 13 Nov 2026 | Specification drafts. Replaced |
| 2.0 | 13 Nov 2026 | Lean edition. Architecture specification, rule catalogue, decision table and manual test protocol removed. Owner decisions kept as one-line items. Runs regrouped into A1, B2, D1 to D4, M1, M2, AUDIT and FIX |