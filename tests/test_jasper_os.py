"""
J.A.S.P.E.R. OS - Automated Test Suite
Verifies Core Coordinator, 3-Tier Permissions, Shared Memory, Event Bus, and All 3 Agents.
"""

import pytest
import asyncio
import time

from core.permissions.policy import permission_enforcer, PermissionRequest, PermissionTier
from core.memory.shared_memory import shared_memory
from core.event_bus.bus import event_bus
from core.coordinator.jasper_core import jasper_core
from agents.automation.agent import automation_agent
from agents.security.agent import security_agent
from agents.lifestyle.agent import lifestyle_agent


@pytest.fixture(autouse=True)
def setup_agents():
    jasper_core.register_agent("automation", automation_agent)
    jasper_core.register_agent("security", security_agent)
    jasper_core.register_agent("lifestyle", lifestyle_agent)


def test_permission_tier_evaluation():
    # Level 1 Safe Action should be allowed autonomously
    l1_req = PermissionRequest(action="system:read_telemetry", agent_id="security")
    dec_l1 = permission_enforcer.evaluate(l1_req)
    assert dec_l1.allowed is True
    assert dec_l1.tier == PermissionTier.LEVEL_1_AUTONOMOUS
    assert dec_l1.requires_user_confirmation is False

    # Level 2 Moderate Action should require confirmation
    l2_req = PermissionRequest(action="code:execute_sandbox", agent_id="automation")
    dec_l2 = permission_enforcer.evaluate(l2_req)
    assert dec_l2.allowed is False
    assert dec_l2.tier == PermissionTier.LEVEL_2_CONFIRMATION
    assert dec_l2.requires_user_confirmation is True
    assert dec_l2.confirmation_token is not None

    # Level 3 Destructive Action must require explicit authorization
    l3_req = PermissionRequest(action="system:shutdown", agent_id="automation")
    dec_l3 = permission_enforcer.evaluate(l3_req)
    assert dec_l3.allowed is False
    assert dec_l3.tier == PermissionTier.LEVEL_3_EXPLICIT_AUTHORISATION
    assert dec_l3.requires_user_confirmation is True


def test_shared_memory_boundaries():
    # Test setting and reading normal shared memory
    mem = shared_memory.set_memory(
        key="test_fact_key",
        value="Target destination is Mumbai",
        category="fact",
        agent_id="automation"
    )
    assert mem.key == "test_fact_key"
    val = shared_memory.get_memory("test_fact_key", "lifestyle")
    assert val == "Target destination is Mumbai"

    # Test prevention of silent overwrite of critical facts by another agent
    with pytest.raises(PermissionError):
        shared_memory.set_memory(
            key="test_fact_key",
            value="Malicious overwrite",
            category="fact",
            agent_id="lifestyle"
        )

    # Test health vault isolation
    shared_memory.set_health_metric("heart_rate_bpm", 72)
    vault = shared_memory.get_health_vault()
    assert "heart_rate_bpm" in vault
    assert vault["heart_rate_bpm"]["data"] == 72


@pytest.mark.asyncio
async def test_event_bus_dispatch():
    received_events = []

    def on_event(event):
        received_events.append(event)

    event_bus.subscribe("test:topic", on_event)
    await event_bus.publish("test:topic", {"payload": "ok"})
    
    # Allow async loop to settle
    await asyncio.sleep(0.05)
    assert len(received_events) > 0
    assert received_events[-1].data["payload"] == "ok"


@pytest.mark.asyncio
async def test_jasper_core_orchestration():
    # Test general query delegation
    plan = await jasper_core.process_user_request("What is the current system health and status?")
    assert plan["status"] == "completed"
    assert len(plan["subtasks"]) > 0
    assert plan["final_response"] is not None

    # Test device query delegation to automation agent
    dev_plan = await jasper_core.process_user_request("Check status of all connected devices")
    assert dev_plan["status"] == "completed"
    assert any(st["assigned_agent"] == "automation" for st in dev_plan["subtasks"])
