"""
falcon Agent — Dual-Layer Agent Core (Python)

Architecture:
  - Agent 1 (Confirmation Architect & Session Host): Has BOTH live web search
    (google_search) and real page scraping (scrape_url via Rust falcon-crawler
    or httpx+BeautifulSoup). Writes expanded, scenario-rich Confirmations into
    workstation/confirmations/ without ever guessing or inventing URLs.
  - Agent 2 (Isolated Executor): NEVER receives raw user chat messages.
    Reads ONLY the saved Confirmations file, isolated agent1 notes, and live
    results gathered through BOTH google_search and scrape_url.
"""

from __future__ import annotations

import json
import os
import subprocess
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from bs4 import BeautifulSoup

WORKSTATION_DIR = Path(os.environ.get("FALCON_WORKSTATION", "./workstation")).resolve()
RUST_CRAWLER_BIN = Path(os.environ.get("FALCON_RUST_BIN", "./rust_core/target/release/falcon-crawler"))

SCRAPE_URL_TOOL: dict[str, Any] = {
    "type": "function",
    "name": "scrape_url",
    "description": (
        "Scrape a verified public http/https URL returned by web search or provided "
        "by the user. Extracts title, headings, links, and readable body text. "
        "Never guess or invent URLs."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "url": {"type": "string", "description": "Exact public http/https URL to scrape."},
        },
        "required": ["url"],
    },
}


@dataclass(frozen=True)
class ExecutorContext:
    """Notice: intentionally omits any raw_user_task field."""

    confirmation_file: str
    confirmation_content: str
    seed_urls: list[str]
    workstation_files: list[str]


def ensure_workstation() -> None:
    for folder in ("confirmations", "crawls", "reports", "config", "system", "sessions"):
        (WORKSTATION_DIR / folder).mkdir(parents=True, exist_ok=True)


def safe_workstation_path(rel_path: str) -> Path:
    clean = rel_path.strip().lstrip("/").replace("\\", "/")
    target = (WORKSTATION_DIR / clean).resolve()
    if not str(target).startswith(str(WORKSTATION_DIR) + os.sep) and target != WORKSTATION_DIR:
        raise ValueError("Path escapes workstation directory")
    return target


def crawl_with_rust_or_python(url: str, timeout_s: int = 15) -> dict[str, Any]:
    """
    Delegates fast public-page crawling & structured extraction to the Rust
    falcon-crawler binary when compiled; falls back cleanly to httpx + bs4.
    Respects standard public HTTP access without bot-protection bypass.
    """
    if RUST_CRAWLER_BIN.exists():
        proc = subprocess.run(
            [str(RUST_CRAWLER_BIN), "--url", url, "--timeout", str(timeout_s)],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            return json.loads(proc.stdout)

    headers = {"User-Agent": "falcon-Agent/1.0 (+public-research-crawler)"}
    with httpx.Client(timeout=timeout_s, follow_redirects=True, headers=headers) as client:
        response = client.get(url)
        soup = BeautifulSoup(response.text, "html.parser")
        for tag in soup(["script", "style", "noscript"]):
            tag.decompose()
        title = soup.title.string.strip() if soup.title and soup.title.string else url
        text = " ".join(soup.get_text(" ").split())
        links = [a.get("href") for a in soup.find_all("a", href=True)][:80]
        return {
            "url": str(response.url),
            "status_code": response.status_code,
            "title": title,
            "text_content": text[:12000],
            "links": links,
            "engine": "python-httpx-fallback",
        }


def call_configured_model_with_search_and_scrape(
    config: dict[str, Any],
    system_instruction: str,
    user_input: str,
    max_rounds: int = 5,
    max_scrapes: int = 6,
) -> tuple[str, list[dict[str, Any]]]:
    """
    Runs a model call equipped with BOTH live web search (`google_search`)
    AND real scraping (`scrape_url`) when provider is Gemini.
    Non-Gemini providers fall back cleanly without inventing search results or URLs.
    """
    provider = config.get("provider", "gemini")
    model = config.get("model", "gemini-helium")
    scraped_pages: list[dict[str, Any]] = []

    if provider == "gemini":
        api_key = os.environ.get("GEMINI_API_KEY", "")
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY environment variable is not set.")

        tools: list[dict[str, Any]] = [{"type": "google_search"}, SCRAPE_URL_TOOL]
        history: list[Any] = [
            {"type": "user_input", "content": [{"type": "text", "text": user_input}]}
        ]
        last_text = ""

        def _execute_scrape_call(name: str, args: dict[str, Any]) -> dict[str, Any]:
            if name != "scrape_url":
                return {"ok": False, "error": f"Unknown tool: {name}"}
            target_url = str(args.get("url", "")).strip()
            if len(scraped_pages) >= max_scrapes:
                return {"ok": False, "error": f"Scrape limit reached ({max_scrapes})."}
            try:
                snap = crawl_with_rust_or_python(target_url)
                scraped_pages.append(snap)
                return {"ok": True, **snap}
            except Exception as exc:
                return {"ok": False, "url": target_url, "error": str(exc)}

        try:
            from google import genai
        except ImportError:
            # Pure-Python REST fallback (e.g., Android Termux without pydantic-core)
            endpoint = "https://generativelanguage.googleapis.com/v1beta/interactions"
            with httpx.Client(timeout=120) as client:
                for _ in range(max_rounds):
                    res = client.post(
                        endpoint,
                        headers={
                            "x-goog-api-key": api_key,
                            "Content-Type": "application/json",
                        },
                        json={
                            "model": model,
                            "system_instruction": system_instruction,
                            "input": history,
                            "tools": tools,
                            "store": False,
                        },
                    )
                    res.raise_for_status()
                    data = res.json()
                    steps = list(data.get("steps") or [])
                    history.extend(steps)

                    out_text = data.get("output_text")
                    if not out_text:
                        chunks = []
                        for s in steps:
                            if s.get("type") == "model_output":
                                for block in s.get("content") or []:
                                    if block.get("type") == "text":
                                        chunks.append(block.get("text", ""))
                        out_text = "".join(chunks)
                    if out_text and str(out_text).strip():
                        last_text = str(out_text).strip()

                    calls = [s for s in steps if s.get("type") == "function_call"]
                    if not calls:
                        return last_text, scraped_pages

                    tool_results = []
                    for call in calls:
                        name = str(call.get("name", ""))
                        args = call.get("arguments") or {}
                        payload = _execute_scrape_call(name, args)
                        tool_results.append(
                            {
                                "type": "function_result",
                                "call_id": call.get("id", ""),
                                "name": name,
                                "result": json.dumps(payload, ensure_ascii=False),
                            }
                        )
                    history.extend(tool_results)
            return last_text, scraped_pages

        client = genai.Client(api_key=api_key)
        for _ in range(max_rounds):
            result = client.interactions.create(
                model=model,
                system_instruction=system_instruction,
                input=history,
                tools=tools,
                store=False,
            )
            steps = list(getattr(result, "steps", None) or [])
            history.extend(steps)
            if getattr(result, "output_text", None):
                last_text = result.output_text.strip()

            calls = [s for s in steps if getattr(s, "type", None) == "function_call"]
            if not calls:
                return last_text, scraped_pages

            tool_results = []
            for call in calls:
                name = getattr(call, "name", "")
                args = getattr(call, "arguments", {}) or {}
                payload = _execute_scrape_call(name, args)
                tool_results.append(
                    {
                        "type": "function_result",
                        "call_id": getattr(call, "id", ""),
                        "name": name,
                        "result": json.dumps(payload, ensure_ascii=False),
                    }
                )
            history.extend(tool_results)

        return last_text, scraped_pages

    if provider == "ollama":
        base_url = config.get("ollamaBaseUrl", "http://localhost:11434").rstrip("/")
        with httpx.Client(timeout=120) as client:
            res = client.post(
                f"{base_url}/api/chat",
                json={
                    "model": model,
                    "stream": False,
                    "messages": [
                        {"role": "system", "content": system_instruction},
                        {"role": "user", "content": user_input},
                    ],
                },
            )
            res.raise_for_status()
            return res.json()["message"]["content"], scraped_pages

    base_url = config.get("compatibleBaseUrl", "").rstrip("/")
    api_key = os.environ.get("OPENAI_COMPATIBLE_API_KEY", "")
    with httpx.Client(timeout=120) as client:
        res = client.post(
            f"{base_url}/chat/completions",
            headers={"Authorization": f"Bearer {api_key}"} if api_key else {},
            json={
                "model": model,
                "messages": [
                    {"role": "system", "content": system_instruction},
                    {"role": "user", "content": user_input},
                ],
            },
        )
        res.raise_for_status()
        return res.json()["choices"][0]["message"]["content"], scraped_pages


def run_agent_1_architect(raw_user_task: str, seed_urls: list[str], config: dict[str, Any]) -> Path:
    """
    Agent 1 uses live web search + scraping to ground the scenario, then writes
    a long-form Confirmations file without guessing or inventing URLs.
    """
    ensure_workstation()
    system_prompt = (
        "You are Agent 1 (Confirmation Architect) in falcon Agent. "
        "You have BOTH live web search (google_search) and real scraping (scrape_url). "
        "Never guess or invent URLs from memory. Search live sources and scrape real pages "
        "before converting the task into detailed, scenario-rich Confirmation points. "
        "Do NOT copy the user's raw wording verbatim."
    )
    user_payload = json.dumps({"task": raw_user_task, "explicit_urls": seed_urls}, ensure_ascii=False)
    markdown, _ = call_configured_model_with_search_and_scrape(config, system_prompt, user_payload)
    run_id = datetime.now(timezone.utc).strftime("cfm-%Y%m%d-%H%M%S")
    out_path = safe_workstation_path(f"confirmations/{run_id}.md")
    out_path.write_text(markdown, encoding="utf-8")
    return out_path


def run_agent_2_isolated_executor(ctx: ExecutorContext, config: dict[str, Any]) -> Path:
    """
    Agent 2 operates completely blind to the user's original message.
    It reads only ctx.confirmation_content plus live web search and scraped pages.
    """
    ensure_workstation()
    max_pages = int(config.get("maxPagesPerRun", 5))
    pre_scraped = [crawl_with_rust_or_python(u) for u in ctx.seed_urls[:max_pages]]
    system_prompt = (
        "You are Agent 2 (Isolated Field Executor) in falcon Agent. "
        "You have NO access to any user chat message. "
        "You have BOTH live web search (google_search) and real scraping (scrape_url). "
        "Never guess or invent URLs. Execute solely from the Confirmations document, "
        "live search results, and real scraped page snapshots."
    )
    isolated_input = json.dumps(
        {
            "confirmation_file": ctx.confirmation_file,
            "confirmations": ctx.confirmation_content,
            "pre_scraped_snapshots": pre_scraped,
            "workstation_files": ctx.workstation_files,
        },
        ensure_ascii=False,
    )
    report, _ = call_configured_model_with_search_and_scrape(
        config, system_prompt, isolated_input, max_rounds=6, max_scrapes=max_pages
    )
    report_id = datetime.now(timezone.utc).strftime("rep-%Y%m%d-%H%M%S")
    report_path = safe_workstation_path(f"reports/{report_id}.md")
    report_path.write_text(report, encoding="utf-8")
    return report_path
