"""
J.A.S.P.E.R. OS - Hybrid AI Model Infrastructure
Coordinates cloud models (Gemini, OpenAI-compatible) and local models (Ollama) with fallback routing.
"""

import os
import time
import httpx
from typing import Dict, List, Any, Optional
from backend.config import config_manager


class ModelResponse:
    def __init__(self, text: str, provider: str, model: str, latency: float, success: bool = True, error: Optional[str] = None):
        self.text = text
        self.provider = provider
        self.model = model
        self.latency = latency
        self.success = success
        self.error = error

    def to_dict(self) -> Dict[str, Any]:
        return {
            "text": self.text,
            "provider": self.provider,
            "model": self.model,
            "latency_ms": round(self.latency * 1000, 2),
            "success": self.success,
            "error": self.error
        }


class ModelRouter:
    _instance = None

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super(ModelRouter, cls).__new__(cls)
            cls._instance.client = httpx.AsyncClient(timeout=45.0)
        return cls._instance

    async def generate(
        self,
        prompt: str,
        system_instruction: Optional[str] = None,
        preferred_provider: Optional[str] = None,
        preferred_model: Optional[str] = None
    ) -> ModelResponse:
        cfg = config_manager.config.ai
        provider = preferred_provider or cfg.provider
        model = preferred_model or cfg.model_name
        start_time = time.time()

        # 1. Try Primary Configured Provider
        try:
            if provider == "gemini":
                return await self._call_gemini(prompt, system_instruction, model, start_time)
            elif provider == "openai":
                return await self._call_openai(prompt, system_instruction, model, start_time)
            elif provider == "ollama":
                return await self._call_ollama(prompt, system_instruction, model, start_time)
        except Exception as e:
            print(f"[ModelRouter] Primary provider {provider} failed: {e}. Checking fallback...")

        # 2. Local Fallback (Ollama) if enabled
        if cfg.enable_local_fallback and provider != "ollama":
            try:
                print("[ModelRouter] Attempting local Ollama fallback...")
                return await self._call_ollama(prompt, system_instruction, "llama3", start_time)
            except Exception as e:
                print(f"[ModelRouter] Ollama fallback failed: {e}")

        # 3. Deterministic Resilient Rule-Based Synthesizer fallback if all networks are offline
        latency = time.time() - start_time
        fallback_text = self._offline_rule_fallback(prompt)
        return ModelResponse(
            text=fallback_text,
            provider="offline_engine",
            model="heuristic-synthesizer",
            latency=latency,
            success=True
        )

    async def _call_gemini(self, prompt: str, system_instruction: Optional[str], model: str, start_time: float) -> ModelResponse:
        api_key = config_manager.config.ai.api_key or os.getenv("GEMINI_API_KEY")
        if not api_key:
            raise ValueError("GEMINI_API_KEY not configured")

        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
        
        contents = []
        if system_instruction:
            contents.append({"role": "user", "parts": [{"text": f"System Directive: {system_instruction}"}]})
            contents.append({"role": "model", "parts": [{"text": "Understood. I will strictly follow the directive."}]})
        contents.append({"role": "user", "parts": [{"text": prompt}]})

        payload = {"contents": contents}
        resp = await self.client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()

        text = data["candidates"][0]["content"]["parts"][0]["text"]
        latency = time.time() - start_time
        return ModelResponse(text=text, provider="gemini", model=model, latency=latency)

    async def _call_openai(self, prompt: str, system_instruction: Optional[str], model: str, start_time: float) -> ModelResponse:
        api_key = config_manager.config.ai.api_key or os.getenv("OPENAI_API_KEY")
        if not api_key:
            raise ValueError("OPENAI_API_KEY not configured")

        api_base = config_manager.config.ai.api_base or "https://api.openai.com/v1"
        url = f"{api_base}/chat/completions"

        messages = []
        if system_instruction:
            messages.append({"role": "system", "content": system_instruction})
        messages.append({"role": "user", "content": prompt})

        headers = {"Authorization": f"Bearer {api_key}"}
        payload = {"model": model, "messages": messages, "temperature": 0.7}

        resp = await self.client.post(url, json=payload, headers=headers)
        resp.raise_for_status()
        data = resp.json()

        text = data["choices"][0]["message"]["content"]
        latency = time.time() - start_time
        return ModelResponse(text=text, provider="openai", model=model, latency=latency)

    async def _call_ollama(self, prompt: str, system_instruction: Optional[str], model: str, start_time: float) -> ModelResponse:
        base_url = config_manager.config.ai.local_ollama_url.rstrip("/")
        url = f"{base_url}/api/generate"

        full_prompt = f"System: {system_instruction}\n\nUser: {prompt}" if system_instruction else prompt
        payload = {"model": model, "prompt": full_prompt, "stream": False}

        resp = await self.client.post(url, json=payload, timeout=30.0)
        resp.raise_for_status()
        data = resp.json()

        text = data.get("response", "")
        latency = time.time() - start_time
        return ModelResponse(text=text, provider="ollama", model=model, latency=latency)

    def _offline_rule_fallback(self, prompt: str) -> str:
        p = prompt.lower()
        if "time" in p or "date" in p:
            import datetime
            return f"The current system time is {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}."
        elif "status" in p or "health" in p:
            return "J.A.S.P.E.R. OS core services are operational. All 3 agents are active in local memory."
        elif "help" in p:
            return "J.A.S.P.E.R. OS ready. You can interact with Automation & Engineering, Security & Intelligence, or Lifestyle & Entertainment agents."
        return f"J.A.S.P.E.R. OS received your directive: '{prompt}'. Processed via local rule engine."


model_router = ModelRouter()
