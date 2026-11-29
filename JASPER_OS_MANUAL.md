# J.A.S.P.E.R. OS — Master Operating Manual & Architecture Guide
**Version**: 2.0.0-PROD  
**System Architecture**: Modular Hybrid AI Operating Environment  
**Core Framework**: FastAPI, WebSockets, Event Bus, 3-Tier Security Policy, React & Vite

---

## 1. System Overview

**J.A.S.P.E.R. OS** is an autonomous personal AI operating environment engineered to manage digital workflows, orchestrate connected devices, monitor system security, and deliver an intuitive desktop and mobile companion interface.

### The Core Triad
1. **JASPER CORE**: Central coordinator and task decomposition engine. Analyzes user directives, maps tasks to specialist agents, enforces permission tiers, and synthesizes unified responses.
2. **Three Specialised Agents**:
   - **Agent 01: Automation & Engineering**: Autonomous software development pipeline (`Request → Plan → Generate → Test → Debug → Review`), universal device management (PC, Android ADB, Smart TV, IoT), and workflow DAG automation.
   - **Agent 02: Security & Intelligence**: Real-time cybersecurity sentry, network auditing, **ARGOS ATLAS** open-source geospatial intelligence (NASA GIBS, Overpass, Open-Meteo), isolated personal wellness vault, and money-saving analytics.
   - **Agent 03: Lifestyle & Entertainment**: Conversational companion, messaging with configurable smart auto-reply whitelist rules, media & Spotify playback, non-trading market learning tutor, and creative studio with 3D holographic avatar.
3. **Shared Memory Infrastructure**:
   - Short-term conversational context ring buffer.
   - Persistent cross-agent knowledge base (`facts`, `projects`, `preferences`, `agent_scratchpads`).
   - Anti-overwrite protection preventing one agent from silently overriding another agent's critical facts.
   - Private personal health vault strictly segregated from ordinary agent queries.

---

## 2. 3-Tier Security & Permission Policy

Every operation executed by an agent or workflow passes through the backend permission gate:

- **Level 1 (Autonomous)**: Safe read-only actions (telemetry, weather, public satellite overlays, local reminders, playback controls). Executed immediately.
- **Level 2 (Confirmation Required)**: State-modifying operations (sending messages, sandbox code execution, device pairing, modifying files). Triggers a temporary confirmation token requiring user approval.
- **Level 3 (Explicit Authorisation)**: High-risk or destructive operations (system shutdown/reboot, file deletion, financial parameter edits, network penetration tests). Requires explicit confirmation via modal or cryptographic token.

---

## 3. Directory Layout

```
jasper-assistant/
├── backend/
│   ├── api/routes.py            # FastAPI REST endpoints
│   ├── config.py                # Pydantic configuration & secret masking
│   ├── main.py                  # Server entrypoint with WebSockets & static mount
├── core/
│   ├── coordinator/jasper_core.py  # Central Task Orchestrator & Router
│   ├── permissions/policy.py       # L1/L2/L3 Policy Enforcer & Audit Logger
│   ├── event_bus/bus.py            # Asynchronous Pub/Sub & WebSocket Dispatcher
│   ├── memory/shared_memory.py     # Multi-Agent Shared Memory & Health Vault
│   └── models/router.py            # Hybrid Model Router (Cloud + Local Ollama)
├── agents/
│   ├── automation/agent.py      # Coding pipeline, device management, workflows
│   ├── security/agent.py        # Cyber sentry, ARGOS ATLAS, health, savings
│   └── lifestyle/agent.py       # Assistant, messaging, media, market tutor
├── client/
│   ├── src/components/JasperOsWorkspace.jsx  # Futuristic OS UI
│   ├── src/components/MapsWidget.jsx         # Spatial Maps & ARGOS ATLAS
│   └── src/App.jsx                           # Application shell
├── tests/test_jasper_os.py      # Automated pytest validation suite
├── start-jasper-os.bat          # Windows launcher
├── start-jasper-os.sh           # Linux / macOS launcher
└── backups/legacy_data_backup/  # Historical data backup & configs
```

---

## 4. Quick Start & Execution

### Starting the Server
On Windows:
```cmd
start-jasper-os.bat
```
On Linux / macOS:
```bash
./start-jasper-os.sh
```

Or manually with Python:
```bash
.venv/Scripts/python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
```

### Running Automated Tests
```bash
.venv/Scripts/python -m pytest -v tests/test_jasper_os.py
```
*(All 4 automated unit and orchestration tests pass with 100% success).*
