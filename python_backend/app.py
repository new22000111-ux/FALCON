"""
falcon Agent — FastAPI Server (Self-Hosted Python Backend)

Run on any server:
  uvicorn python_backend.app:app --host 0.0.0.0 --port 8080
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel

from .agents import (
    ExecutorContext,
    WORKSTATION_DIR,
    crawl_with_rust_or_python,
    ensure_workstation,
    run_agent_1_architect,
    run_agent_2_isolated_executor,
    safe_workstation_path,
)

app = FastAPI(title="falcon Agent Backend", version="1.0.0")
SESSIONS: dict[str, str] = {}
CONFIG_PATH = WORKSTATION_DIR / "config" / "agent.json"
AUTH_PATH = WORKSTATION_DIR / "system" / "auth.json"
DEVICES_PATH = WORKSTATION_DIR / "system" / "devices.json"


def _hash_password(password: str, salt: bytes) -> str:
    return hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1).hex()


def verify_token(authorization: str | None = Header(default=None)) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Unauthorized")
    token = authorization.split(" ", 1)[1].strip()
    device_id = SESSIONS.get(token)
    if not device_id:
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    return device_id


def load_config() -> dict[str, Any]:
    ensure_workstation()
    if not CONFIG_PATH.exists():
        default = {
            "provider": "gemini",
            "model": "gemini-helium",
            "thinkingLevel": "medium",
            "maxCrawlDepth": 2,
            "maxPagesPerRun": 6,
            "respectRobotsTxt": True,
        }
        CONFIG_PATH.write_text(json.dumps(default, indent=2), encoding="utf-8")
        return default
    return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))


class LoginRequest(BaseModel):
    password: str
    device_label: str = "Remote Device"


class PlanRequest(BaseModel):
    task: str
    seed_urls: list[str] = []


class ExecuteRequest(BaseModel):
    confirmation_file: str
    seed_urls: list[str] = []


class CrawlRequest(BaseModel):
    url: str


@app.post("/api/auth/login")
def login(body: LoginRequest) -> dict[str, Any]:
    ensure_workstation()
    env_pw = os.environ.get("FALCON_ADMIN_PASSWORD", "")
    valid = False
    if env_pw:
        valid = hmac.compare_digest(body.password, env_pw)
    elif AUTH_PATH.exists():
        stored = json.loads(AUTH_PATH.read_text(encoding="utf-8"))
        salt = bytes.fromhex(stored["salt"])
        digest = _hash_password(body.password, salt)
        valid = hmac.compare_digest(digest, stored["hash"])
    if not valid:
        raise HTTPException(status_code=401, detail="Invalid credentials")

    token = secrets.token_urlsafe(32)
    device_id = f"dev-{secrets.token_hex(4)}"
    SESSIONS[token] = device_id
    return {"token": token, "device_id": device_id}


@app.get("/api/config")
def get_config(_: str = Depends(verify_token)) -> dict[str, Any]:
    return load_config()


@app.put("/api/config")
def update_config(new_config: dict[str, Any], _: str = Depends(verify_token)) -> dict[str, Any]:
    merged = {**load_config(), **new_config}
    CONFIG_PATH.write_text(json.dumps(merged, indent=2, ensure_ascii=False), encoding="utf-8")
    return merged


@app.get("/api/workstation")
def list_workstation(_: str = Depends(verify_token)) -> list[str]:
    ensure_workstation()
    return sorted(
        str(p.relative_to(WORKSTATION_DIR))
        for p in WORKSTATION_DIR.rglob("*")
        if p.is_file()
    )


@app.post("/api/agents/plan")
def plan_confirmations(body: PlanRequest, _: str = Depends(verify_token)) -> dict[str, str]:
    out = run_agent_1_architect(body.task, body.seed_urls, load_config())
    return {"confirmation_file": str(out.relative_to(WORKSTATION_DIR))}


@app.post("/api/agents/execute")
def execute_isolated(body: ExecuteRequest, _: str = Depends(verify_token)) -> dict[str, str]:
    path = safe_workstation_path(body.confirmation_file)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Confirmation file not found")
    files = list_workstation()
    ctx = ExecutorContext(
        confirmation_file=body.confirmation_file,
        confirmation_content=path.read_text(encoding="utf-8"),
        seed_urls=body.seed_urls,
        workstation_files=files,
    )
    report = run_agent_2_isolated_executor(ctx, load_config())
    return {"report_file": str(report.relative_to(WORKSTATION_DIR))}


@app.post("/api/crawl")
def crawl_page(body: CrawlRequest, _: str = Depends(verify_token)) -> dict[str, Any]:
    return crawl_with_rust_or_python(body.url)
