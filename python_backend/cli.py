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

    while True:
        try:
            raw = input(f"falcon[{sid[-4:]}> ").strip()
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
        if raw == "session new":
            sid, session = new_session()
            print(f"session: {sid}")
            continue
        if raw == "help":
            print("session new | setup | config | confirm <ctx> | exec <file> | exit")
            continue
        if raw.startswith("confirm "):
            out = run_agent_1_architect(raw[8:].strip(), [], load_config())
            session["confirmationFile"] = str(out.relative_to(WORKSTATION_DIR))
            save_session(session)
            print(session["confirmationFile"])
            continue
        if raw.startswith("exec "):
            rel = raw[5:].strip()
            p = WORKSTATION_DIR / rel
            if not p.exists():
                print("file not found")
                continue
            ctx = ExecutorContext(
                confirmation_file=rel,
                confirmation_content=p.read_text(encoding="utf-8"),
                seed_urls=[],
                workstation_files=[],
            )
            rep = run_agent_2_isolated_executor(ctx, load_config())
            print(f"report: {rep.relative_to(WORKSTATION_DIR)}")
            continue

        # Direct multi-turn chat with Agent 1 (with live search + scraping)
        session["messages"].append({"sender": "user", "text": raw, "at": datetime.now(timezone.utc).isoformat()})
        reply, _scraped = call_configured_model_with_search_and_scrape(
            load_config(),
            "You are Agent 1 inside falcon Agent. You have BOTH live web search (google_search) and scraping (scrape_url). Never guess URLs. Keep replies concise and direct.",
            json.dumps(session["messages"][-12:], ensure_ascii=False),
        )
        session["messages"].append({"sender": "agent1", "text": reply, "at": datetime.now(timezone.utc).isoformat()})
        save_session(session)
        print(f"\nagent1: {reply}\n")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "terminal"
    if cmd in ("setup", "config"):
        interactive_setup()
    else:
        interactive_terminal()
