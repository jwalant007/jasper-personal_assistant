"""
J.A.S.P.E.R. OS - 3-Tier Permission & Security Policy Enforcement
Backend-enforced security checks, authorization gates, and audit trails.
"""

from enum import Enum
from typing import Dict, Any, Optional
from pydantic import BaseModel, Field
import time
import json
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent.parent
AUDIT_LOG_FILE = BASE_DIR / "database" / "data" / "security_audit.jsonl"
AUDIT_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)


class PermissionTier(str, Enum):
    LEVEL_1_AUTONOMOUS = "L1_AUTONOMOUS"
    LEVEL_2_CONFIRMATION = "L2_CONFIRMATION"
    LEVEL_3_EXPLICIT_AUTHORISATION = "L3_EXPLICIT_AUTHORISATION"


class ActionRiskRegistry:
    """Classifies system operations into permission risk tiers."""
    
    TIER_MAP = {
        # Level 1: Autonomous / Safe Read-Only
        "system:read_telemetry": PermissionTier.LEVEL_1_AUTONOMOUS,
        "osint:search": PermissionTier.LEVEL_1_AUTONOMOUS,
        "weather:get": PermissionTier.LEVEL_1_AUTONOMOUS,
        "satellite:fetch_tiles": PermissionTier.LEVEL_1_AUTONOMOUS,
        "memory:read": PermissionTier.LEVEL_1_AUTONOMOUS,
        "media:playback_control": PermissionTier.LEVEL_1_AUTONOMOUS,
        "reminder:create": PermissionTier.LEVEL_1_AUTONOMOUS,
        "notes:create": PermissionTier.LEVEL_1_AUTONOMOUS,
        "finance:view_budget": PermissionTier.LEVEL_1_AUTONOMOUS,
        
        # Level 2: Confirmation Required (Moderate Risk / Modifies state)
        "code:execute_sandbox": PermissionTier.LEVEL_2_CONFIRMATION,
        "code:write_file": PermissionTier.LEVEL_2_CONFIRMATION,
        "message:send": PermissionTier.LEVEL_2_CONFIRMATION,
        "device:pair": PermissionTier.LEVEL_2_CONFIRMATION,
        "device:send_command": PermissionTier.LEVEL_2_CONFIRMATION,
        "package:install": PermissionTier.LEVEL_2_CONFIRMATION,
        "workflow:execute": PermissionTier.LEVEL_2_CONFIRMATION,
        "memory:write": PermissionTier.LEVEL_2_CONFIRMATION,
        
        # Level 3: Explicit Authorisation (High Risk / Destructive / Financial)
        "system:shutdown": PermissionTier.LEVEL_3_EXPLICIT_AUTHORISATION,
        "system:reboot": PermissionTier.LEVEL_3_EXPLICIT_AUTHORISATION,
        "file:delete": PermissionTier.LEVEL_3_EXPLICIT_AUTHORISATION,
        "security:pen_test": PermissionTier.LEVEL_3_EXPLICIT_AUTHORISATION,
        "finance:initiate_transfer": PermissionTier.LEVEL_3_EXPLICIT_AUTHORISATION,
        "config:reset_system": PermissionTier.LEVEL_3_EXPLICIT_AUTHORISATION,
        "device:remote_wipe": PermissionTier.LEVEL_3_EXPLICIT_AUTHORISATION,
    }

    @classmethod
    def get_tier(cls, action_name: str) -> PermissionTier:
        return cls.TIER_MAP.get(action_name, PermissionTier.LEVEL_2_CONFIRMATION)


class PermissionRequest(BaseModel):
    action: str
    agent_id: str
    target: Optional[str] = None
    parameters: Dict[str, Any] = Field(default_factory=dict)
    reason: Optional[str] = None
    session_id: Optional[str] = None


class PermissionDecision(BaseModel):
    allowed: bool
    tier: PermissionTier
    requires_user_confirmation: bool
    confirmation_token: Optional[str] = None
    message: str
    timestamp: float = Field(default_factory=time.time)


class PermissionEnforcer:
    _instance = None

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super(PermissionEnforcer, cls).__new__(cls)
            cls._instance.pending_confirmations = {}
        return cls._instance

    def evaluate(self, request: PermissionRequest, user_token: Optional[str] = None) -> PermissionDecision:
        tier = ActionRiskRegistry.get_tier(request.action)
        
        if tier == PermissionTier.LEVEL_1_AUTONOMOUS:
            self._log_audit(request, allowed=True, tier=tier, status="AUTONOMOUS_APPROVED")
            return PermissionDecision(
                allowed=True,
                tier=tier,
                requires_user_confirmation=False,
                message=f"Action '{request.action}' executed autonomously (Level 1 Safe)."
            )
        
        # Check if user already provided confirmation token
        if user_token and user_token in self.pending_confirmations:
            pending = self.pending_confirmations.pop(user_token)
            if pending["action"] == request.action and (time.time() - pending["created_at"]) < 300:
                self._log_audit(request, allowed=True, tier=tier, status="USER_CONFIRMED")
                return PermissionDecision(
                    allowed=True,
                    tier=tier,
                    requires_user_confirmation=False,
                    message=f"Action '{request.action}' confirmed and authorized by user."
                )

        # Generate pending confirmation for L2 or L3
        import secrets
        token = secrets.token_hex(16)
        self.pending_confirmations[token] = {
            "action": request.action,
            "agent_id": request.agent_id,
            "tier": tier,
            "parameters": request.parameters,
            "created_at": time.time()
        }

        self._log_audit(request, allowed=False, tier=tier, status="AWAITING_CONFIRMATION", token=token)
        
        warning_msg = (
            f"Action '{request.action}' requires user approval ({tier.value})." 
            if tier == PermissionTier.LEVEL_2_CONFIRMATION else 
            f"CRITICAL: Action '{request.action}' requires explicit authorization ({tier.value})."
        )

        return PermissionDecision(
            allowed=False,
            tier=tier,
            requires_user_confirmation=True,
            confirmation_token=token,
            message=warning_msg
        )

    def confirm_action(self, token: str) -> bool:
        if token in self.pending_confirmations:
            # Token remains valid for consumption by evaluate
            return True
        return False

    def _log_audit(self, request: PermissionRequest, allowed: bool, tier: PermissionTier, status: str, token: str = None):
        entry = {
            "timestamp": time.time(),
            "action": request.action,
            "agent_id": request.agent_id,
            "target": request.target,
            "tier": tier.value,
            "allowed": allowed,
            "status": status,
            "token": token
        }
        try:
            with open(AUDIT_LOG_FILE, "a", encoding="utf-8") as f:
                f.write(json.dumps(entry) + "\n")
        except Exception as e:
            print(f"[AuditLogger] Failed to write entry: {e}")

    def get_recent_audit_logs(self, limit: int = 50) -> list[dict]:
        logs = []
        if not AUDIT_LOG_FILE.exists():
            return logs
        try:
            with open(AUDIT_LOG_FILE, "r", encoding="utf-8") as f:
                lines = f.readlines()
                for line in reversed(lines[-limit:]):
                    if line.strip():
                        logs.append(json.loads(line))
        except Exception as e:
            print(f"[AuditLogger] Read error: {e}")
        return logs


permission_enforcer = PermissionEnforcer()
