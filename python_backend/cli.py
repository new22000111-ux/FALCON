"""
falcon Agent — Terminal CLI

Commands:
  flacon           (interactive terminal session)
  flacon setup     (model/provider setup)
  flacon gateway   (server + browser via bin/flacon)
"""

from __future__ import annotations

import json
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    load_dotenv()
except ImportError:
    pass

from .agents import (
    ExecutorContext,
    WORKSTATION_DIR,
    ensure_workstation,
    run_agent_1_architect,
    run_agent_2_isolated_executor,
    call_configured_model_with_search_and_scrape,
)

FALCON_ASCII = """
⠀⠀⠀⠀⢀⣀⠀⠤⣄⡀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⣤⣄⣀⠉⠙⠲⢄⡀⠈⠐⠠⢀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⣽⣯⡻⢯⡛⠢⠈⢉⠛⠦⣀⠀⠀⠈⠓⠲⢤⣀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠙⢮⠛⠆⠉⠀⢄⡀⠀⠻⠛⠳⠦⣀⠀⠀⠀⠈⠙⠲⢶⣤⣀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠘⢯⡃⠀⠈⠻⢶⡭⠂⠀⠀⠀⢲⡲⠿⢦⣄⡀⠀⠀⠀⠈⠙⠛⠷⠦⣤⠤⣄⣀⡀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠈⠀⠀⠊⢑⠤⣒⢶⣄⠀⠀⠙⠀⠰⡶⠭⠷⠦⢀⣀⣀⣀⣀⣀⠀⠀⠀⠈⠹⠷⣶⡤⣄⣀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⢌⡚⢕⡮⣕⡂⠀⠀⠀⡉⠂⠲⡂⢹⡿⣧⠙⠿⣍⠙⠯⣝⠿⣿⣶⠶⣥⣭⣿⣏⡻⠖⢦⣤⣀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠉⠲⢿⣷⣯⣇⢶⠈⠪⣶⢝⢷⣄⡙⠪⣝⡳⢮⣙⢓⣠⣽⡂⢽⣒⠲⢝⣿⣿⠿⢿⣾⣯⣞⣛⣓⢶⣤⣀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠈⠙⠻⢦⡹⡇⣈⠑⢽⡮⣻⢄⠈⠫⢒⢠⡛⠶⢬⣟⡒⠭⡩⠈⠳⠿⣜⡏⠹⡇⢸⣟⣿⣿⣶⣿⣟⣲⣄⡀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠈⠳⢦⣄⡙⠇⣠⠉⠪⡓⠄⠈⣖⠄⠯⣓⠒⠦⠬⠑⢏⡩⢽⡋⢆⡘⠻⠧⠻⠌⡏⢣⢿⣳⡻⢿⡷⣿⣷⣄⡀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠐⠶⣽⣷⣾⣶⠆⣀⠀⢲⠻⣕⠀⠓⡭⢍⣒⣆⠘⢄⠤⢳⣇⠗⢍⢷⢣⠢⡨⡀⠃⠁⠛⠂⣅⠯⣿⡿⣿⣦⡀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢭⣽⣿⣿⣯⢠⡀⠑⠮⡙⠦⡈⠳⡂⠼⢧⠑⢤⠔⢉⢷⣍⢖⢓⢴⣣⡐⢈⢿⣷⣗⠐⢣⡉⠄⣋⣿⣷⣄⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠈⠉⢭⣽⣿⡟⢤⡀⠀⠀⠀⠀⠙⠦⡉⣓⣚⠲⢇⠔⠹⢉⡟⡵⢻⣆⡂⠀⢿⢿⣷⡈⠙⣄⠉⠉⠀⠟⢷⡀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠉⢥⣤⣙⣳⣄⠀⠀⠪⡘⠌⠲⣒⠠⠘⢠⠊⡠⠒⡠⠉⠕⠛⠊⠀⠙⠙⣷⠀⢻⠀⠘⠐⢉⣘⢚⣦⡀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠈⢻⣿⣿⣿⣿⣄⠀⠀⠀⠀⠤⢍⣙⠒⠀⠉⠀⠁⠀⠀⠀⠁⠀⠀⣠⠏⣼⣿⣀⠀⠀⠐⠈⠀⢻⣿⣦⣄⡀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠉⠛⣿⠛⠃⣴⡖⢹⡆⢰⡄⢀⡀⢀⠐⠒⠲⠒⠀⠀⠒⠒⢋⣡⣚⣿⣿⣿⠂⠀⠀⠀⠀⠀⠹⡛⢿⣿⣦⡀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠈⠑⠢⠘⠻⠄⣿⣌⢿⡌⢷⡼⣦⣑⣤⠾⠦⠒⣦⣚⣾⡷⣿⣿⣿⣿⢀⣤⢐⢳⣤⠀⠀⠘⠲⣍⠿⣿⣆⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠛⠻⢄⡀⠉⠀⠻⢌⣳⢼⡻⣾⣟⡛⢫⠭⠿⣾⣿⣿⣿⣿⣿⣿⣿⣾⣿⣿⡆⠀⠺⠑⠊⡒⠀⣼⡆⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣾⠰⣤⣽⣳⣿⣷⣿⡅⠀⢠⣙⣿⡻⢿⣶⣿⣿⣿⣿⣿⠿⠛⠁⠀⠀⠀⠚⣿⣤⣿⡇⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢸⣿⡟⢿⣼⣟⣿⣿⣿⣷⠀⠀⢀⡄⠉⠛⠻⠿⣿⣿⣿⣧⣤⣄⣀⣤⣤⣽⣍⠛⢿⣾⣿⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣾⠻⣾⣿⡿⣿⣭⣿⣿⠀⢰⣿⡁⠀⠀⠀⠀⠀⠀⠀⠀⠀⠉⠉⠉⠉⠁⠘⠷⡈⠃⡙⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⡿⢟⢻⣿⢿⣿⣿⣿⣿⣆⠸⣿⡧⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠉⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢻⣿⠻⢿⡟⣻⣿⡿⠿⣤⣀⠈⠳⢦⣄⡀⠀⠀⠀⠀⣀⣀⣀⡀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠘⠋⣿⠿⢱⠟⠉⠀⠐⠻⢿⣷⣶⣤⣤⣙⣛⣲⣴⠿⠻⢆⣠⣅⣠⣀⡀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠈⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣙⠛⢿⣿⡻⣷⢶⣶⣦⣤⣥⣤⣙⠃⠹⡄⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⠶⣿⡛⠀⢤⡙⠿⣶⣤⣁⠀⠉⠙⠓⠀⢱⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠈⢀⠉⠀⠀⠐⠤⠀⠀⠙⠇⠱⡀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠈⠑⠀⠀⠀⠀⠀⠀⠀⠀⠀⠁⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
"""

CONFIG_FILE = WORKSTATION_DIR / "config" / "agent.json"
SESSIONS_DIR = WORKSTATION_DIR / "sessions"


def load_config() -> dict:
    ensure_workstation()
    if CONFIG_FILE.exists():
        return json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
    return {
        "provider": "gemini",
        "model": "gemini-helium",
        "maxCrawlDepth": 2,
        "maxPagesPerRun": 5,
    }


def interactive_setup() -> None:
    print(FALCON_ASCII)
    current = load_config()
    provider = input(f"provider [{current.get('provider', 'gemini')}]: ").strip() or current.get("provider", "gemini")
    model = input(f"model [{current.get('model', 'gemini-helium')}]: ").strip() or current.get("model", "gemini-helium")
    depth = input(f"crawl depth [{current.get('maxCrawlDepth', 2)}]: ").strip() or str(current.get("maxCrawlDepth", 2))
    pages = input(f"max pages [{current.get('maxPagesPerRun', 5)}]: ").strip() or str(current.get("maxPagesPerRun", 5))
    data = {
        "provider": provider,
        "model": model,
        "maxCrawlDepth": int(depth),
        "maxPagesPerRun": int(pages),
        "respectRobotsTxt": True,
    }
    CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")
    print(f"saved {CONFIG_FILE}")


def new_session() -> tuple[str, dict]:
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    sid = f"ses-{uuid.uuid4().hex[:8]}"
    record = {"id": sid, "messages": [], "agentChannel": [], "confirmationFile": None}
    (SESSIONS_DIR / f"{sid}.json").write_text(json.dumps(record, indent=2), encoding="utf-8")
    return sid, record


def save_session(record: dict) -> None:
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    (SESSIONS_DIR / f"{record['id']}.json").write_text(json.dumps(record, indent=2, ensure_ascii=False), encoding="utf-8")


def interactive_terminal() -> None:
    ensure_workstation()
    print(FALCON_ASCII)
    print("falcon Agent")
    sid, session = new_session()
    print(f"session: {sid}\n")

    active_agent = "agent1"

    while True:
        try:
            raw = input(f"falcon[{active_agent}]> ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break

        if not raw:
            continue
        if raw in ("exit", "quit"):
            break
        if raw in ("setup", "config"):
            interactive_setup()
            continue
        if raw in ("/session", "/sessions", "session", "sessions"):
            existing = sorted(SESSIONS_DIR.glob("*.json")) if SESSIONS_DIR.exists() else []
            for p in existing[-10:]:
                mark = "*" if p.stem == sid else " "
                print(f"{mark} {p.stem}")
            print("/session new | /session use <id>")
            continue
        if raw in ("/session new", "/sessions new", "session new"):
            sid, session = new_session()
            active_agent = "agent1"
            print(f"session: {sid}")
            continue
        if raw.startswith("/session use ") or raw.startswith("/sessions use "):
            target_id = raw.split()[-1].strip()
            target_path = SESSIONS_DIR / f"{target_id}.json"
            if target_path.exists():
                sid = target_id
                session = json.loads(target_path.read_text(encoding="utf-8"))
                print(f"active: {sid}")
            else:
                print("session not found")
            continue
        if raw in ("/agent", "agent"):
            print("1) agent1\n2) agent2")
            pick = input("select agent: ").strip().lower()
            active_agent = "agent2" if pick in ("2", "agent2") else "agent1"
            print(f"{active_agent} active")
            continue
        if raw in ("/agent 1", "/agent agent1", "agent 1"):
            active_agent = "agent1"
            print("agent1 active")
            continue
        if raw in ("/agent 2", "/agent agent2", "agent 2"):
            active_agent = "agent2"
            print("agent2 active (confirm <ctx> | exec <file>)")
            continue
        if raw == "help":
            print("/session | /sessions | /agent | setup | config | confirm <ctx> | exec <file> | exit")
            continue
        if raw.startswith("confirm "):
            try:
                out = run_agent_1_architect(raw[8:].strip(), [], load_config())
                session["confirmationFile"] = str(out.relative_to(WORKSTATION_DIR))
                save_session(session)
                print(session["confirmationFile"])
            except Exception as exc:
                print(f"error: {exc}")
            continue
        if raw.startswith("exec "):
            rel = raw[5:].strip()
            p = WORKSTATION_DIR / rel
            if not p.exists():
                print("file not found")
                continue
            try:
                ctx = ExecutorContext(
                    confirmation_file=rel,
                    confirmation_content=p.read_text(encoding="utf-8"),
                    seed_urls=[],
                    workstation_files=[],
                )
                rep = run_agent_2_isolated_executor(ctx, load_config())
                print(f"report: {rep.relative_to(WORKSTATION_DIR)}")
            except Exception as exc:
                print(f"error: {exc}")
            continue

        # Direct multi-turn chat with Agent 1 (with live search + scraping)
        session["messages"].append({"sender": "user", "text": raw, "at": datetime.now(timezone.utc).isoformat()})
        try:
            reply, _scraped = call_configured_model_with_search_and_scrape(
                load_config(),
                "You are Agent 1 inside falcon Agent. You have BOTH live web search (google_search) and scraping (scrape_url). Never guess URLs. Keep replies concise and direct.",
                json.dumps(session["messages"][-12:], ensure_ascii=False),
            )
            session["messages"].append({"sender": "agent1", "text": reply, "at": datetime.now(timezone.utc).isoformat()})
            save_session(session)
            print(f"\nagent1: {reply}\n")
        except Exception as exc:
            print(f"\nerror: {exc}\n")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "terminal"
    if cmd in ("setup", "config"):
        interactive_setup()
    else:
        interactive_terminal()
