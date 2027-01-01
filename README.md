# J.A.S.P.E.R. OS

A hybrid local/cloud personal AI operating system built with **Node.js 20 + Express**, **React 18 + Vite**, **Capacitor Android**, and **Electron**.

## Architecture

- **Production Backend:** Node.js 20 + Express (`server/server.js`) with Helmet security headers, rate limiting, owner-based RBAC, and atomic JSON persistence (`server/data/*.json`, `server/os4/storage.js`).
- **Frontend:** React 18 + Vite + Tailwind CSS (`client/src/`), with `React.lazy` code-splitting for all six Sprint 01–06 control centers.
- **Desktop & Mobile:** Electron shell (`electron/`) and Capacitor Android project (`client/android/`).
- **Six Integrated Sprints:**
  1. **Sprint 01 — JASPER CORE:** Central orchestrator, agent communication protocol (v1.1), hybrid local/cloud router, 4-level permission & approval gate, persistent task manager, logging & health monitoring, rate limiting & RBAC.
  2. **Sprint 02 — Intelligence Engine:** Multi-provider model manager, 13-category intent classifier, isolated long-term memory, context budgeting, honest voice status, multimodal validation, verified research citations.
  3. **Sprint 03 — Autonomous Automation:** Desktop/app abstraction, file CRUD with SHA-256 rollback, browser allowlist/SSRF guard, safe `execFile` terminal runner, PDF/DOCX/CSV/XLSX generation, persistent scheduler, approval gates.
  4. **Sprint 04 — SENTINEL Security Engine:** Event monitor, deterministic threat detection, hashed sessions & CSRF, 5-role RBAC, file safety heuristics, prompt-injection defense, privacy redaction, AES-256-GCM secret management, incident response.
  5. **Sprint 05 — ARGOS ATLAS:** Public-source OSINT search, reliability scoring, entity resolution (no auto-merge), attributed relationship graph, GeoJSON intelligence, timelines, SHA-256 evidence provenance, 14-section report + PDF builder, watchlists (blocks private-individual monitoring).
  6. **Sprint 06 — Ecosystem & Hardware:** Device registry, SHA-256 single-use pairing tokens, local-only SSRF-guarded discovery, replay-guarded bridge heartbeat, offline queue, automation rules, sensitive notification redaction, MQTT/Home Assistant/ESP32 adapters, 10-tab Ecosystem Control Center.
  7. **Sprint 07 — Personal Intelligence & Context Awareness:** Structured long-term memory center (reusing Sprint 02), project-aware context engine, 8-state voice activation & privacy lifecycle, authorized-only context awareness, daily briefing with local calendar/reminders & duplicate guard, centralized personality engine with locked safety invariants, unified multimodal engine (reusing SENTINEL file/AI safety), and lazy-loaded 8-tab Personal Intelligence Center (`ME`).

> Note: A legacy Python prototype exists in `backend/`, `core/`, and `agents/`. Production runs entirely on Node.js/Express (`render.yaml`, `npm run start:prod`).

## Quick Start

```bash
# Install root, server, and client dependencies & build frontend
npm run install-all

# Run backend (default port 3001)
npm run server

# Run Vite frontend dev server (port 5173)
npm run client

# Production build & start
npm run build:client
npm run start:prod
```

## Testing

```bash
# Run full sequential regression suite (Windows-safe)
npm test
```

Latest verified regression run (commit `b789c77`, 28 test files, `--test-concurrency=1`):
**166 total | 165 passed | 0 failed | 1 skipped** (live mic capture skipped in headless environment).

## Key Environment Variables

| Variable | Required | Purpose |
|---|---|---|
| `JASPER_AUTH_TOKEN` | **Yes (prod)** | Strong backend auth token (fails closed if missing/weak in production) |
| `GOOGLE_API_KEY` | Cloud AI | Google Gemini cloud inference |
| `OPENAI_API_KEY` | Optional | OpenAI-compatible inference |
| `ANTHROPIC_API_KEY` | Optional | Anthropic Claude inference |
| `OLLAMA_URL` | Optional | Local offline Ollama LLM daemon |
| `NTFY_PASSWORD_TOPIC` / `NTFY_AUTH_TOKEN` / `JASPER_RECOVERY_SECRET` | Optional | Daily rotating password delivery via private ntfy |
| `HOME_ASSISTANT_URL` / `HOME_ASSISTANT_TOKEN` | Optional | Home Assistant integration (fails closed when unset) |
| `JASPER_SANDBOX_RUNNER_URL` / `JASPER_SANDBOX_RUNNER_KEY` | Optional | External isolated code sandbox runner (remains `DISABLED FAIL-CLOSED` when unset) |
| `WINDY_API_KEY` | Optional | Extra webcam provider in ARGOS |

Never commit `.env` files, API keys, or runtime `server/data/*.json` files.

## Deployment & Important Limitations

- **Render (`render.yaml`):** Configured on `plan: free` (`NODE_VERSION=20.18.0`, `./render-build.sh`, `npm run start:prod`). **Ephemeral disk** resets JSON/JSONL persistence on redeploy unless a Persistent Disk or PostgreSQL is attached.
- **Physical Hardware:** Android, Smart TV, Bluetooth BLE, wearable, and ESP32/MQTT integrations are tested with mock hardware/adapters only; physical hardware verification is still required before claiming real-device support.
- See [JASPER_RELEASE_READINESS.md](JASPER_RELEASE_READINESS.md), [JASPER_MASTER_ROADMAP.md](JASPER_MASTER_ROADMAP.md), and [DEPLOYMENT.md](DEPLOYMENT.md) for full details.
