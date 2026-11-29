"""
J.A.S.P.E.R. CORE - Central Orchestration & Intelligent Coordinator
Decomposes complex requests, delegates work across the 3 specialised agents,
enforces permission boundaries, tracks tasks, and handles error recovery.
"""

import time
import asyncio
from typing import Dict, List, Any, Optional
from pydantic import BaseModel, Field

from core.event_bus.bus import event_bus
from core.memory.shared_memory import shared_memory
from core.permissions.policy import permission_enforcer, PermissionRequest
from core.models.router import model_router


class SubTask(BaseModel):
    task_id: str
    description: str
    assigned_agent: str  # automation | security | lifestyle
    action: str
    parameters: Dict[str, Any] = Field(default_factory=dict)
    status: str = Field(default="pending", description="pending | in_progress | completed | failed | awaiting_confirmation")
    result: Optional[Any] = None
    error: Optional[str] = None
    confirmation_token: Optional[str] = None


class OrchestrationPlan(BaseModel):
    plan_id: str
    user_request: str
    primary_agent: str
    subtasks: List[SubTask] = Field(default_factory=list)
    created_at: float = Field(default_factory=time.time)
    status: str = Field(default="planned", description="planned | executing | completed | failed")
    final_response: Optional[str] = None


class JasperCore:
    _instance = None

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super(JasperCore, cls).__new__(cls)
            cls._instance.active_plans: Dict[str, OrchestrationPlan] = {}
            cls._instance.agent_registry: Dict[str, Any] = {}
        return cls._instance

    def register_agent(self, agent_id: str, agent_instance: Any):
        self.agent_registry[agent_id] = agent_instance
        print(f"[JasperCore] Registered agent: {agent_id}")

    async def process_user_request(self, user_prompt: str, session_id: str = "default", user_token: Optional[str] = None) -> Dict[str, Any]:
        """
        Main entrypoint:
        1. Store conversational memory.
        2. Analyze & decompose request.
        3. Check permissions.
        4. Delegate to agents.
        5. Aggregate and synthesize response.
        """
        shared_memory.append_conversation("user", user_prompt, "user")
        await event_bus.publish("core:request_received", {"prompt": user_prompt, "session_id": session_id})

        # Step 1: Decompose request into subtasks and select agents
        plan = await self._decompose_request(user_prompt)
        self.active_plans[plan.plan_id] = plan

        await event_bus.publish("core:plan_created", plan.model_dump())

        # Step 2: Execute subtasks with safety gates
        results = []
        for subtask in plan.subtasks:
            subtask.status = "in_progress"
            await event_bus.publish("task:update", subtask.model_dump())

            # Evaluate permission
            perm_req = PermissionRequest(
                action=subtask.action,
                agent_id=subtask.assigned_agent,
                parameters=subtask.parameters,
                reason=subtask.description
            )
            decision = permission_enforcer.evaluate(perm_req, user_token=user_token)

            if not decision.allowed:
                subtask.status = "awaiting_confirmation"
                subtask.confirmation_token = decision.confirmation_token
                subtask.error = decision.message
                await event_bus.publish("task:update", subtask.model_dump())
                
                # Halt execution for explicit user confirmation
                plan.status = "awaiting_confirmation"
                plan.final_response = f"Action paused for safety: {decision.message}. Token: {decision.confirmation_token}"
                return plan.model_dump()

            # Execute via assigned agent
            agent = self.agent_registry.get(subtask.assigned_agent)
            if agent:
                try:
                    res = await agent.execute_task(subtask)
                    subtask.result = res
                    subtask.status = "completed"
                    results.append(f"[{subtask.assigned_agent.upper()}] {res}")
                except Exception as e:
                    subtask.status = "failed"
                    subtask.error = str(e)
                    results.append(f"[{subtask.assigned_agent.upper()} ERROR] {str(e)}")
            else:
                # Direct synthetic handling if agent instance not yet registered
                subtask.result = f"Task '{subtask.description}' acknowledged by {subtask.assigned_agent}."
                subtask.status = "completed"
                results.append(subtask.result)

            await event_bus.publish("task:update", subtask.model_dump())

        # Step 3: Synthesize final unified response
        plan.status = "completed"
        synthesis_prompt = (
            f"User requested: '{user_prompt}'\n"
            f"Agent Execution Findings:\n" + "\n".join(results) + "\n\n"
            f"Synthesize a clear, futuristic, executive-level response for the user as J.A.S.P.E.R. Core."
        )
        ai_resp = await model_router.generate(
            prompt=synthesis_prompt,
            system_instruction="You are J.A.S.P.E.R. Core, the central AI operating environment coordinator. Speak with polished, professional intelligence and clarity."
        )
        plan.final_response = ai_resp.text

        shared_memory.append_conversation("assistant", plan.final_response, "jasper_core")
        await event_bus.publish("core:response_ready", {"plan_id": plan.plan_id, "response": plan.final_response})

        return plan.model_dump()

    async def _decompose_request(self, user_prompt: str) -> OrchestrationPlan:
        plan_id = f"plan_{int(time.time()*1000)}"
        p = user_prompt.lower()

        subtasks = []

        # Detection for Agent 01: Automation & Engineering
        if any(w in p for w in ["code", "program", "build", "debug", "test", "device", "pc", "phone", "tv", "restart", "shutdown", "workflow"]):
            if "code" in p or "build" in p:
                action = "code:execute_sandbox"
            elif any(w in p for w in ["status", "list", "check", "scan", "telemetry"]):
                action = "system:read_telemetry"
            else:
                action = "device:send_command"
            subtasks.append(SubTask(
                task_id=f"st_{len(subtasks)+1}",
                description=f"Technical & Automation operation for: {user_prompt}",
                assigned_agent="automation",
                action=action,
                parameters={"prompt": user_prompt}
            ))

        # Detection for Agent 02: Security & Intelligence
        if any(w in p for w in ["security", "hack", "osint", "satellite", "argos", "atlas", "map", "firewall", "vulnerability", "health", "budget", "money", "save"]):
            action = "osint:search" if "osint" in p or "search" in p or "satellite" in p or "argos" in p else "security:pen_test" if "hack" in p else "system:read_telemetry"
            subtasks.append(SubTask(
                task_id=f"st_{len(subtasks)+1}",
                description=f"Security/Geospatial/Intelligence operation: {user_prompt}",
                assigned_agent="security",
                action=action,
                parameters={"prompt": user_prompt}
            ))

        # Detection for Agent 03: Lifestyle & Entertainment
        if any(w in p for w in ["music", "song", "spotify", "play", "message", "chat", "email", "crypto", "stock", "learn", "note", "task", "reminder"]):
            action = "media:playback_control" if "music" in p or "spotify" in p else "message:send" if "message" in p else "reminder:create"
            subtasks.append(SubTask(
                task_id=f"st_{len(subtasks)+1}",
                description=f"Lifestyle & Companion operation: {user_prompt}",
                assigned_agent="lifestyle",
                action=action,
                parameters={"prompt": user_prompt}
            ))

        # Fallback to general conversational assistant if no specific keywords
        if not subtasks:
            subtasks.append(SubTask(
                task_id="st_1",
                description="Conversational assistance & knowledge query",
                assigned_agent="lifestyle",
                action="system:read_telemetry",
                parameters={"prompt": user_prompt}
            ))

        primary = subtasks[0].assigned_agent if subtasks else "lifestyle"
        return OrchestrationPlan(
            plan_id=plan_id,
            user_request=user_prompt,
            primary_agent=primary,
            subtasks=subtasks
        )


jasper_core = JasperCore()
