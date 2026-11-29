"""
J.A.S.P.E.R. OS - Central Configuration System
Handles environment variables, secrets encryption/masking, and dynamic module configuration.
"""

import os
import json
from pathlib import Path
from typing import Dict, Any, Optional
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "database" / "data"
CONFIG_FILE = DATA_DIR / "jasper_config.json"

DATA_DIR.mkdir(parents=True, exist_ok=True)


class SystemSettings(BaseModel):
    app_name: str = "J.A.S.P.E.R. OS"
    version: str = "2.0.0"
    environment: str = Field(default="development", description="development | production")
    host: str = "0.0.0.0"
    port: int = 8000
    cors_origins: list[str] = ["*"]
    auth_token: str = Field(default="jasper-dev-token", description="Global bearer authentication token")


class AIProviderConfig(BaseModel):
    provider: str = Field(default="gemini", description="gemini | openai | ollama | custom")
    model_name: str = "gemini-2.5-flash"
    api_key: Optional[str] = None
    api_base: Optional[str] = None
    temperature: float = 0.7
    max_tokens: int = 4096
    local_ollama_url: str = "http://localhost:11434"
    enable_local_fallback: bool = True


class SecurityConfig(BaseModel):
    strict_permissions: bool = True
    audit_logging: bool = True
    allow_sandbox_exec: bool = True
    trusted_devices: list[str] = []


class JasperConfig(BaseModel):
    system: SystemSettings = Field(default_factory=SystemSettings)
    ai: AIProviderConfig = Field(default_factory=AIProviderConfig)
    security: SecurityConfig = Field(default_factory=SecurityConfig)
    active_agents: list[str] = ["automation", "security", "lifestyle"]
    enabled_modules: list[str] = [
        "coding_sandbox",
        "device_manager",
        "workflow_engine",
        "cyber_sentry",
        "argos_atlas",
        "health_monitor",
        "money_saving",
        "messaging",
        "entertainment",
        "financial_tutor",
        "creative_studio"
    ]


class ConfigManager:
    _instance = None

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super(ConfigManager, cls).__new__(cls)
            cls._instance._config = cls._instance._load_config()
        return cls._instance

    def _load_config(self) -> JasperConfig:
        config = JasperConfig()

        # Load from environment variables
        env_token = os.getenv("JASPER_AUTH_TOKEN")
        if env_token:
            config.system.auth_token = env_token

        gemini_key = os.getenv("GEMINI_API_KEY")
        if gemini_key:
            config.ai.api_key = gemini_key

        openai_key = os.getenv("OPENAI_API_KEY")
        if openai_key and not gemini_key:
            config.ai.provider = "openai"
            config.ai.model_name = "gpt-4o"
            config.ai.api_key = openai_key

        # If persistent json config exists, merge it
        if CONFIG_FILE.exists():
            try:
                with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    config = JasperConfig.model_validate(data)
            except Exception as e:
                print(f"[ConfigManager] Warning loading {CONFIG_FILE}: {e}")

        return config

    @property
    def config(self) -> JasperConfig:
        return self._config

    def update_config(self, new_data: Dict[str, Any]) -> JasperConfig:
        current_dict = self._config.model_dump()
        self._deep_update(current_dict, new_data)
        self._config = JasperConfig.model_validate(current_dict)
        self.save_config()
        return self._config

    def _deep_update(self, base: dict, updates: dict):
        for k, v in updates.items():
            if isinstance(v, dict) and k in base and isinstance(base[k], dict):
                self._deep_update(base[k], v)
            else:
                base[k] = v

    def save_config(self):
        try:
            with open(CONFIG_FILE, "w", encoding="utf-8") as f:
                json.dump(self._config.model_dump(), f, indent=2)
        except Exception as e:
            print(f"[ConfigManager] Error saving config: {e}")

    def get_masked_config(self) -> Dict[str, Any]:
        """Returns configuration with sensitive keys masked for UI display."""
        data = self._config.model_dump()
        if data["ai"]["api_key"]:
            key = data["ai"]["api_key"]
            data["ai"]["api_key"] = f"{key[:4]}...{key[-4:]}" if len(key) > 8 else "***"
        if data["system"]["auth_token"]:
            token = data["system"]["auth_token"]
            data["system"]["auth_token"] = f"{token[:3]}...{token[-3:]}" if len(token) > 6 else "***"
        return data


config_manager = ConfigManager()
