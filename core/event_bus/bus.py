"""
J.A.S.P.E.R. OS - Asynchronous Event Bus & Real-Time IPC
Enables decoupled, reactive communication between agents, subsystems, and WebSocket clients.
"""

import asyncio
import json
import time
from typing import Dict, List, Callable, Any, Optional
from pydantic import BaseModel, Field


class JasperEvent(BaseModel):
    topic: str
    source: str
    data: Dict[str, Any]
    timestamp: float = Field(default_factory=time.time)
    event_id: Optional[str] = None


class EventBus:
    _instance = None

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super(EventBus, cls).__new__(cls)
            cls._instance.subscribers: Dict[str, List[Callable]] = {}
            cls._instance.ws_clients: List[Any] = []
            cls._instance.history: List[JasperEvent] = []
            cls._instance.max_history = 200
        return cls._instance

    def subscribe(self, topic: str, callback: Callable):
        if topic not in self.subscribers:
            self.subscribers[topic] = []
        self.subscribers[topic].append(callback)

    def unsubscribe(self, topic: str, callback: Callable):
        if topic in self.subscribers and callback in self.subscribers[topic]:
            self.subscribers[topic].remove(callback)

    def register_ws(self, ws: Any):
        if ws not in self.ws_clients:
            self.ws_clients.append(ws)

    def unregister_ws(self, ws: Any):
        if ws in self.ws_clients:
            self.ws_clients.remove(ws)

    async def publish(self, topic: str, data: Dict[str, Any], source: str = "core"):
        event = JasperEvent(topic=topic, source=source, data=data)
        
        # Append to ring buffer
        self.history.append(event)
        if len(self.history) > self.max_history:
            self.history.pop(0)

        # 1. Dispatch to in-process subscribers
        callbacks = self.subscribers.get(topic, []) + self.subscribers.get("*", [])
        for cb in callbacks:
            try:
                if asyncio.iscoroutinefunction(cb):
                    asyncio.create_task(cb(event))
                else:
                    cb(event)
            except Exception as e:
                print(f"[EventBus] Error dispatching callback for {topic}: {e}")

        # 2. Broadcast to connected WebSockets
        if self.ws_clients:
            payload = event.model_dump_json()
            dead_clients = []
            for client in self.ws_clients:
                try:
                    await client.send_text(payload)
                except Exception:
                    dead_clients.append(client)
            for dead in dead_clients:
                self.unregister_ws(dead)

    def get_recent_events(self, topic_filter: Optional[str] = None, limit: int = 50) -> List[dict]:
        events = self.history
        if topic_filter:
            events = [e for e in events if e.topic == topic_filter or topic_filter in e.topic]
        return [e.model_dump() for e in reversed(events[-limit:])]


event_bus = EventBus()
