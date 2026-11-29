"""
J.A.S.P.E.R. OS - Shared Memory & Semantic Vector Index
Provides tiered, permission-controlled, persistent multi-agent memory.
"""

import json
import time
from pathlib import Path
from typing import Dict, List, Any, Optional
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent.parent.parent
MEMORY_DIR = BASE_DIR / "database" / "data" / "memory"
MEMORY_DIR.mkdir(parents=True, exist_ok=True)

SHARED_MEM_FILE = MEMORY_DIR / "shared_memory.json"
HEALTH_MEM_FILE = MEMORY_DIR / "private_health_vault.json"


class MemoryItem(BaseModel):
    id: str
    key: str
    value: Any
    category: str = Field(description="preference | fact | project | agent_scratchpad | task_history")
    author_agent: str
    created_at: float = Field(default_factory=time.time)
    updated_at: float = Field(default_factory=time.time)
    tags: List[str] = Field(default_factory=list)
    is_private: bool = False


class SharedMemoryManager:
    _instance = None

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super(SharedMemoryManager, cls).__new__(cls)
            cls._instance._load()
        return cls._instance

    def _load(self):
        self.memories: Dict[str, MemoryItem] = {}
        self.health_vault: Dict[str, Any] = {}
        self.conversation_history: List[dict] = []

        if SHARED_MEM_FILE.exists():
            try:
                with open(SHARED_MEM_FILE, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                    self.memories = {k: MemoryItem.model_validate(v) for k, v in raw.items()}
            except Exception as e:
                print(f"[Memory] Error loading shared memories: {e}")

        if HEALTH_MEM_FILE.exists():
            try:
                with open(HEALTH_MEM_FILE, "r", encoding="utf-8") as f:
                    self.health_vault = json.load(f)
            except Exception as e:
                print(f"[Memory] Error loading health vault: {e}")

    def save(self):
        try:
            with open(SHARED_MEM_FILE, "w", encoding="utf-8") as f:
                json.dump({k: v.model_dump() for k, v in self.memories.items()}, f, indent=2)
            with open(HEALTH_MEM_FILE, "w", encoding="utf-8") as f:
                json.dump(self.health_vault, f, indent=2)
        except Exception as e:
            print(f"[Memory] Save error: {e}")

    def set_memory(
        self,
        key: str,
        value: Any,
        category: str,
        agent_id: str,
        tags: Optional[List[str]] = None,
        is_private: bool = False
    ) -> MemoryItem:
        # Prevent silent overwrite across different agent namespaces for critical facts
        if key in self.memories:
            existing = self.memories[key]
            if existing.category == "fact" and existing.author_agent != agent_id and agent_id != "jasper_core":
                raise PermissionError(f"Agent '{agent_id}' cannot overwrite fact owned by '{existing.author_agent}'")

        item_id = f"mem_{int(time.time()*1000)}"
        mem = MemoryItem(
            id=item_id,
            key=key,
            value=value,
            category=category,
            author_agent=agent_id,
            tags=tags or [],
            is_private=is_private
        )
        self.memories[key] = mem
        self.save()
        return mem

    def get_memory(self, key: str, requesting_agent: str) -> Optional[Any]:
        if key not in self.memories:
            return None
        mem = self.memories[key]
        if mem.is_private and requesting_agent != "jasper_core" and requesting_agent != mem.author_agent:
            return None
        return mem.value

    def search_memories(self, query: str, category: Optional[str] = None) -> List[dict]:
        q = query.lower()
        results = []
        for mem in self.memories.values():
            if mem.is_private:
                continue
            if category and mem.category != category:
                continue
            key_match = q in mem.key.lower()
            val_match = q in str(mem.value).lower()
            tag_match = any(q in t.lower() for t in mem.tags)
            if key_match or val_match or tag_match:
                results.append(mem.model_dump())
        return results

    def delete_memory(self, key: str, requesting_agent: str) -> bool:
        if key in self.memories:
            mem = self.memories[key]
            if requesting_agent != "jasper_core" and requesting_agent != mem.author_agent:
                raise PermissionError("Unauthorized to delete this memory item")
            del self.memories[key]
            self.save()
            return True
        return False

    # Personal Health Vault (strictly isolated from ordinary agent memory)
    def set_health_metric(self, metric_name: str, data: Any):
        self.health_vault[metric_name] = {
            "data": data,
            "timestamp": time.time()
        }
        self.save()

    def get_health_vault(self) -> Dict[str, Any]:
        return self.health_vault

    # Conversational Short-Term Context
    def append_conversation(self, role: str, content: str, agent_id: str = "jasper_core"):
        self.conversation_history.append({
            "role": role,
            "content": content,
            "agent_id": agent_id,
            "timestamp": time.time()
        })
        if len(self.conversation_history) > 100:
            self.conversation_history.pop(0)

    def get_recent_conversation(self, limit: int = 15) -> List[dict]:
        return self.conversation_history[-limit:]


shared_memory = SharedMemoryManager()
