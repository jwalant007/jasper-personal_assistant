"""
J.A.S.P.E.R. OS - Unified REST API Routers
Provides modular, clean endpoints for Core, Agents, Devices, Memory, Security, and Settings.
"""

from fastapi import APIRouter, HTTPException, Depends, Header
from pydantic import BaseModel
from typing import Dict, Any, List, Optional
import time

from core.coordinator.jasper_core import jasper_core
from core.permissions.policy import permission_enforcer
from core.memory.shared_memory import shared_memory
from core.event_bus.bus import event_bus
from backend.config import config_manager
from agents.automation.agent import automation_agent
from agents.security.agent import security_agent
from agents.lifestyle.agent import lifestyle_agent

router = APIRouter()

# Register agents with Jasper Core
jasper_core.register_agent("automation", automation_agent)
jasper_core.register_agent("security", security_agent)
jasper_core.register_agent("lifestyle", lifestyle_agent)


class ChatRequest(BaseModel):
    message: str
    session_id: Optional[str] = "default"
    confirmation_token: Optional[str] = None


class ConfirmRequest(BaseModel):
    token: str


class ConfigUpdateRequest(BaseModel):
    settings: Dict[str, Any]


# ── 1. SYSTEM HEALTH & DIAGNOSTICS ──────────────────────────────────────────
@router.get("/system/health")
async def get_system_health():
    return {
        "status": "OPERATIONAL",
        "app_name": config_manager.config.system.app_name,
        "version": config_manager.config.system.version,
        "active_model_provider": config_manager.config.ai.provider,
        "active_model": config_manager.config.ai.model_name,
        "agents": {
            "automation": "ONLINE",
            "security": "ONLINE",
            "lifestyle": "ONLINE"
        },
        "devices_connected": len(automation_agent.devices),
        "security_status": security_agent.get_security_status(),
        "memory_records": len(shared_memory.memories),
        "timestamp": time.time()
    }


# ── 2. CORE CHAT & TASK ORCHESTRATION ────────────────────────────────────────
@router.post("/chat")
async def chat_with_jasper(req: ChatRequest):
    if not req.message.strip():
        raise HTTPException(status_code=400, detail="Empty directive.")
    
    plan = await jasper_core.process_user_request(
        user_prompt=req.message,
        session_id=req.session_id,
        user_token=req.confirmation_token
    )
    return plan


# ── 3. PERMISSION CONFIRMATION GATE ─────────────────────────────────────────
@router.post("/permissions/confirm")
async def confirm_action(req: ConfirmRequest):
    success = permission_enforcer.confirm_action(req.token)
    if not success:
        raise HTTPException(status_code=404, detail="Invalid or expired confirmation token.")
    return {"status": "CONFIRMED", "token": req.token}


# ── 4. DEVICE MANAGEMENT CENTER ─────────────────────────────────────────────
@router.get("/devices")
async def get_device_center():
    return {
        "devices": automation_agent.get_devices(),
        "count": len(automation_agent.devices)
    }


# ── 5. MEMORY MANAGEMENT CENTER ─────────────────────────────────────────────
@router.get("/memory")
async def get_memories(q: Optional[str] = None, category: Optional[str] = None):
    if q:
        results = shared_memory.search_memories(q, category)
    else:
        results = [m.model_dump() for m in shared_memory.memories.values() if not m.is_private]
    return {
        "memories": results,
        "conversations": shared_memory.get_recent_conversation(limit=25)
    }


# ── 6. ARGOS ATLAS & OSINT INTELLIGENCE ──────────────────────────────────────
@router.get("/osint/atlas")
async def get_argos_atlas(target: str = "Global"):
    result = await security_agent.query_osint_atlas(target)
    return {
        "target": target,
        "intelligence": result,
        "satellite_layers": [
            {"id": "trueColor", "name": "MODIS Terra/Aqua True Color", "source": "NASA GIBS"},
            {"id": "blackMarble", "name": "Earth at Night / Black Marble", "source": "NASA GIBS / VIIRS"},
            {"id": "radar", "name": "Precipitation & Weather Radar", "source": "RainViewer Live"}
        ],
        "confidence": "HIGH",
        "open_source_verified": True
    }


# ── 7. CONFIGURATION & SETTINGS WIZARD ──────────────────────────────────────
@router.get("/config")
async def get_configuration():
    return config_manager.get_masked_config()


@router.put("/config")
async def update_configuration(req: ConfigUpdateRequest):
    updated = config_manager.update_config(req.settings)
    return {"status": "SUCCESS", "config": config_manager.get_masked_config()}


# ── 8. SECURITY AUDIT LOGS ──────────────────────────────────────────────────
@router.get("/security/audit")
async def get_security_audit():
    return {
        "logs": permission_enforcer.get_recent_audit_logs(),
        "alerts": [a.model_dump() for a in security_agent.alerts]
    }
