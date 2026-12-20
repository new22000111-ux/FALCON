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
from urllib.parse import parse_qs, unquote, urlparse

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


WEB_SEARCH_TOOL: dict[str, Any] = {
    "type": "function",
    "name": "web_search",
    "description": (
        "Search the live public web for real URLs, titles, and snippets matching a query. "
        "Always use this to find real pages before calling scrape_url. Never guess URLs."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "Search query string."},
            "max_results": {"type": "integer", "description": "Max results (1-8)."},
        },
        "required": ["query"],
    },
}


def web_search_public(query: str, max_results: int = 6, timeout_s: int = 15) -> list[dict[str, str]]:
    """
    Runs a live public web search without requiring any paid grounding quota.
    Returns real {title, url, snippet} results for scrape_url.
    """
    q = query.strip()
    if not q:
        return []
    limit = max(1, min(int(max_results or 6), 8))
    headers = {"User-Agent": "falcon-Agent/1.0 (+public-research-search)"}
    results: list[dict[str, str]] = []
    seen: set[str] = set()

    with httpx.Client(timeout=timeout_s, follow_redirects=True, headers=headers) as client:
        res = client.get("https://html.duckduckgo.com/html/", params={"q": q})
        res.raise_for_status()
        soup = BeautifulSoup(res.text, "html.parser")
        for node in soup.select(".result"):
            if len(results) >= limit:
                break
            link_el = node.select_one("a.result__a")
            if not link_el:
                continue
            href = str(link_el.get("href") or "").strip()
            if href.startswith("//"):
                href = "https:" + href
            parsed = urlparse(href)
            if "duckduckgo.com" in (parsed.hostname or "") and parsed.path.startswith("/l/"):
                uddg = parse_qs(parsed.query).get("uddg", [""])[0]
                if uddg:
                    href = unquote(uddg)
            final_parsed = urlparse(href)
            if final_parsed.scheme not in ("http", "https") or not final_parsed.hostname:
                continue
            if href in seen:
                continue
            seen.add(href)
            title = " ".join(link_el.get_text(" ").split())[:160]
            snippet_el = node.select_one(".result__snippet")
            snippet = " ".join(snippet_el.get_text(" ").split())[:320] if snippet_el else ""
            results.append({"title": title or href, "url": href, "snippet": snippet})
    return results


def call_configured_model_with_search_and_scrape(
    config: dict[str, Any],
    system_instruction: str,
    user_input: str,
    max_rounds: int = 5,
    max_scrapes: int = 6,
) -> tuple[str, list[dict[str, Any]]]:
    """
    Runs a model call equipped with BOTH live web search AND real scraping.
    On Gemini, tries native `google_search` + `scrape_url` first; if the API key
    hits HTTP 429 on grounding quota (common on free tier), retries seamlessly
    with the `web_search` + `scrape_url` function tools so live search still works.
    """
    provider = config.get("provider", "gemini")
    model = config.get("model", "gemini-helium")
    scraped_pages: list[dict[str, Any]] = []

    if provider == "gemini":
        api_key = os.environ.get("GEMINI_API_KEY", "")
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY environment variable is not set.")

        history: list[Any] = [
            {"type": "user_input", "content": [{"type": "text", "text": user_input}]}
        ]
        last_text = ""
        use_native_grounding = True

        def _active_tools() -> list[dict[str, Any]]:
            if use_native_grounding:
                return [{"type": "google_search"}, SCRAPE_URL_TOOL]
            return [WEB_SEARCH_TOOL, SCRAPE_URL_TOOL]

        def _execute_tool_call(name: str, args: dict[str, Any]) -> dict[str, Any]:
            if name == "web_search":
                try:
                    found = web_search_public(
                        str(args.get("query", "")),
                        int(args.get("max_results", 6) or 6),
                    )
                    return {"ok": True, "count": len(found), "results": found}
                except Exception as exc:
                    return {"ok": False, "error": str(exc), "results": []}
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
                round_idx = 0
                while round_idx < max_rounds:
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
                            "tools": _active_tools(),
                            "store": False,
                        },
                    )
                    if res.status_code == 429 and use_native_grounding:
                        # Free-tier keys often return 429 when google_search grounding is attached.
                        # Retry seamlessly with live function-tool web_search + scrape_url.
                        use_native_grounding = False
                        continue
                    if res.status_code >= 400:
                        detail = ""
                        try:
                            err_json = res.json()
                            if isinstance(err_json, dict):
                                detail = str(
                                    (err_json.get("error") or {}).get("message")
                                    or err_json.get("message")
                                    or res.text
                                )
                        except Exception:
                            detail = res.text
                        raise RuntimeError(
                            f"Gemini API HTTP {res.status_code}: {detail.strip()[:400]}"
                        )
                    round_idx += 1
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
                        payload = _execute_tool_call(name, args)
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
        round_idx = 0
        while round_idx < max_rounds:
            try:
                result = client.interactions.create(
                    model=model,
                    system_instruction=system_instruction,
                    input=history,
                    tools=_active_tools(),
                    store=False,
                )
            except Exception as exc:
                if use_native_grounding and "429" in str(exc):
                    use_native_grounding = False
                    continue
                raise
            round_idx += 1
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
                payload = _execute_tool_call(name, args)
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
