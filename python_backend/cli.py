"""
falcon Agent — Terminal CLI

Commands:
  flacon           (interactive streaming terminal session)
  flacon setup     (model/provider/effort setup)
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
    THINKING_LEVELS,
    WORKSTATION_DIR,
    clean_stream_chunk,
    ensure_workstation,
    format_markdown_ansi,
    normalize_thinking_level,
    run_agent_1_architect,
    run_agent_2_isolated_executor,
    stream_configured_model_with_search_and_scrape,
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
USE_ANSI = sys.stdout.isatty()
DIM = "\033[2m" if USE_ANSI else ""
BOLD = "\033[1m" if USE_ANSI else ""
RST = "\033[0m" if USE_ANSI else ""


def load_config() -> dict:
    ensure_workstation()
    if CONFIG_FILE.exists():
        cfg = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        cfg.setdefault("thinkingLevel", "medium")
        return cfg
    return {
        "provider": "gemini",
        "model": "gemini-helium",
        "thinkingLevel": "medium",
        "maxCrawlDepth": 2,
        "maxPagesPerRun": 5,
        "respectRobotsTxt": True,
    }


def save_config(data: dict) -> None:
    CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_FILE.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def interactive_setup() -> None:
    print(FALCON_ASCII)
    current = load_config()
    provider = input(f"provider [{current.get('provider', 'gemini')}]: ").strip() or current.get("provider", "gemini")
    model = input(f"model [{current.get('model', 'gemini-helium')}]: ").strip() or current.get("model", "gemini-helium")
    raw_effort = input(
        f"effort ({'|'.join(THINKING_LEVELS)}) [{current.get('thinkingLevel', 'medium')}]: "
    ).strip()
    effort = normalize_thinking_level(raw_effort) or current.get("thinkingLevel", "medium")
    depth = input(f"crawl depth [{current.get('maxCrawlDepth', 2)}]: ").strip() or str(current.get("maxCrawlDepth", 2))
    pages = input(f"max pages [{current.get('maxPagesPerRun', 5)}]: ").strip() or str(current.get("maxPagesPerRun", 5))
    data = {
        "provider": provider,
        "model": model,
        "thinkingLevel": effort,
        "maxCrawlDepth": int(depth),
        "maxPagesPerRun": int(pages),
        "respectRobotsTxt": True,
    }
    save_config(data)
    print(f"saved {CONFIG_FILE}")


def new_session() -> tuple[str, dict]:
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    sid = f"ses-{uuid.uuid4().hex[:8]}"
    record = {"id": sid, "messages": [], "agentChannel": [], "confirmationFile": None}
    (SESSIONS_DIR / f"{sid}.json").write_text(json.dumps(record, indent=2), encoding="utf-8")
    return sid, record


def save_session(record: dict) -> None:
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    (SESSIONS_DIR / f"{record['id']}.json").write_text(
        json.dumps(record, indent=2, ensure_ascii=False), encoding="utf-8"
    )


def print_status_bar(sid: str, active_agent: str, cfg: dict) -> None:
    model = cfg.get("model", "gemini-helium")
    effort = cfg.get("thinkingLevel", "medium")
    print(f"{DIM}session:{RST} {sid}  {DIM}│{RST}  {DIM}agent:{RST} {active_agent}  {DIM}│{RST}  {DIM}model:{RST} {model}  {DIM}│{RST}  {DIM}effort:{RST} {effort}")
    print(f"{DIM}────────────────────────────────────────────────────────{RST}")


def _handle_effort(raw_arg: str) -> None:
    cfg = load_config()
    arg = raw_arg.strip()
    if not arg:
        print(f"current effort: {BOLD}{cfg.get('thinkingLevel', 'medium')}{RST}")
        for idx, lvl in enumerate(THINKING_LEVELS, 1):
            print(f"  {idx}) {lvl}")
        pick = input("select effort (1-4 or name): ").strip()
        if not pick or pick.lower() in ("q", "cancel"):
            return
        chosen = normalize_thinking_level(pick)
    else:
        chosen = normalize_thinking_level(arg)
    if not chosen:
        print("usage: /effort [minimal|low|medium|high]")
        return
    cfg["thinkingLevel"] = chosen
    save_config(cfg)
    print(f"{DIM}effort:{RST} {BOLD}{chosen}{RST}")


def _stream_agent1_turn(cfg: dict, session: dict) -> None:
    sys_prompt = (
        "You are Agent 1 inside falcon Agent. You have BOTH live web search and scraping "
        "(scrape_url). Never guess URLs. Keep replies concise, structured, and direct."
    )
    payload = json.dumps(session["messages"][-12:], ensure_ascii=False)

    print(f"\n{DIM}╭─ agent1{RST} {DIM}[effort:{cfg.get('thinkingLevel', 'medium')}]{RST}")
    printed_header = False
    started_thinking = False
    streamed_any = False
    full_reply = ""
    thoughts: list[str] = []
    tools: list[dict] = []
    sources: list[dict] = []

    for evt in stream_configured_model_with_search_and_scrape(cfg, sys_prompt, payload):
        etype = evt.get("type")
        if etype == "thought_delta":
            if not started_thinking:
                started_thinking = True
                print(f"{DIM}│ ▸ thinking...{RST}", flush=True)
        elif etype == "thought":
            t_txt = format_markdown_ansi(str(evt.get("text", "")), use_ansi=False).replace("\n", " ")
            preview = (t_txt[:140] + "...") if len(t_txt) > 140 else t_txt
            thoughts.append(str(evt.get("text", "")))
            print(f"{DIM}│ ▸ thinking: {preview}{RST}", flush=True)
        elif etype == "tool_start":
            tool = evt.get("tool") or {}
            print(f"{DIM}│ ▸ tool: {tool.get('name')} {str(tool.get('input', ''))[:90]}{RST}", flush=True)
        elif etype == "tool_end":
            tool = evt.get("tool") or {}
            tools.append(tool)
            status = tool.get("status", "ok")
            out = str(tool.get("output") or "")
            print(f"{DIM}│   └─ [{status}] {out[:100]}{RST}", flush=True)
        elif etype == "text_delta":
            chunk = str(evt.get("delta", ""))
            if not chunk:
                continue
            if not printed_header:
                printed_header = True
                print(f"{DIM}│{RST}", flush=True)
                sys.stdout.write("  ")
            cleaned = clean_stream_chunk(chunk).replace("\n", "\n  ")
            sys.stdout.write(cleaned)
            sys.stdout.flush()
            streamed_any = True
            full_reply += chunk
        elif etype == "sources":
            sources = list(evt.get("sources") or [])
        elif etype == "error":
            if streamed_any:
                print()
            print(f"{DIM}│{RST} error: {evt.get('error')}")
            print(f"{DIM}╰─{RST}\n")
            return
        elif etype == "done":
            if not full_reply and evt.get("text"):
                full_reply = str(evt["text"])
            if evt.get("sources"):
                sources = list(evt["sources"])

    if streamed_any:
        print()
    if full_reply.strip():
        # If ANSI is enabled and reply had markdown markers, print clean formatted view
        if USE_ANSI and any(ch in full_reply for ch in ("*", "#", "`")):
            print(f"{DIM}│ ────────────────────────────{RST}")
            formatted = format_markdown_ansi(full_reply, use_ansi=True)
            for line in formatted.split("\n"):
                print(f"  {line}")
        session["messages"].append(
            {
                "sender": "agent1",
                "text": full_reply.strip(),
                "thoughts": thoughts,
                "tools": tools,
                "sources": sources,
                "at": datetime.now(timezone.utc).isoformat(),
            }
        )
        save_session(session)

    if sources:
        print(f"{DIM}│ sources:{RST}")
        for s in sources[:6]:
            print(f"{DIM}│   • {s.get('title') or s.get('url')} — {s.get('url')}{RST}")

    print(f"{DIM}╰─{RST}\n")


def interactive_terminal() -> None:
    ensure_workstation()
    print(FALCON_ASCII)
    print(f"{BOLD}falcon Agent{RST}")
    sid, session = new_session()
    active_agent = "agent1"
    print_status_bar(sid, active_agent, load_config())
    print()

    while True:
        try:
            raw = input(f"{BOLD}falcon[{active_agent}]>{RST} ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break

        if not raw:
            continue
        if raw in ("exit", "quit"):
            break
        if raw in ("clear", "cls"):
            print("\033[2J\033[H", end="")
            print_status_bar(sid, active_agent, load_config())
            continue
        if raw in ("setup", "config"):
            interactive_setup()
            continue
        if raw == "status":
            print_status_bar(sid, active_agent, load_config())
            continue
        if raw in ("/effort", "effort", "/thinking", "thinking"):
            _handle_effort("")
            continue
        if raw.startswith(("/effort ", "effort ", "/thinking ", "thinking ")):
            _handle_effort(raw.split(" ", 1)[1])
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
            print(
                "/session | /sessions | /agent | /effort [minimal|low|medium|high]\n"
                "setup | config | status | confirm <ctx> | exec <file> | clear | exit"
            )
            continue
        if raw.startswith("confirm "):
            try:
                print(f"{DIM}▸ agent1 drafting confirmation...{RST}", flush=True)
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
                print(f"{DIM}▸ agent2 running isolated execution...{RST}", flush=True)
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

        # Direct streaming multi-turn chat with Agent 1
        session["messages"].append(
            {"sender": "user", "text": raw, "at": datetime.now(timezone.utc).isoformat()}
        )
        try:
            _stream_agent1_turn(load_config(), session)
        except Exception as exc:
            print(f"\nerror: {exc}\n")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "terminal"
    if cmd in ("setup", "config"):
        interactive_setup()
    else:
        interactive_terminal()
