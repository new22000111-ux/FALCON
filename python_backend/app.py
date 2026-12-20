"""
falcon Agent — Self-Hosted Python Gateway (Starlette, pure Python)

Serves the complete monochrome falcon Agent web UI at GET / along with
real session memory, auth/setup, config, dual-agent coordination, automatic
Agent 1 verification follow-up, and live search + scraping APIs.

Run:
  flacon gateway
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, StreamingResponse
from starlette.routing import Route

from .agents import (
    ExecutorContext,
    WORKSTATION_DIR,
    call_configured_model_with_search_and_scrape,
    crawl_with_rust_or_python,
    ensure_workstation,
    normalize_thinking_level,
    run_agent_1_architect,
    run_agent_2_isolated_executor,
    safe_workstation_path,
    stream_configured_model_with_search_and_scrape,
)

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:
    pass

WEB_UI_PATH = Path(__file__).resolve().parent / "web_ui.html"
SESSIONS: dict[str, str] = {}
CONFIG_PATH = WORKSTATION_DIR / "config" / "agent.json"
AUTH_PATH = WORKSTATION_DIR / "system" / "auth.json"
SESSIONS_DIR = WORKSTATION_DIR / "sessions"
ACTIVE_AGENT2: set[str] = set()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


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


def _session_path(sid: str) -> Path:
    return safe_workstation_path(f"sessions/{sid}.json")


def _load_session(sid: str) -> dict[str, Any] | None:
    p = _session_path(sid)
    if not p.exists():
        return None
    return json.loads(p.read_text(encoding="utf-8"))


def _save_session(record: dict[str, Any]) -> None:
    ensure_workstation()
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    record["updatedAt"] = _now()
    _session_path(record["id"]).write_text(
        json.dumps(record, indent=2, ensure_ascii=False), encoding="utf-8"
    )


def _create_session(title: str = "New Session") -> dict[str, Any]:
    sid = f"ses-{secrets.token_hex(4)}"
    rec: dict[str, Any] = {
        "id": sid,
        "title": title[:60] or "New Session",
        "createdAt": _now(),
        "updatedAt": _now(),
        "messages": [],
        "agentChannel": [],
        "confirmationFile": None,
        "agent2": {
            "status": "idle",
            "followUpStatus": "idle",
            "step": "",
            "progress": 0,
            "confirmationFile": None,
            "targetUrls": [],
            "crawledPages": [],
            "searchSources": [],
            "reportPath": None,
            "latestReport": "",
        },
    }
    _save_session(rec)
    return rec


def _list_sessions() -> list[dict[str, Any]]:
    ensure_workstation()
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    out = []
    for p in SESSIONS_DIR.glob("*.json"):
        try:
            out.append(json.loads(p.read_text(encoding="utf-8")))
        except Exception:
            continue
    out.sort(key=lambda s: s.get("updatedAt", ""), reverse=True)
    return out


# --- Web UI ---

async def index(_: Request) -> HTMLResponse:
    html = WEB_UI_PATH.read_text(encoding="utf-8") if WEB_UI_PATH.exists() else "<h1>falcon Agent</h1>"
    return HTMLResponse(html)


async def health(_: Request) -> JSONResponse:
    return JSONResponse({"name": "falcon Agent", "status": "ok"})


# --- Auth ---

async def auth_status(request: Request) -> JSONResponse:
    ensure_workstation()
    env_active = bool(os.environ.get("FALCON_ADMIN_PASSWORD", ""))
    claimed = AUTH_PATH.exists()
    authed = verify_token(request) is not None
    return JSONResponse(
        {
            "setupRequired": not env_active and not claimed,
            "envPasswordActive": env_active,
            "authenticated": authed,
            "deviceApproved": authed,
        }
    )


async def auth_setup(request: Request) -> JSONResponse:
    ensure_workstation()
    if os.environ.get("FALCON_ADMIN_PASSWORD", "") or AUTH_PATH.exists():
        return JSONResponse({"error": "Already configured"}, status_code=409)
    body = await request.json()
    password = str(body.get("password", ""))
    if len(password) < 6:
        return JSONResponse({"error": "Minimum 6 characters required"}, status_code=400)
    salt = secrets.token_bytes(16)
    AUTH_PATH.write_text(
        json.dumps({"salt": salt.hex(), "hash": _hash_password(password, salt)}),
        encoding="utf-8",
    )
    token = secrets.token_urlsafe(32)
    device_id = f"dev-{secrets.token_hex(4)}"
    SESSIONS[token] = device_id
    return JSONResponse({"token": token, "device_id": device_id})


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


async def logout(request: Request) -> JSONResponse:
    auth = request.headers.get("authorization") or ""
    if auth.startswith("Bearer "):
        SESSIONS.pop(auth.split(" ", 1)[1].strip(), None)
    return JSONResponse({"ok": True})


# --- Config ---

async def get_config(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    return JSONResponse(load_config())


async def update_config(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    new_config = await request.json()
    if "thinkingLevel" in new_config:
        lvl = normalize_thinking_level(str(new_config.get("thinkingLevel") or ""))
        if lvl:
            new_config["thinkingLevel"] = lvl
        else:
            new_config.pop("thinkingLevel", None)
    merged = {**load_config(), **new_config}
    CONFIG_PATH.write_text(json.dumps(merged, indent=2, ensure_ascii=False), encoding="utf-8")
    return JSONResponse(merged)


# --- Sessions & Dual-Agent Coordination ---

async def sessions_list(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    return JSONResponse({"sessions": _list_sessions()})


async def sessions_create(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    body = await request.json()
    return JSONResponse({"session": _create_session(str(body.get("title", "New Session")))})


async def sessions_get(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    rec = _load_session(request.path_params["id"])
    if not rec:
        return JSONResponse({"error": "Session not found"}, status_code=404)
    return JSONResponse({"session": rec})


async def sessions_delete(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    p = _session_path(request.path_params["id"])
    if p.exists():
        p.unlink()
    return JSONResponse({"ok": True})


async def sessions_message(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    sid = request.path_params["id"]
    rec = _load_session(sid)
    if not rec:
        return JSONResponse({"error": "Session not found"}, status_code=404)
    body = await request.json()
    text = str(body.get("text", "")).strip()
    if not text:
        return JSONResponse({"error": "Empty message"}, status_code=400)

    rec["messages"].append({"id": f"u-{secrets.token_hex(3)}", "sender": "user", "text": text, "createdAt": _now()})
    if len(rec["messages"]) == 1 and rec.get("title") == "New Session":
        rec["title"] = text[:42]
    _save_session(rec)

    try:
        sys_prompt = (
            "أنت Agent 1 داخل falcon Agent في جلسة محادثة مستمرة. "
            "لديك البحث الحي والسكرابينغ. ممنوع تخمين أو اختراع الروابط. "
            "كن مباشراً ومختصراً بالعربية."
        )
        reply, scraped = call_configured_model_with_search_and_scrape(
            load_config(),
            sys_prompt,
            json.dumps(
                {
                    "history": rec["messages"][-12:],
                    "agent2_state": rec.get("agent2"),
                    "agent_channel": rec.get("agentChannel", [])[-6:],
                },
                ensure_ascii=False,
            ),
        )
        tools_trace = [
            {"id": f"s-{i}", "name": "scrape_url", "status": "ok", "output": p.get("url", "")}
            for i, p in enumerate(scraped)
        ]
        sources = [{"url": p.get("url", ""), "title": p.get("title", "")} for p in scraped if p.get("url")]
        rec = _load_session(sid) or rec
        rec["messages"].append(
            {
                "id": f"a1-{secrets.token_hex(3)}",
                "sender": "agent1",
                "text": reply,
                "tools": tools_trace,
                "sources": sources,
                "createdAt": _now(),
            }
        )
        _save_session(rec)
        return JSONResponse({"session": rec})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=502)


async def sessions_message_stream(request: Request):
    if not verify_token(request):
        return unauthorized()
    sid = request.path_params["id"]
    rec = _load_session(sid)
    if not rec:
        return JSONResponse({"error": "Session not found"}, status_code=404)
    body = await request.json()
    text = str(body.get("text", "")).strip()
    if not text:
        return JSONResponse({"error": "Empty message"}, status_code=400)

    rec["messages"].append({"id": f"u-{secrets.token_hex(3)}", "sender": "user", "text": text, "createdAt": _now()})
    if len(rec["messages"]) == 1 and rec.get("title") == "New Session":
        rec["title"] = text[:42]
    _save_session(rec)

    cfg = load_config()
    sys_prompt = (
        "أنت Agent 1 داخل falcon Agent في جلسة محادثة مستمرة. "
        "لديك البحث الحي والسكرابينغ. ممنوع تخمين أو اختراع الروابط. "
        "كن مباشراً ومختصراً بالعربية."
    )
    payload = json.dumps(
        {
            "history": rec["messages"][-12:],
            "agent2_state": rec.get("agent2"),
            "agent_channel": rec.get("agentChannel", [])[-6:],
        },
        ensure_ascii=False,
    )

    def event_gen():
        for evt in stream_configured_model_with_search_and_scrape(cfg, sys_prompt, payload):
            if evt.get("type") == "done":
                fresh = _load_session(sid) or rec
                msg = {
                    "id": f"a1-{secrets.token_hex(3)}",
                    "sender": "agent1",
                    "text": evt.get("text", ""),
                    "thoughts": evt.get("thoughts", []),
                    "tools": evt.get("tools", []),
                    "sources": evt.get("sources", []),
                    "createdAt": _now(),
                }
                fresh["messages"].append(msg)
                _save_session(fresh)
                done_evt = {"type": "done", "session": fresh, "message": msg}
                yield f"data: {json.dumps(done_evt, ensure_ascii=False)}\n\n"
            else:
                yield f"data: {json.dumps(evt, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _run_agent2_thread(sid: str, conf_file: str, seed_urls: list[str], cfg: dict[str, Any]) -> None:
    try:
        path = safe_workstation_path(conf_file)
        conf_text = path.read_text(encoding="utf-8") if path.exists() else conf_file
        ctx = ExecutorContext(
            confirmation_file=conf_file,
            confirmation_content=conf_text,
            seed_urls=seed_urls,
            workstation_files=_list_workstation_files(),
        )
        rec = _load_session(sid)
        if rec:
            rec["agent2"]["step"] = "searching_and_scraping"
            rec["agent2"]["progress"] = 50
            rec["agentChannel"].append({"sender": "agent2", "text": f"executing {conf_file}"})
            _save_session(rec)

        report_path = run_agent_2_isolated_executor(ctx, cfg)
        report_text = report_path.read_text(encoding="utf-8")
        rel_report = str(report_path.relative_to(WORKSTATION_DIR))

        rec = _load_session(sid)
        if rec:
            rec["agent2"]["status"] = "completed"
            rec["agent2"]["step"] = "done"
            rec["agent2"]["progress"] = 100
            rec["agent2"]["reportPath"] = rel_report
            rec["agent2"]["latestReport"] = report_text
            rec["agent2"]["followUpStatus"] = "running"
            rec["agentChannel"].append({"sender": "agent2", "text": f"done: {rel_report}"})
            _save_session(rec)

            # Automatic Agent 1 verification & summary follow-up
            summary, _ = call_configured_model_with_search_and_scrape(
                cfg,
                "أنت Agent 1. لقد أنهى Agent 2 عمله الآن. راجع تقريره ولخّصه للمستخدم بوضوح ومباشرة بالعربية مع ذكر أي نقص.",
                json.dumps({"confirmation": conf_text[:4000], "agent2_report": report_text[:6000]}, ensure_ascii=False),
                max_rounds=2,
                max_scrapes=1,
            )
            rec = _load_session(sid) or rec
            rec["messages"].append(
                {
                    "id": f"a1-{secrets.token_hex(3)}",
                    "sender": "agent1",
                    "text": summary,
                    "isFollowUp": True,
                    "createdAt": _now(),
                }
            )
            rec["agent2"]["followUpStatus"] = "done"
            rec["agentChannel"].append({"sender": "agent1", "text": f"verified {rel_report}"})
            _save_session(rec)
    except Exception as exc:
        rec = _load_session(sid)
        if rec:
            rec["agent2"]["status"] = "failed"
            rec["agent2"]["step"] = "error"
            rec["agent2"]["followUpStatus"] = "failed"
            rec["agentChannel"].append({"sender": "agent2", "text": f"error: {exc}"})
            _save_session(rec)
    finally:
        ACTIVE_AGENT2.discard(sid)


async def sessions_agent2_start(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    sid = request.path_params["id"]
    rec = _load_session(sid)
    if not rec:
        return JSONResponse({"error": "Session not found"}, status_code=404)
    if sid in ACTIVE_AGENT2:
        return JSONResponse({"session": rec})

    body = await request.json()
    conf_file = str(body.get("confirmationFile") or rec.get("confirmationFile") or "").strip()
    if not conf_file:
        # Generate Confirmations from latest session context so one click always works
        latest_user = next((m["text"] for m in reversed(rec["messages"]) if m.get("sender") == "user"), "")
        if not latest_user:
            return JSONResponse({"error": "No confirmation file or message yet"}, status_code=400)
        out = run_agent_1_architect(latest_user, [], load_config())
        conf_file = str(out.relative_to(WORKSTATION_DIR))
        rec["confirmationFile"] = conf_file

    ACTIVE_AGENT2.add(sid)
    rec["agent2"] = {
        "status": "running",
        "followUpStatus": "idle",
        "step": "starting",
        "progress": 15,
        "confirmationFile": conf_file,
        "targetUrls": [],
        "crawledPages": [],
        "searchSources": [],
        "reportPath": None,
        "latestReport": "",
    }
    _save_session(rec)
    threading.Thread(
        target=_run_agent2_thread,
        args=(sid, conf_file, [], load_config()),
        daemon=True,
    ).start()
    return JSONResponse({"session": rec})


async def sessions_agent2_message(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    sid = request.path_params["id"]
    rec = _load_session(sid)
    if not rec:
        return JSONResponse({"error": "Session not found"}, status_code=404)
    body = await request.json()
    note = str(body.get("text", "")).strip()
    if note:
        rec["agentChannel"].append({"sender": "agent1", "text": note})
        _save_session(rec)
    return JSONResponse({"session": rec})


# --- Workstation / Direct Endpoints ---

async def list_workstation(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    return JSONResponse(_list_workstation_files())


async def plan_confirmations(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    body = await request.json()
    out = run_agent_1_architect(
        str(body.get("task", "")),
        [str(u) for u in (body.get("seed_urls") or [])],
        load_config(),
    )
    return JSONResponse({"confirmation_file": str(out.relative_to(WORKSTATION_DIR))})


async def execute_isolated(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    body = await request.json()
    confirmation_file = str(body.get("confirmation_file", ""))
    path = safe_workstation_path(confirmation_file)
    if not path.exists():
        return JSONResponse({"error": "Confirmation file not found"}, status_code=404)
    ctx = ExecutorContext(
        confirmation_file=confirmation_file,
        confirmation_content=path.read_text(encoding="utf-8"),
        seed_urls=[str(u) for u in (body.get("seed_urls") or [])],
        workstation_files=_list_workstation_files(),
    )
    report = run_agent_2_isolated_executor(ctx, load_config())
    return JSONResponse({"report_file": str(report.relative_to(WORKSTATION_DIR))})


async def crawl_page(request: Request) -> JSONResponse:
    if not verify_token(request):
        return unauthorized()
    body = await request.json()
    return JSONResponse(crawl_with_rust_or_python(str(body.get("url", ""))))


routes = [
    Route("/", index, methods=["GET"]),
    Route("/api/health", health, methods=["GET"]),
    Route("/api/auth/status", auth_status, methods=["GET"]),
    Route("/api/auth/setup", auth_setup, methods=["POST"]),
    Route("/api/auth/login", login, methods=["POST"]),
    Route("/api/auth/logout", logout, methods=["POST"]),
    Route("/api/config", get_config, methods=["GET"]),
    Route("/api/config", update_config, methods=["PUT"]),
    Route("/api/sessions", sessions_list, methods=["GET"]),
    Route("/api/sessions", sessions_create, methods=["POST"]),
    Route("/api/sessions/{id}", sessions_get, methods=["GET"]),
    Route("/api/sessions/{id}", sessions_delete, methods=["DELETE"]),
    Route("/api/sessions/{id}/message", sessions_message, methods=["POST"]),
    Route("/api/sessions/{id}/message/stream", sessions_message_stream, methods=["POST"]),
    Route("/api/sessions/{id}/agent2/start", sessions_agent2_start, methods=["POST"]),
    Route("/api/sessions/{id}/agent2/message", sessions_agent2_message, methods=["POST"]),
    Route("/api/workstation", list_workstation, methods=["GET"]),
    Route("/api/agents/plan", plan_confirmations, methods=["POST"]),
    Route("/api/agents/execute", execute_isolated, methods=["POST"]),
    Route("/api/crawl", crawl_page, methods=["POST"]),
]

app = Starlette(routes=routes)
