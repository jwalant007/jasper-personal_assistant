"""
AGENT 03: JASPER LIFESTYLE & ENTERTAINMENT
Everyday companion of J.A.S.P.E.R. OS
Handles Personal Assistant conversations, Messaging with Smart Auto-Reply, Entertainment & Spotify,
Financial Market Learning Tutor, Productivity, and Creative Studio / 3D Hologram.
"""

import time
from typing import Dict, Any, List, Optional
from pydantic import BaseModel, Field

from core.models.router import model_router
from core.event_bus.bus import event_bus
from core.memory.shared_memory import shared_memory


class LifestyleAgent:
    def __init__(self):
        self.agent_id = "lifestyle"
        self.name = "JASPER Lifestyle & Entertainment"
        self.auto_reply_enabled = False
        self.auto_reply_whitelist = ["Family", "VIP Clients"]
        self.notes: List[dict] = []
        self.reminders: List[dict] = []

    async def execute_task(self, subtask) -> Any:
        prompt = subtask.parameters.get("prompt", subtask.description)
        action = subtask.action
        p = prompt.lower()

        if "music" in p or "spotify" in p or "play" in p:
            return await self.handle_entertainment(prompt)
        elif "message" in p or "whatsapp" in p or "reply" in p:
            return await self.handle_messaging(prompt)
        elif "crypto" in p or "stock" in p or "market" in p or "tutor" in p:
            return await self.market_learning_tutor(prompt)
        elif "reminder" in p or "note" in p or "todo" in p:
            return await self.handle_productivity(prompt)
        elif "hologram" in p or "3d" in p or "creative" in p:
            return await self.handle_creative_studio(prompt)
        else:
            return await self.conversational_companion(prompt)

    async def handle_entertainment(self, prompt: str) -> str:
        await event_bus.publish("media:playback_state", {"status": "playing", "query": prompt})
        return f"Entertainment Directive: Audio synthesis routed to active media device. Cueing playlist for '{prompt}'."

    async def handle_messaging(self, prompt: str) -> str:
        # Requires confirmation if actually sending
        return (
            f"Messaging Hub Directive: Prepared authorized reply draft for '{prompt}'. "
            f"Smart Auto-Reply mode: {'ACTIVE' if self.auto_reply_enabled else 'STANDBY'}."
        )

    async def market_learning_tutor(self, query: str) -> str:
        """
        Educational Financial Market Tutor (Strictly Non-Trading, Pure Learning).
        """
        prompt = (
            f"You are the JASPER Financial Market Education Tutor.\n"
            f"Student Query: '{query}'\n"
            f"Explain clearly with fundamental and technical principles, risk warnings, and clear terminology."
        )
        resp = await model_router.generate(prompt, system_instruction="Educate on financial concepts responsibly with zero financial advice claims.")
        return resp.text

    async def handle_productivity(self, prompt: str) -> str:
        note_id = f"note_{int(time.time())}"
        note = {"id": note_id, "content": prompt, "created_at": time.time()}
        self.notes.append(note)
        shared_memory.set_memory(
            key=f"user_note_{note_id}",
            value=prompt,
            category="agent_scratchpad",
            agent_id=self.agent_id
        )
        return f"Productivity node updated. Saved note: '{prompt[:60]}...'"

    async def handle_creative_studio(self, prompt: str) -> str:
        return (
            f"Creative Studio: Holographic visual avatar state updated. "
            f"Ready for interactive 3D rendering and video script synthesis for '{prompt}'."
        )

    async def conversational_companion(self, prompt: str) -> str:
        recent_context = shared_memory.get_recent_conversation(limit=5)
        context_str = "\n".join([f"{c['role']}: {c['content']}" for c in recent_context])
        
        full_prompt = f"Conversation History:\n{context_str}\n\nUser: {prompt}"
        resp = await model_router.generate(
            prompt=full_prompt,
            system_instruction="You are JASPER Lifestyle & Entertainment, a refined, witty, loyal, and exceptionally capable AI personal companion."
        )
        return resp.text


lifestyle_agent = LifestyleAgent()
