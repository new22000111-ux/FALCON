"""
falcon Agent — ASGI Server (Self-Hosted Python Backend)

Uses Starlette (pure Python, zero pydantic-core) so it runs identically on
Linux/macOS servers AND Android Termux without needing Rust compilation.

Run on any server:
  uvicorn python_backend.app:app --host 0.0.0.0 --port 8080
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
from typing import Any

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from .agents import (
    ExecutorContext,
    WORKSTATION_DIR,
    crawl_with_rust_or_python,
    ensure_workstation,
    run_agent_1_architect,
    run_agent_2_isolated_executor,
    safe_workstation_path,
)

SESSIONS: dict[str, str] = {}
CONFIG_PATH = WORKSTATION_DIR / "config" / "agent.json"
AUTH_PATH = WORKSTATION_DIR / "system" / "auth.json"


def _hash_password(password: str, salt: bytes) -> str:
    return hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1).hex()


def verify_token(request: Request) -> str | None:
    auth = request.headers.get("authorization") or ""
    if not auth.startswith("Bearer "):
        return None
    token = auth.split(" ", 1)[1].strip()
    return SESSIONS.get(token)


def unauthorized() -> JSONResponse:
    return JSONResponse({"error": "Unauthorized"}, status_code=401)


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


def _list_workstation_files() -> list[str]:
    ensure_workstation()
    return sorted(
        str(p.relative_to(WORKSTATION_DIR))
        for p in WORKSTATION_DIR.rglob("*")
        if p.is_file()
    )


async def login(request: Request) -> JSONResponse:
    ensure_workstation()
    body = await request.json()
    password = str(body.get("password", ""))
    env_pw = os.environ.get("FALCON_ADMIN_PASSWORD", "")
    valid = False
    if env_pw:
        valid = hmac.compare_digest(password, env_pw)
    elif AUTH_PATH.exists():
        stored = json.loads(AUTH_PATH.read_text(encoding="utf-8"))
        salt = bytes.fromhex(stored["salt"])
        digest = _hash_password(password, salt)
        valid = hmac.compare_digest(digest, stored["hash"])
    if not valid:
        return JSONResponse({"error": "Invalid credentials"}, status_code=401)

    token = secrets.token_urlsafe(32)
    device_id = f"dev-{secrets.token_hex(4)}"
    SESSIONS[token] = device_id
    return JSONResponse({"token": token, "device_id": device_id})


async def get_config(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    return JSONResponse(load_config())


async def update_config(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    new_config = await request.json()
    merged = {**load_config(), **new_config}
    CONFIG_PATH.write_text(json.dumps(merged, indent=2, ensure_ascii=False), encoding="utf-8")
    return JSONResponse(merged)


async def list_workstation(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    return JSONResponse(_list_workstation_files())


async def plan_confirmations(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    body = await request.json()
    task = str(body.get("task", ""))
    seed_urls = [str(u) for u in (body.get("seed_urls") or [])]
    out = run_agent_1_architect(task, seed_urls, load_config())
    return JSONResponse({"confirmation_file": str(out.relative_to(WORKSTATION_DIR))})


async def execute_isolated(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    body = await request.json()
    confirmation_file = str(body.get("confirmation_file", ""))
    seed_urls = [str(u) for u in (body.get("seed_urls") or [])]
    path = safe_workstation_path(confirmation_file)
    if not path.exists():
        return JSONResponse({"error": "Confirmation file not found"}, status_code=404)
    ctx = ExecutorContext(
        confirmation_file=confirmation_file,
        confirmation_content=path.read_text(encoding="utf-8"),
        seed_urls=seed_urls,
        workstation_files=_list_workstation_files(),
    )
    report = run_agent_2_isolated_executor(ctx, load_config())
    return JSONResponse({"report_file": str(report.relative_to(WORKSTATION_DIR))})


async def crawl_page(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    body = await request.json()
    return JSONResponse(crawl_with_rust_or_python(str(body.get("url", ""))))


async def health(_: Request) -> JSONResponse:
    return JSONResponse({"name": "falcon Agent", "status": "ok"})


routes = [
    Route("/", health, methods=["GET"]),
    Route("/api/auth/login", login, methods=["POST"]),
    Route("/api/config", get_config, methods=["GET"]),
    Route("/api/config", update_config, methods=["PUT"]),
    Route("/api/workstation", list_workstation, methods=["GET"]),
    Route("/api/agents/plan", plan_confirmations, methods=["POST"]),
    Route("/api/agents/execute", execute_isolated, methods=["POST"]),
    Route("/api/crawl", crawl_page, methods=["POST"]),
]

app = Starlette(routes=routes)
