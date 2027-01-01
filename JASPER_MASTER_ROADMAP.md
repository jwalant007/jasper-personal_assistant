# J.A.S.P.E.R. OS — Master Roadmap & Project Tracker

Last Updated: 2027-01-01  
Repository: `https://github.com/jwalant007/jasper-personal_assistant.git`  
Production URL: `https://jasper-personal-assistant.onrender.com`

## Critical Architecture Notice (Decision Required)

| Topic | Master Prompt Assumption | Actual Production Repo Stack | Impact |
|---|---|---|---|
| Backend Runtime | Python / FastAPI | **Node.js 20 + Express** (`server/server.js`, configured in `render.yaml` & `npm run start:prod`) | All Sprint 01 Parts 1–7, OS 3.0, OS 4.0, ARGOS ATLAS, surveillance, daily rotating password, and morning briefing run in **Node.js/Express**. A parallel Python prototype exists in `backend/`, `core/`, `agents/` and is preserved untouched. **Recommendation:** Continue extending Node.js/Express in production (do NOT rewrite into FastAPI). |
| Database | Existing DB (PostgreSQL + pgvector optional) | **Atomic JSON persistence** (`server/data/*.json`, `server/os4/storage.js`) | Works cleanly on single-node deployments with zero external DB dependency; ephemeral Render free disk resets on redeploy unless a persistent disk or PostgreSQL is added. |
| Frontend | Existing HTML/CSS/JS | **React 18 + Vite** (`client/src/`, `npm run build:client`) | All Sprint 01 UI panels (`CoreControlPanel.jsx`, `JasperOs3Shell.jsx`, `Os3HomeView.jsx`, `PermissionGateModal.jsx`) are live and verified in Vite production builds. |

---

## Status Legend

- `NOT STARTED` — No work started
- `IN PROGRESS` — Currently being implemented
- `IMPLEMENTED` — Code written, pending full validation
- `TESTING` — Actively running tests
- `PASSED` — Automated tests executed and passing
- `BLOCKED` — Waiting on external key, hardware, or user decision

---

## SPRINT 01 — JASPER CORE AND FOUNDATION

| Part | Title | Status | Commit / State | Key Files | Tests / Evidence | Known Issues / Remaining Work |
|---|---|---|---|---|---|---|
| 1 | Existing project audit & architecture documentation | `PASSED` | Committed `834dfee` | `SPRINT_01_ARCHITECTURE.md`, `server/core/*` | `tests/sprint01_core.test.js` (9/9) | None |
| 2 | Central JASPER CORE orchestration | `PASSED` | Committed `9d2dd25` | `server/core/orchestrator.js`, `server/core/coreRouter.js`, `server/server.js`, `client/src/components/os3/JasperOs3Shell.jsx` | `tests/sprint01_core.test.js` (9/9), client build PASS | Legacy `/api/os3/orchestrate` retained for backward compatibility |
| 3 | Standard agent communication protocol (v1.1) | `PASSED` | Committed `ce9b3b9` | `server/core/protocol.js`, `server/core/communicationManager.js`, `server/core/agentRegistry.js` | `tests/sprint01_part3_protocol.test.js` (12/12) | Process-ephemeral HMAC secret (multi-host would require shared env secret) |
| 4 | Hybrid local/cloud execution engine | `PASSED` | Committed `9ce60a1` | `server/core/localRuntime.js`, `server/core/cloudRuntime.js`, `server/core/executionRouter.js` | `tests/sprint01_part4_hybrid.test.js` (4/4) | Cloud mode needs authenticated local bridge for laptop mutations; Ollama needs local daemon |
| 5 | Central permission & approval system | `PASSED` | Committed `6b5a1aa` | `server/core/permissionManager.js`, `server/core/protocol.js`, `client/src/components/os3/PermissionGateModal.jsx`, `CoreControlPanel.jsx` | `tests/sprint01_part5_permissions.test.js` (4/4), client build PASS | Owner RBAC & rate limiting on `/api/core/permissions/settings` queued in Part 8 |
| 6 | Persistent task management system | `PASSED` | Committed `6b5a1aa` | `server/core/taskManager.js`, `server/core/taskQueue.js`, `server/core/orchestrator.js`, `CoreControlPanel.jsx` | `tests/sprint01_part6_tasks.test.js` (5/5), client build PASS | JSON cap 300 tasks; owner RBAC on cancel/retry/read queued in Part 8 |
| 7 | Logging, reliability & system health monitoring | `PASSED` | Committed `6b5a1aa` | `server/core/logger.js`, `server/core/healthMonitor.js`, `server/core/coreRouter.js`, `CoreControlPanel.jsx` | `tests/sprint01_part7_health_logs.test.js` (3/3), full Sprint 01 suite (37/37), client build PASS | Ephemeral Render disk resets JSONL logs on redeploy; `GET /security-audit` currently hardcodes `authorized: true` (fix in Part 8) |
| 8 | CORE security hardening & access control | `PASSED` | Committed `f9e078b` + local Part 10 `req.userId` fix | `server/core/coreRouter.js`, `server/server.js`, `.gitignore`, `server/package.json`, `tests/sprint01_part8_security.test.js` | **41/41 Sprint 01 tests PASS**, `daily_password` PASS | CSP disabled for Leaflet/NASA GIBS/camera tiles |
| 9 | Frontend integration & unified dashboard | `PASSED` | Local (uncommitted) | `client/src/components/os3/CoreControlPanel.jsx`, `JasperOs3Shell.jsx`, `Os3HomeView.jsx` | Client build PASS (`index-VoHkDN4y.js`, `26.61s`), API/RBAC tests PASS | Real browser viewport QA pending Chrome remote debugging |
| 10 | Integration testing, regression testing & Sprint 01 validation | `PASSED` | Local (uncommitted) | `tests/api_security.test.js`, `tests/code_sandbox_security.test.js`, `package.json`, `server/server.js` | **124 passed / 0 failed / 1 skipped** (15 files, sequential); `npm run build:client` PASS | **`RELEASE READY WITH LIMITATIONS`** (see Part 10 summary below) |

**Sprint 01 Release Status:** **`RELEASE READY WITH LIMITATIONS`**

---

## Sprint 01 Part 10 Validation Summary (2027-01-01)

### Regression Test Results (15 files, `--test-concurrency=1`)
- **Final post-cleanup run (after safe `npm audit fix`):** **`125` total | `124` passed | `0` failed | `1` skipped** (`80.19s`, exit code `0`).
- **Previously failing 8 tests — RESOLVED (zero production auth weakened):**
  - `tests/api_security.test.js` (2 failures) and `tests/code_sandbox_security.test.js` (6 failures) used the legacy insecure token `'jasper'`, which `server/server.js` auto-overrides at startup. Fixed test setup to inject a strong `process.env.JASPER_AUTH_TOKEN` before requiring `server.js`.
- **Part 10 `daily_password.test.js:232` regression — RESOLVED:** restored legacy `req.userId` profile narrowing in `server/server.js` while keeping `/api/core` strictly bound to verified `req.auth`.
- **Root `package.json`:** Updated `test` and `test:all` scripts to pass `--test-concurrency=1` to eliminate Windows file-lock races on `server/data/core_tasks.json`.

### Pre-Release Data File Cleanup
- Identified & inspected exact test-generated diffs:
  - `server/data/activity_log.json` (`+75` synthetic `CODE_EXECUTION_*` test entries from `code_sandbox_security.test.js`)
  - `server/data/jasper.db.json` (only `lastUpdated` & `lastLogin` timestamps from `daily_password.test.js`)
- Restored both cleanly from Git `HEAD` (`git checkout --`). Zero user data altered or deleted.

### Browser Viewport Testing (`1920×1080`, `1366×768`, `768×1024`, `390×844`)
- **NOT PERFORMED (User Action Required):** Chrome is running (`DevToolsActivePort` missing). Cannot force-enable remote debugging on the user's active Chrome profile without their consent; enable it at `chrome://inspect/#remote-debugging` to execute live visual QA.

### Dependency Audit (`npm audit --prefix server --omit=dev`)
- **Before safe `npm audit fix`:** `28` total (`4` critical, `17` high, `7` moderate, `0` low).
- **After safe non-breaking `npm audit fix` (no `--force`):** **`19` total (`2` critical, `11` high, `6` moderate, `0` low)** — **9 advisories resolved safely** (`ws`, `cross-spawn`, `proxy-addr`, `body-parser`, `basic-ftp`, `brace-expansion`, `get-uri`, `js-yaml`).
- **Remaining 19 (require breaking upgrades or upstream replacement):**
  - `whatsapp-web.js` tree (`extract-zip`, `@puppeteer/browsers`, `puppeteer`, `puppeteer-core`, `unzipper`, `zod`, `chromium-bidi` — `--force` would downgrade `whatsapp-web.js` to `1.17.1`, breaking change).
  - `samsung-tv-control` tree (`request` critical, `form-data` critical, `node-ssdp` high, `ip` high, `tough-cookie` moderate, `uuid` moderate — `fixAvail: false`; consider replacing TV library in Sprint 06).
  - `express` → `qs` (moderate, no upstream fix available yet).

### Known Limitations & Unresolved Risks
1. **Browser viewport QA not executed** (requires user enabling `chrome://inspect/#remote-debugging`).
2. **Helmet CSP disabled** (`contentSecurityPolicy: false`) to stay compatible with external Leaflet/NASA GIBS tiles, public CCTV streams, and Three.js.
3. **19 remaining transitive/breaking npm advisories** in `server/node_modules` (documented above; zero regressions from the 9 safe fixes).
4. **In-memory rate limiters** reset on restart and are single-instance only.
5. **`POST /api/chat` remains pre-`authGuard`** for cross-device remote chat fallback (now rate-limited `20/min`, scoped to `guest_public`, `16,000`-char cap).
6. **Legacy non-CORE routes** still read `req.userId` (profile narrowing for multi-user routes like `daily_password`); `/api/core` strictly enforces verified `req.auth`.
7. **Ephemeral Render free disk** resets JSON/JSONL tasks, approvals, and logs on redeploy unless persistent storage/PostgreSQL is attached.
8. **Code Execution Sandbox** remains intentionally `DISABLED (FAIL-CLOSED)` without external Docker VPS env vars (`JASPER_SANDBOX_RUNNER_URL`, `JASPER_SANDBOX_RUNNER_KEY`).

### Deployment Checklist (Before Release)
- [ ] Commit & push Part 9 & Part 10 local changes (awaiting user approval).
- [ ] Verify `GOOGLE_API_KEY`, `OPENAI_API_KEY`, and `JASPER_AUTH_TOKEN` on Render.
- [ ] Set `NTFY_PASSWORD_TOPIC`, `NTFY_AUTH_TOKEN`, `JASPER_RECOVERY_SECRET` on Render for Daily Rotating Password delivery.
- [ ] Enable Chrome remote debugging and verify desktop/laptop/tablet/mobile UI after deploy.
- [ ] Optional: attach persistent disk/PostgreSQL, deploy external Docker sandbox runner VPS, set `JASPER_LOCAL_BRIDGE_SECRET` for laptop bridge.

**Sprint 01 Progress:** Parts 1–7 are **COMPLETE, TESTED (37/37 passing), COMMITTED & PUSHED (`6b5a1aa`)**. Parts 8–10 remain.

---

## Audit Findings (Verified 2027-01-01)

### Baseline Test Run (`node --test --test-concurrency=1`, 12 test files)
- **Total:** `111` tests | **`102` passed** | **`8` failed** | Duration: `89.4s`
- **All passing suites:** `sprint01_core`, `sprint01_part3_protocol`, `sprint01_part4_hybrid`, `sprint01_part5_permissions`, `sprint01_part6_tasks`, `sprint01_part7_health_logs`, `daily_password`, `os3_core`, `os3_contract_regression`, `os4_suite`.
- **Pre-existing failures (8, unrelated to Sprint 01 Parts 1–7):**
  - `tests/api_security.test.js:64` (`/api/auth/verify` passcode check)
  - `tests/api_security.test.js:166` (`/api/code/execute` returned `401` instead of `403`)
  - `tests/code_sandbox_security.test.js:155, 201, 265, 285, 296, 997` (all returned `401 Unauthorized` — stale test auth setup against hardened `/api/code/execute` middleware)

### Security Weaknesses Identified (for Sprint 01 – Part 8)
1. **Missing rate limiting on `POST /api/chat`** (`server/server.js:1096`) — intentionally pre-`authGuard` for remote fallback, but vulnerable to API quota drain & `core_tasks.json` flooding.
2. **Missing rate limiting & owner-only RBAC in `server/core/coreRouter.js`** — no `checkRateLimit` on `/execute`, `/approvals/:id/decision`, `/tasks/:id/retry`, `/permissions/settings`, `/runtime/preferences`; `GET /security-audit` hardcodes `authorized: true`; non-owner authenticated users can view/mutate global settings or other users' tasks/approvals.
3. **No `helmet`/security-headers middleware** detected in `server/server.js`.
4. **`.gitignore` missing runtime data patterns** — `server/data/core_*.json` and `*.jsonl` are not ignored (only `server/data/blender/` is ignored).
5. **Parallel test file race in `package.json`** — `"test": "node --test tests/*.test.js"` runs without `--test-concurrency=1`, causing Windows rename contention on shared `server/data/core_tasks.json`.
6. **Stack mismatch vs Master Prompt Section 2** — production runs **Node.js 20 + Express + React 18/Vite** (`render.yaml`), not Python/FastAPI (`backend/` is an untouched prototype).

### Prioritized Remaining Implementation Tasks (Sprint 01 Closeout)
1. **P0 — Sprint 01 Part 8 (Exact Next Task):** Harden `server/core/coreRouter.js` (per-endpoint rate limiting, strict owner/RBAC checks on `/security-audit`, `/logs`, `/permissions/settings`, `/runtime/preferences`, `/approvals/:id/decision`, `/tasks/:id/*`, `/local-bridge/heartbeat`), add rate limiting on `POST /api/chat` in `server/server.js`, add security response headers, update `.gitignore` for `server/data/core_*.json` / `*.jsonl`, and add `tests/sprint01_part8_security.test.js`.
2. **P1 — Fix 8 stale security test assertions & `test` script concurrency** (`tests/api_security.test.js`, `tests/code_sandbox_security.test.js`, `package.json` `--test-concurrency=1`).
3. **P1 — Sprint 01 Part 9:** Add Runtime Preferences & Security Audit viewer tab inside `CoreControlPanel.jsx` and run mobile/desktop responsive sweep.
4. **P2 — Sprint 01 Part 10:** Re-run full repo test suite, verify live Render deployment at `https://jasper-personal-assistant.onrender.com`, update roadmap, and formally close Sprint 01 before Sprint 02.
5. **P2 — User-Side Infra (cannot be set by code):** Configure `NTFY_PASSWORD_TOPIC`, `NTFY_AUTH_TOKEN`, `JASPER_RECOVERY_SECRET` on Render; optional Docker VPS for `codeSandboxEngine`; optional persistent disk/PostgreSQL.

---

## SPRINT 02 — JASPER INTELLIGENCE

**Sprint 02 Release Status:** **`RELEASE READY WITH LIMITATIONS`** (verified & hardened 2027-01-02; **143 passed / 0 failed / 1 skipped** across 18 sequential test files; client production build PASS `index-DZ8fyKiP.js`; legacy ARGOS report route auth gap **FIXED**; **browser viewport QA and physical mic/speaker voice QA remain unverified**; Render `plan: free` uses **ephemeral storage**).

| Part | Title | Implementation | Verification | Evidence / Limitations |
|---|---|---|---|---|
| 1 | AI model integration & management | `IMPLEMENTED` | `PASSED` | `server/intelligence/modelManager.js`, `intelligenceRouter.js`, `IntelligenceHubPanel.jsx`. Auto-aligns `defaultModel` on provider switch. `ANTHROPIC_API_KEY` & `OLLAMA_URL` not configured (`REQUIRES_KEY` / `UNAVAILABLE`). |
| 2 | Intelligent intent recognition & classification | `IMPLEMENTED` | `PASSED` | `server/intelligence/intentClassifier.js`, wired into `orchestrator.js` (`intentClassification`). 13 categories, fast-path chat, ambiguity gate, `0.0219 ms/op` (1,000-op benchmark). |
| 3 | Long-term & short-term memory | `IMPLEMENTED` | `PASSED` | `server/intelligence/memoryContextManager.js`. Per-user isolation (`isOwnerRole: false`), secret blocklist, `"don't remember"` block on create & edit, dedup/conflict, TTL expiry, `5.79 ms/query` over 200 items. **Render free disk is ephemeral.** |
| 4 | Context management across conversations | `IMPLEMENTED` | `PASSED` | `buildContext`: token budget, dedup, older-turn summarization, strict convo isolation, `10.07 ms/build`. |
| 5 | Personalization & user preference management | `IMPLEMENTED` | `PASSED` | `intel_preferences.json`, `overrideSecurityRestrictions` hard-locked `false`. Visual UI toggle check awaits browser QA. |
| 6 | Voice input & speech recognition | `IMPLEMENTED` | `NOT FULLY VERIFIED` | Browser `SpeechRecognition` STT with Start/Stop/Cancel controls in `IntelligenceHubPanel.jsx`. **Requires physical mic + browser verification.** |
| 7 | Natural voice output & TTS | `IMPLEMENTED` | `NOT FULLY VERIFIED` | Browser `speechSynthesis` TTS (voice selector, speed slider, Play/Pause/Resume/Stop). **Requires physical speaker + browser verification.** |
| 8 | Continuous voice conversation mode | `IMPLEMENTED` | `NOT FULLY VERIFIED` | Existing `AudioConversationPage.jsx` + `Interrupt` control. **Requires live audio barge-in QA.** |
| 9 | Wake-word detection & microphone controls | `IMPLEMENTED` | `NOT FULLY VERIFIED` | `GET /api/intelligence/voice/status` (`offlineEngineInstalled: false`), `tests/wake_word_lifecycle.test.js` (PASS; headless mic skipped). **No offline wake-word binary (Porcupine/Vosk) bundled.** |
| 10 | Multimodal input (text, image, pdf, audio, video) | `IMPLEMENTED` | `PASSED` | `server/intelligence/multimodalAndResearch.js` (allow-list, size caps, exe block, SHA-256, model capability check, client 64 KB text preview cap). Binary inference requires cloud multimodal key. |
| 11 | Research & information verification | `IMPLEMENTED` | `PASSED` | Wraps `osintService.searchOsint`; valid `http(s)` URL filter (backend + frontend), credibility score, `verifiedFacts` vs `assumptions: []`. |
| 12 | Conversation history & memory controls | `IMPLEMENTED` | `PASSED` | `intel_conversations.json`, empty messages rejected (`400`), delete preserves long-term memories (`longTermMemoriesPreserved: true`). **Render free disk is ephemeral.** |
| 13 | Model fallback & offline AI capabilities | `IMPLEMENTED` | `PASSED` | `modelManager.js` transient retry (`ETIMEDOUT`/`429`/`5xx`), `skipCloudLlm: true` in `knowledgeEngine.js`, strict `PRIVACY_FALLBACK_BLOCKED`. Offline LLM needs local `OLLAMA_URL`. |
| 14 | Intelligence testing & performance optimization | `IMPLEMENTED` | `PASSED` | `tests/sprint02_intelligence.test.js` (**9/9 PASS**), `tests/argos_reports_security.test.js` (**3/3 PASS**), 18-file sequential suite (**143 passed / 0 failed / 1 skipped**), `npm run build:client` (**PASS**, `51.94s`, `index-DZ8fyKiP.js`). |

### Sprint 02 Hardening & Audit Summary (2027-01-02)
- **Storage Hardening (`server/os4/storage.js`):** Added `resolveDataFile()` path-traversal guard (throws outside `server/data/`) and `.corrupt.<ts>.bak` preservation on malformed JSON instead of silently wiping corrupted files on next write.
- **Render Storage Risk (`render.yaml`):** Verified `plan: free`, no persistent disk, no PostgreSQL — **all JSON/JSONL runtime state resets on redeploy/restart.** Safest future path (requires user approval): attach a Render Persistent Disk (`$0.25/GB/mo` on paid Starter plan) or migrate to PostgreSQL + `pgvector` (no paid infra or DB migration performed).
- **Safe `npm audit fix` (no `--force`):**
  - `server/` (`--omit=dev`): **`19 → 18`** (`express 4.22.2 → 4.22.3`; remaining: `whatsapp-web.js` tree, `samsung-tv-control` tree incl. abandoned `request`/`ip`, and `request`'s nested `qs`).
  - `client/` (`--omit=dev`): **`8 → 2`** (`6` resolved: `baseline-browser-mapping`, `browserslist`, `nanoid`, `postcss`, `semver`, `source-map-js`; remaining: `vite` + `esbuild` requiring Vite 8.x major upgrade).
- **ARGOS Report Route Security Fix (2027-01-02 — FIXED & VERIFIED):**
  - Removed the 4 unauthenticated legacy handlers (`POST /api/intelligence/report`, `GET /api/intelligence/reports`, `GET /api/intelligence/reports/:id`, `DELETE /api/intelligence/reports/:id`) from before `authGuard` in `server/server.js` and mounted them inside `createIntelligenceRouter` (`getVerifiedCaller`, `readLimiter`/`writeLimiter`, `logSecurityAudit`).
  - Hardened `server/intelligenceReportService.js` with strict regex ID validation (`^REP-\d{10,16}-[A-Z0-9]{4,8}$`), `REPORTS_DIR + path.sep` boundary check, atomic writes, per-owner pruning, coordinate/text bounds, and strict fail-closed `ownerId` isolation (even elevated owner roles receive `403` on other users' or legacy ownerless reports). Verified by `tests/argos_reports_security.test.js` (**3/3 PASS**, incl. live `server.js` `authGuard` check).
- **Pre-existing Security Findings (remaining, outside ARGOS reports scope):**
  - Other legacy public OSINT/geo routes (`server/server.js:735-1255`) remain before `authGuard` (open public API wrappers without private user data).
  - Legacy client files (`App.jsx`, `JasperVideoStudioApp.jsx`, `JasperVisualMediaStudioModal.jsx`, `geminiClient.js`) read `localStorage.getItem('jasper_gemini_api_key')` / `VITE_GEMINI_API_KEY`; zero hardcoded key literals found; Sprint 02 `IntelligenceHubPanel.jsx` keeps all keys server-side only.
- **Real Performance Measurements:** Intent classification `0.0219 ms/op` (1,000 ops), memory search `5.79 ms/query` (200 items), context build `10.07 ms/build`, multimodal validation `0.014 ms/op` (500 ops), heap `7.64 MB`.
- **Browser QA Blocker:** `%LOCALAPPDATA%\Google\Chrome\User Data\DevToolsActivePort` absent (Chrome running without remote debugging; enable `chrome://inspect/#remote-debugging`).

---

## SPRINT 03 — AUTONOMOUS AUTOMATION

**Sprint 03 Release Status:** **`RELEASE READY WITH LIMITATIONS`** (verified 2027-01-02; **zero new external npm dependencies**; **152 passed / 0 failed / 1 skipped** across 22 sequential test files; client production build PASS `index-Cftm_Py-.js`; GUI/local-desktop actions & Playwright/Puppeteer DOM submission require local display/browser engine; Render `plan: free` uses ephemeral storage).

| Part | Title | Status | Key Modules / Evidence | Limitations |
|---|---|---|---|---|
| 1 | Desktop automation framework | `IMPLEMENTED — NOT FULLY VERIFIED` | `server/automation/desktop/desktopController.js` | Screenshot & window focus require local interactive Windows desktop |
| 2 | Application launching & management | `IMPLEMENTED — NOT FULLY VERIFIED` | `server/automation/applications/appManager.js` (allowlist, protected-process block, `tasklist`/`ps`) | Physical app launch/close requires local GUI host |
| 3 | File & folder management | `PASSED` | `server/automation/files/fileManager.js` (CRUD, organize preview/execute, no silent overwrite, SHA-256 backups) | Restricted to workspace + `JASPER_LOCAL_ALLOWED_DIRS` |
| 4 | Browser automation | `PASSED` | `server/automation/browser/browserAutomation.js` (allowlist, SSRF, redirect check, prompt-injection tag, CAPTCHA gate) | Accessible HTTP reader built-in; JS-rendered GUI requires optional Playwright/Puppeteer |
| 5 | Website interaction & form workflows | `IMPLEMENTED — NOT FULLY VERIFIED` | `browserAutomation.js` (`previewFormWorkflow`, `submitFormGuard`, financial auto-submit block) | Live DOM form submission requires optional headless browser engine |
| 6 | Software development assistance | `PASSED` | `server/automation/documents/devTools.js` (inspect, redacted read, static scan, diff preview, read-only git) | Never auto-commits/pushes; untrusted exec blocked |
| 7 | Terminal & command execution | `PASSED` | `server/automation/terminal/terminalRunner.js` (`execFile` args array, `shell: false`, allowlist, timeout, redaction) | Only allowlisted safe commands permitted |
| 8 | Document creation & editing | `PASSED` | `server/automation/documents/documentEngine.js` (TXT, MD, HTML, JSON, CSV, real PDF 1.4, real OOXML DOCX) | Complex binary PDF/DOCX import requires external converters |
| 9 | Spreadsheet & data processing | `PASSED` | `server/automation/spreadsheets/spreadsheetEngine.js` (RFC-4180 CSV R/W, real OOXML XLSX export, sort/filter/stats/missing) | External binary `.xlsx` read honestly reported unsupported without parser lib |
| 10 | Scheduled automation workflows | `PASSED` | `server/automation/automationScheduler.js` (persistent, tz-aware, pause/resume/cancel, dedup, kill-switch, HIGH-risk gate) | Ephemeral Render disk resets JSON schedules on redeploy |
| 11 | Multi-step task planning | `PASSED` | `server/automation/taskPlanner.js` (reuses Sprint 02 `intentClassifier`, dependencies, conflicts, missing info) | Rule-based planner (fast, deterministic) |
| 12 | Task execution monitoring | `PASSED` | `server/automation/taskMonitor.js` (9 truthful statuses, real step progress, cancellation, restart recovery) | Single-node JSON persistence |
| 13 | Approval & confirmation system | `PASSED` | `server/automation/approvalManager.js` (reuses Sprint 01 `permissionManager`, expiry, replay block, HIGH confirm, no self-approve) | Silence never equals approval |
| 14 | Automation history & rollback | `PASSED` | `server/automation/automationHistory.js`, `rollbackManager.js` (SHA-256 restore, secret redaction, per-user isolation) | Irreversible ops honestly report `rollbackAvailable: false` |
| 15 | Automation testing & reliability | `PASSED` | `tests/sprint03_{automation,security,approval,scheduler}.test.js` (**9/9 PASS**), 22-file regression (**152 passed / 0 failed / 1 skipped**), client build PASS (`index-Cftm_Py-.js`) | Live browser viewport QA & local GUI app/screenshot testing pending |

Existing legacy foundations preserved: `server/codeSandboxEngine.js` (remains intentionally `DISABLED FAIL-CLOSED` without external Docker VPS runner), `runner/`, `server/os4/collabAndMissions.js`, `server/morningRoutineEngine.js`, `server/core/localRuntime.js`.

---

## SPRINT 04 — SENTINEL SECURITY SYSTEM

**Sprint 04 Release Status:** **`RELEASE READY WITH LIMITATIONS`** (implemented & verified 2027-01-02; **zero new external npm dependencies**; **161 passed / 0 failed / 1 skipped** across 26 sequential test files; client production build PASS `index-D20BQe2O.js`; Render `plan: free` uses ephemeral storage; live browser QA & remote hardware device monitoring remain pending).

| Part | Title | Status | Key Modules / Evidence | Limitations |
|---|---|---|---|---|
| 1 | Central security monitor | `PASSED` | `server/sentinel/securityMonitor.js` (bounded 500-event log, redaction, alerts, audit forwarding) | Single-node JSON persistence |
| 2 | Threat detection engine | `PASSED` | `server/sentinel/threatDetector.js` (deterministic rules + brute-force sliding window) | Rule-based (no unverified AI claims) |
| 3 | Authentication & session protection | `PASSED` | `server/sentinel/sessionSecurity.js` (SHA-256 hashed tokens, expiry, revocation, drift detection, CSRF) | Existing token clients preserved |
| 4 | Access control & permission management | `PASSED` | `server/sentinel/accessControl.js` (5 roles, least-privilege, agent downgrade, ownership check) | Single-instance policy store |
| 5 | API security & network protection | `PASSED` | `server/sentinel/apiSecurity.js` (Helmet/SSRF/CORS/rate-limit posture) | CSP disabled for Leaflet/NASA GIBS/CCTV tiles |
| 6 | Malware & file safety | `PASSED` | `server/sentinel/fileSafety.js` (magic bytes, MIME mismatch, EICAR check, approval-gated quarantine) | Static heuristics only — not full AV |
| 7 | Prompt injection & AI security | `PASSED` | `server/sentinel/aiSecurity.js` (multi-word override regex fixed, secret/bypass detection, data wrapping) | Deterministic guard |
| 8 | Data privacy & protection | `PASSED` | `server/sentinel/privacyManager.js` (5 classes, PII/secret redaction, retention, export) | Legacy client `localStorage` key refs documented |
| 9 | Encryption & secret management | `PASSED` | `server/sentinel/secretManager.js` (real AES-256-GCM + scrypt, owner-only env audit) | Key rotation requires re-encryption |
| 10 | Device & environment security | `IMPLEMENTED — NOT FULLY VERIFIED` | `server/sentinel/deviceSecurity.js` (local host metadata, device registry, untrusted flags) | Remote Android/TV/IoT monitoring requires paired hardware |
| 11 | Automation security supervision | `PASSED` | `server/sentinel/automationGuard.js` (RBAC + threat + AI + file/domain + approval gate) | Integrates with Sprint 03 `approvalManager` |
| 12 | Intrusion alerts & incident response | `PASSED` | `server/sentinel/incidentManager.js` (dedup, severities, notes, ack, escalation) | Disruptive actions require explicit approval |
| 13 | Backup & recovery security | `PASSED` | `server/sentinel/backupSecurity.js` (SHA-256 verify, restore preview, wraps Sprint 03 rollback) | Render `plan: free` disk is ephemeral |
| 14 | SENTINEL Security Center UI | `IMPLEMENTED — NOT FULLY VERIFIED` | `client/src/components/sentinel/SentinelCenter.jsx` (15 tabs wired to `/api/sentinel/*`) | Live browser viewport QA pending (`DevToolsActivePort` absent) |
| 15 | Security testing & hardening | `PASSED` | `tests/sprint04_{sentinel,threats,access,privacy}.test.js` (**9/9 PASS**), 26-file regression (**161 passed / 0 failed / 1 skipped**), build PASS (`index-D20BQe2O.js`) | Physical hardware/browser QA pending |

Existing foundations preserved: `server/dailyPasswordService.js`, `server/core/permissionManager.js`, `server/core/logger.js`, `server/surveillanceService.js`, `client/src/components/SecurityCenterWidget.jsx`, `client/src/components/NetworkRadarWidget.jsx`.

---

## SPRINT 05 — ARGOS ATLAS INTELLIGENCE

**Sprint 05 Release Status:** **`RELEASE READY WITH LIMITATIONS`** (implemented & verified 2027-01-02; **zero new external npm dependencies**; **163 passed / 0 failed / 1 skipped** across 27 sequential test files; client production build PASS `index-CnUmRQAG.js`; OCR requires external engine; Render `plan: free` uses ephemeral storage; live browser QA pending).

| Part | Title | Status | Key Modules / Evidence | Limitations |
|---|---|---|---|---|
| 1 | ARGOS core architecture | `PASSED` | `server/argos/argosManager.js`, `argosRouter.js` | Mounted behind `authGuard` + `getVerifiedCaller` |
| 2 | Public-source OSINT search | `PASSED` | `server/argos/sourceRegistry.js` (wraps `osintService`, deduplicated, SSRF-checked) | Public sources only; no paywall/CAPTCHA bypass |
| 3 | Source registry & reliability scoring | `PASSED` | `sourceRegistry.js` (5 reliability tiers, explainable scores) | Score is not proof of truth |
| 4 | Entity extraction & resolution | `PASSED` | `server/argos/entityEngine.js` (normalization, duplicate warnings, `autoMerged: false`) | Rule-based extraction |
| 5 | Relationship graph & link analysis | `PASSED` | `server/argos/relationshipGraph.js` (`DOCUMENTED` requires `sourceUrl`, vs `HYPOTHESIS`) | Neutrality disclaimer; no guilt implied |
| 6 | Geospatial intelligence | `PASSED` | `server/argos/geoIntelligence.js` (strict coord validation, GeoJSON I/O, uncertainty radius) | Preserves Leaflet & NASA GIBS |
| 7 | Timeline & event analysis | `PASSED` | `server/argos/timelineEngine.js` (`eventDate` vs `publicationDate`, estimated flags, dedup) | Chronology never fabricated |
| 8 | Document & media analysis | `PASSED` | `server/argos/documentAnalysis.js` (reuses SENTINEL `fileSafety` + `aiSecurity`) | OCR requires external engine; no facial recognition |
| 9 | Investigation workspace | `PASSED` | `server/argos/investigationStore.js` (per-user isolated cases, 5 statuses) | Render `plan: free` disk is ephemeral |
| 10 | Evidence provenance & citations | `PASSED` | `investigationStore.js` (SHA-256 hash, retrieval timestamp, annotations, audit trail) | Single-node JSON persistence |
| 11 | Multi-source correlation & planning | `PASSED` | `server/argos/researchPlanner.js` (distinct-domain corroboration check) | Same-domain repeats not counted as independent |
| 12 | Intelligence report generator | `PASSED` | `server/argos/reportBuilder.js` (14 sections, Markdown + real PDF via Sprint 03 `documentEngine`) | Complex layouts require external template engine |
| 13 | Public-source watchlists & alerts | `PASSED` | `server/argos/watchlistManager.js` (blocks `private_individual`, SSRF checks, pause/delete) | Automated background polling not enabled on free tier |
| 14 | ARGOS ATLAS UI Center | `IMPLEMENTED — NOT FULLY VERIFIED` | `client/src/components/argos/ArgosAtlasCenter.jsx` (10 tabs wired to `/api/argos/*`) | Live browser viewport QA pending |
| 15 | Automated testing & verification | `PASSED` | `tests/sprint05_argos.test.js` (**2/2 PASS**), 27-file regression (**163 passed / 0 failed / 1 skipped**), build PASS (`index-CnUmRQAG.js`) | Live browser QA & OCR pending |

Existing foundations preserved: `server/osintService.js`, `server/satelliteService.js`, `server/surveillanceService.js`, `server/intelligenceReportService.js`, `client/src/components/MapsWidget.jsx`, `client/src/components/IntelligenceCommandCenterWidget.jsx`.

---

## SPRINT 06 — JASPER ECOSYSTEM AND HARDWARE

**Sprint 06 Release Status:** **`RELEASE READY WITH LIMITATIONS`** (implemented & verified 2027-01-02; **zero new external npm dependencies**; **165 passed / 0 failed / 1 skipped** across 28 sequential test files; client production build PASS `index-BjcGoJrG.js`; physical Android, Smart TV, Bluetooth BLE, wearable, and ESP32/IoT hardware validation remains pending; Render `plan: free` uses ephemeral storage).

| Part | Title | Status | Key Modules / Evidence | Limitations |
|---|---|---|---|---|
| 1 | Universal device integration architecture | `IMPLEMENTED` / `TESTED WITH MOCK HARDWARE` | `server/ecosystem/deviceRegistry.js`, `ecosystemManager.js`, `ecosystemRouter.js` (9 categories, per-user isolation, duplicate guard, emergency disconnect) | Single-node JSON persistence (`ecosystem_devices.json`) |
| 2 | Android smartphone integration & pairing | `IMPLEMENTED` / `TESTED WITH MOCK HARDWARE` | `server/ecosystem/devicePairing.js`, `deviceAdapters.js` (SHA-256 hashed single-use `jpr_*` tokens, QR payload returned once) | Reuses `client/android/`; physical Android companion test pending |
| 3 | Windows desktop & companion integration | `IMPLEMENTED` / `TESTED WITH MOCK HARDWARE` | `deviceAdapters.js` (reuses Sprint 03 `desktopController` & `appManager`) | Physical GUI/host automation requires interactive Windows desktop |
| 4 | Local/cloud hybrid bridge & heartbeat | `IMPLEMENTED` / `TESTED WITH MOCK HARDWARE` | `server/ecosystem/localBridge.js` (replay-nonce guarded heartbeat, offline-capable vs cloud-dependent matrix) | Requires live local bridge process for remote-to-desktop actions |
| 5 | Smart TV & media control integration | `IMPLEMENTED` / `TESTED WITH MOCK HARDWARE` | `deviceAdapters.js` (reads existing `server/tvController.js` state) | Physical Samsung TV / Jio STB verification pending (`TRANSPORT_UNAVAILABLE` without live device) |
| 6 | IoT, MQTT & Home Assistant integration | `IMPLEMENTED` / `TESTED WITH MOCK HARDWARE` | `server/ecosystem/mqttAdapter.js`, `homeAssistantAdapter.js`, `esp32_jasper_template.ino` (TLS checks, topic/bounds validation, fail-closed HA env gate) | Requires `HOME_ASSISTANT_URL`/`HOME_ASSISTANT_TOKEN`, MQTT broker, or ESP32 hardware |
| 7 | Bluetooth BLE peripheral adapter | `BLOCKED BY EXTERNAL REQUIREMENT` | `deviceAdapters.js` (honestly reports `available: false`) | Native BLE radio / OS module not bundled |
| 8 | Wearable & smartwatch adapter | `BLOCKED BY EXTERNAL REQUIREMENT` | `deviceAdapters.js` (honestly reports `available: false`) | Physical wearable SDK / companion hardware required |
| 9 | Local device discovery & SSRF guard | `IMPLEMENTED` / `TESTED WITH MOCK HARDWARE` | `server/ecosystem/deviceDiscovery.js`, `ecosystemSecurity.js` (RFC-1918/mDNS local-only validation, blocks `169.254.169.254` & public IPs, reuses `lanBridge`) | Native mDNS/SSDP/BLE radios report `false` without host support |
| 10 | Offline messaging & resilient queue | `IMPLEMENTED` / `TESTED WITH MOCK HARDWARE` | `server/ecosystem/localBridge.js` (`ecosystem_offline_queue.json`, per-user isolation) | Render `plan: free` disk is ephemeral |
| 11 | Cross-device automation event rules | `IMPLEMENTED` / `TESTED WITH MOCK HARDWARE` | `server/ecosystem/automationEvents.js` (dedup, non-`notify` actions force `requiresApproval: true`) | Live physical triggers require connected devices |
| 12 | Centralized notification routing hub | `IMPLEMENTED` / `TESTED WITH MOCK HARDWARE` | `server/ecosystem/notificationRouter.js` (priorities, read/unread, dedup, sensitive `lockedScreenPreview` redaction) | Remote push requires `NTFY_*` env configuration |
| 13 | External cloud & service connectors | `IMPLEMENTED` / `TESTED WITH MOCK HARDWARE` | `server/ecosystem/connectorManager.js` (env-only status for `home_assistant`, `mqtt_broker`, `ntfy_push`, `google_ai`, `openai_compat`, `anthropic_claude`) | Credentials stored server-side only; zero keys exposed |
| 14 | Ecosystem Control Center UI | `IMPLEMENTED — NOT FULLY VERIFIED` | `client/src/components/ecosystem/EcosystemControlCenter.jsx` (10 tabs wired to `/api/ecosystem/*`), `JasperOs3Shell.jsx` (`ECO` button) | Live browser viewport QA pending (`DevToolsActivePort` absent) |
| 15 | Ecosystem security & automated testing | `PASSED` | `tests/sprint06_ecosystem.test.js` (**2/2 PASS**), 28-file regression (**165 passed / 0 failed / 1 skipped**), build PASS (`index-BjcGoJrG.js`) | Physical hardware testing pending |

Existing foundations preserved: `server/tvController.js`, `server/phoneController.js`, `server/lanBridge.js`, `server/notificationManager.js`, `electron/`, `client/android/`, `client/src/components/DevicesMasterHubWidget.jsx`, `client/src/components/UniversalTvRemoteWidget.jsx`.

---

## SPRINT 07 — PERSONAL INTELLIGENCE, CONTEXT AWARENESS & ALWAYS-AVAILABLE ASSISTANT

**Sprint 07 Release Status:** **`CONDITIONAL GO`** (implemented & verified 2027-01-02; **zero new external npm dependencies**; client production build PASS `index-CxfzuqCo.js`, `PersonalAssistantCenter-BeclSfpb.js` lazy chunk `15.85 kB`; physical mic/speaker wake-word detection, live weather/news APIs, local OCR/Whisper, and Render persistent storage remain pending/external).

| Part | Title | Status | Key Modules / Evidence | Limitations |
|---|---|---|---|---|
| 1 | Advanced long-term memory engine | `VERIFIED` | `server/personal/memoryCenter.js` (extends Sprint 02 `memoryContextManager`; 5 categories, selective extraction, sensitive block, temp cleanup) | Render `plan: free` disk is ephemeral |
| 2 | Project-aware intelligence | `VERIFIED` | `server/personal/projectContextManager.js` (per-user & cross-project isolation, duplicate guard, auto-match & ambiguity flag) | Single-node JSON persistence |
| 3 | Voice activation & continuous interaction | `IMPLEMENTED — NOT FULLY VERIFIED` | `server/personal/voiceSessionManager.js` (exact 8-state lifecycle, wake word config, privacy invariants, no raw audio stored) | Physical mic/speaker wake-word not hardware-tested |
| 4 | Context awareness engine | `VERIFIED` | `server/personal/contextAwarenessManager.js` (explicit authorized sources, excluded apps, zero covert monitoring) | External desktop/browser bridges require opt-in |
| 5 | Personal daily briefing engine | `TESTED WITH MOCK DATA` | `server/personal/dailyBriefingEngine.js` (honest unavailable weather/news, local calendar & reminders, duplicate delivery guard) | Live weather/news require external APIs/keys |
| 6 | AI personality & behaviour engine | `VERIFIED` | `server/personal/personalityEngine.js` (centralized instruction layer; hard-locked safety/approval/privacy/accuracy invariants) | Single-node JSON persistence |
| 7 | Multimodal intelligence engine | `IMPLEMENTED — NOT FULLY VERIFIED` | `server/personal/multimodalIntelligence.js` (reuses Sprint 02 validator + SENTINEL `fileSafety` & `aiSecurity`, cloud consent gate, fallback) | Local OCR/Whisper binaries not bundled |
| 8–10 | Unified orchestrator, router & lazy UI | `VERIFIED` | `server/personal/personalOrchestrator.js`, `personalRouter.js` (`/api/personal`), `client/src/components/personal/PersonalAssistantCenter.jsx` (`ME` button) | Live browser viewport QA pending |
| 12 | Automated testing | `VERIFIED` | `tests/sprint07_personal.test.js` (**2/2 PASS**) + full 29-file regression suite | Live mic skipped in headless env |

---

## Missing External Config / API Keys / Hardware

| Item | Status | Required For |
|---|---|---|
| `GOOGLE_API_KEY` / `OPENAI_API_KEY` | Configured on Render | Cloud AI inference |
| `JASPER_AUTH_TOKEN` | Configured on Render | Backend auth & credential encryption fallback |
| `NTFY_PASSWORD_TOPIC`, `NTFY_AUTH_TOKEN`, `JASPER_RECOVERY_SECRET` | **Missing (User action on Render)** | Daily rotating password delivery via private ntfy |
| `JASPER_SANDBOX_RUNNER_URL`, `JASPER_SANDBOX_RUNNER_KEY` | **Missing (Requires external Docker VPS)** | Remote code execution sandbox (currently `DISABLED FAIL-CLOSED`) |
| `WINDY_API_KEY` | Optional | Extra webcam provider (5 other providers work keyless) |
| `OLLAMA_URL` / local Ollama daemon | Optional (Local host only) | Offline local LLM inference |
| Persistent disk / PostgreSQL | Optional | Durable logs/tasks across Render redeploys |
| Physical devices (Android, Smart TV, mic, speaker, wearable, IoT) | Required for Sprint 02/06 hardware sign-off | Real-device validation (never claimed from simulated tests) |

---

## Immediate Implementation Plan (Next Steps)

1. **Decision Confirmation:** Confirm continuing on the active **Node.js/Express + React/Vite** production stack (leaving the legacy Python `backend/` untouched).
2. **Git Checkpoint:** Commit and push verified **Sprint 01 Parts 5–7** (after removing test artifact `server/data/core_permission_audit.json`).
3. **Sprint 01 – Part 8 (CORE Security Hardening & Access Control):** Complexity: Medium. Add `/api/core/*` rate limiting, strict owner/RBAC checks, payload/query validation, explicit checks preventing static exposure of `server/data/*`, and automated security test suite (`tests/sprint01_part8_security.test.js`).
4. **Sprint 01 – Part 9 (Frontend Integration & Unified Dashboard):** Complexity: Small–Medium. Add Runtime Preferences + Security Audit viewer inside `CoreControlPanel.jsx` and verify responsive behavior across mobile/desktop.
5. **Sprint 01 – Part 10 (Final Integration & Regression Validation):** Complexity: Medium. Run complete test suite (`tests/*.test.js`), verify live Render deploy, update `JASPER_MASTER_ROADMAP.md`, and formally close Sprint 01 before starting Sprint 02.
