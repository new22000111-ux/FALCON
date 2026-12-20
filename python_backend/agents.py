"""
falcon Agent — Dual-Layer Agent Core (Python)

Architecture:
  - Agent 1 (Confirmation Architect & Session Host): Has BOTH live web search
    (google_search / web_search fallback) and real page scraping (scrape_url via
    Rust falcon-crawler or httpx+BeautifulSoup), plus real SSE streaming and
    configurable thinking_level effort.
  - Agent 2 (Isolated Executor): NEVER receives raw user chat messages.
    Reads ONLY the saved Confirmations file, isolated agent1 notes, and live
    results gathered through BOTH web search and scrape_url.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
from collections.abc import Generator
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import httpx
from bs4 import BeautifulSoup

WORKSTATION_DIR = Path(os.environ.get("FALCON_WORKSTATION", "./workstation")).resolve()
RUST_CRAWLER_BIN = Path(os.environ.get("FALCON_RUST_BIN", "./rust_core/target/release/falcon-crawler"))

THINKING_LEVELS = ("minimal", "low", "medium", "high")


def normalize_thinking_level(raw: str | None) -> str | None:
    if not raw:
        return None
    v = raw.strip().lower()
    if v in ("1", "min", "minimal", "off"):
        return "minimal"
    if v in ("2", "low", "fast"):
        return "low"
    if v in ("3", "med", "medium", "balanced"):
        return "medium"
    if v in ("4", "high", "max", "deep"):
        return "high"
    return None


def resolve_thinking_level(config: dict[str, Any], model: str) -> str | None:
    level = normalize_thinking_level(str(config.get("thinkingLevel") or ""))
    if not level:
        return None
    if level == "minimal" and model.startswith("gemini-4-"):
        return "low"
    return level


def format_markdown_ansi(raw: str, use_ansi: bool = True) -> str:
    """
    Cleans raw markdown markers (*, **, ***, #, `, list *) into crisp terminal
    output with subtle monochrome ANSI bold/dim/italic formatting (or clean
    plain text when ANSI is disabled). Never leaks stray asterisks.
    """
    if not raw:
        return ""

    bold_on = "\033[1m" if use_ansi else ""
    dim_on = "\033[2m" if use_ansi else ""
    italic_on = "\033[3m" if use_ansi else ""
    reset = "\033[0m" if use_ansi else ""

    lines = raw.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    out_lines: list[str] = []
    in_code = False

    def _clean_inline(line: str) -> str:
        # Inline code
        line = re.sub(r"`([^`\n]+)`", lambda m: f"{dim_on}{m.group(1)}{reset}", line)
        # Markdown links [label](url)
        line = re.sub(
            r"\[([^\]\n]+)\]\((https?://[^\s)]+)\)",
            lambda m: f"{m.group(1)} ({dim_on}{m.group(2)}{reset})",
            line,
        )
        # ***bold italic***
        line = re.sub(r"\*{3}([^*\n]+?)\*{3}", lambda m: f"{bold_on}{italic_on}{m.group(1)}{reset}", line)
        # **bold** / __bold__
        line = re.sub(r"\*{2}([^*\n]+?)\*{2}", lambda m: f"{bold_on}{m.group(1)}{reset}", line)
        line = re.sub(r"__([^_\n]+?)__", lambda m: f"{bold_on}{m.group(1)}{reset}", line)
        # *italic*
        line = re.sub(
            r"(^|[\s(\[\"'«])\*([^*\s][^*\n]*?[^*\s]|[^*\s])\*(?=[\s).,!?:;\]\"'»]|$)",
            lambda m: f"{m.group(1)}{italic_on}{m.group(2)}{reset}",
            line,
        )
        # Drop any dangling ** or solitary * hugging word boundaries
        line = line.replace("**", "")
        line = re.sub(r"(^|[\s(\[«])\*([^\s*])", r"\1\2", line)
        line = re.sub(r"([^\s*])\*(?=[\s).,!?:;\]»]|$)", r"\1", line)
        return line

    for line in lines:
        stripped = line.strip()
        if stripped.startswith("```"):
            in_code = not in_code
            lang = stripped[3:].strip()
            if in_code:
                out_lines.append(f"{dim_on}─── {lang or 'code'} ───{reset}")
            else:
                out_lines.append(f"{dim_on}──────────{reset}")
            continue
        if in_code:
            out_lines.append(f"  {line}")
            continue
        if re.match(r"^(-{3,}|\*{3,}|_{3,})$", stripped):
            out_lines.append(f"{dim_on}{'─' * 24}{reset}")
            continue
        hm = re.match(r"^(#{1,4})\s+(.+)$", stripped)
        if hm:
            out_lines.append(f"{bold_on}{_clean_inline(hm.group(2))}{reset}")
            continue
        bm = re.match(r"^[*•-]\s+(.+)$", stripped)
        if bm:
            out_lines.append(f"  • {_clean_inline(bm.group(1))}")
            continue
        qm = re.match(r"^>\s?(.*)$", stripped)
        if qm:
            out_lines.append(f"{dim_on}│{reset} {_clean_inline(qm.group(1))}")
            continue
        out_lines.append(_clean_inline(line))

    return "\n".join(out_lines)


def clean_stream_chunk(chunk: str) -> str:
    """Light real-time cleanup for streamed terminal tokens (drops ** markers)."""
    return chunk.replace("**", "")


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


def _extract_thought_summary(step: dict[str, Any]) -> str:
    if step.get("type") != "thought":
        return ""
    summary = step.get("summary")
    if isinstance(summary, list):
        return "".join(
            str(c.get("text", "")) for c in summary if isinstance(c, dict) and c.get("type") == "text"
        ).strip()
    if isinstance(summary, str):
        return summary.strip()
    content = step.get("content")
    if isinstance(content, list):
        return "".join(
            str(c.get("text", "")) for c in content if isinstance(c, dict) and c.get("type") == "text"
        ).strip()
    return ""


def _extract_http_error(status_code: int, raw_body: str) -> str:
    detail = raw_body
    try:
        err_json = json.loads(raw_body)
        if isinstance(err_json, dict):
            detail = str(
                (err_json.get("error") or {}).get("message")
                or err_json.get("message")
                or raw_body
            )
    except Exception:
        pass
    return f"Gemini API HTTP {status_code}: {detail.strip()[:400]}"


def _build_generation_config(config: dict[str, Any], model: str) -> dict[str, Any] | None:
    lvl = resolve_thinking_level(config, model)
    if lvl:
        return {"thinking_level": lvl}
    return None


def stream_configured_model_with_search_and_scrape(
    config: dict[str, Any],
    system_instruction: str,
    user_input: str,
    max_rounds: int = 5,
    max_scrapes: int = 6,
) -> Generator[dict[str, Any], None, None]:
    """
    Streams events from the configured model with live web search, scraping,
    thoughts, and tool execution traces.

    Yields dicts with `type` in:
      thought_delta, thought, tool_start, tool_end, text_delta, sources, done, error
    """
    provider = config.get("provider", "gemini")
    model = config.get("model", "gemini-helium")
    scraped_pages: list[dict[str, Any]] = []
    thoughts: list[str] = []
    tools_trace: list[dict[str, Any]] = []
    sources: list[dict[str, str]] = []
    seen_urls: set[str] = set()

    def _add_source(url: str, title: str = "") -> None:
        if url and url not in seen_urls:
            seen_urls.add(url)
            sources.append({"url": url, "title": title or url})

    def _execute_tool(name: str, args: dict[str, Any]) -> dict[str, Any]:
        if name == "web_search":
            try:
                found = web_search_public(
                    str(args.get("query", "")),
                    int(args.get("max_results", 6) or 6),
                )
                for r in found:
                    _add_source(r.get("url", ""), r.get("title", ""))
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
            _add_source(str(snap.get("url", target_url)), str(snap.get("title", "")))
            return {"ok": True, **snap}
        except Exception as exc:
            return {"ok": False, "url": target_url, "error": str(exc)}

    if provider == "gemini":
        api_key = os.environ.get("GEMINI_API_KEY", "")
        if not api_key:
            yield {"type": "error", "error": "GEMINI_API_KEY environment variable is not set."}
            return

        endpoint = "https://generativelanguage.googleapis.com/v1beta/interactions"
        history: list[Any] = [
            {"type": "user_input", "content": [{"type": "text", "text": user_input}]}
        ]
        use_native_grounding = True
        full_text = ""
        gen_cfg = _build_generation_config(config, model)

        try:
            with httpx.Client(timeout=180) as client:
                round_idx = 0
                while round_idx < max_rounds:
                    payload_body: dict[str, Any] = {
                        "model": model,
                        "system_instruction": system_instruction,
                        "input": history,
                        "tools": [{"type": "google_search"}, SCRAPE_URL_TOOL]
                        if use_native_grounding
                        else [WEB_SEARCH_TOOL, SCRAPE_URL_TOOL],
                        "store": False,
                        "stream": True,
                    }
                    if gen_cfg:
                        payload_body["generation_config"] = gen_cfg

                    round_steps: list[dict[str, Any]] = []
                    function_calls: list[dict[str, Any]] = []
                    round_text = ""
                    hit_429_grounding = False
                    thought_buffer = ""

                    with client.stream(
                        "POST",
                        endpoint,
                        headers={
                            "x-goog-api-key": api_key,
                            "Content-Type": "application/json",
                            "Accept": "text/event-stream",
                        },
                        json=payload_body,
                    ) as res:
                        if res.status_code == 429 and use_native_grounding:
                            hit_429_grounding = True
                        elif res.status_code >= 400:
                            body = res.read().decode("utf-8", errors="replace")
                            yield {"type": "error", "error": _extract_http_error(res.status_code, body)}
                            return
                        else:
                            for raw_line in res.iter_lines():
                                if not raw_line or not raw_line.startswith("data:"):
                                    continue
                                data_str = raw_line[5:].strip()
                                if not data_str or data_str == "[DONE]":
                                    continue
                                try:
                                    evt = json.loads(data_str)
                                except json.JSONDecodeError:
                                    continue
                                etype = evt.get("event_type") or evt.get("type") or ""
                                if etype == "step.delta":
                                    delta = evt.get("delta") or {}
                                    dtype = delta.get("type")
                                    if dtype == "text" and delta.get("text"):
                                        chunk = str(delta["text"])
                                        round_text += chunk
                                        yield {"type": "text_delta", "delta": chunk}
                                    elif dtype == "thought" or dtype == "thought_summary":
                                        t_chunk = str(delta.get("text") or delta.get("summary") or "")
                                        if t_chunk:
                                            thought_buffer += t_chunk
                                            yield {"type": "thought_delta", "delta": t_chunk}
                                elif etype == "step.stop":
                                    step = evt.get("step") or {}
                                    if step:
                                        round_steps.append(step)
                                        if step.get("type") == "thought":
                                            t_sum = _extract_thought_summary(step) or thought_buffer.strip()
                                            thought_buffer = ""
                                            if t_sum and t_sum not in thoughts:
                                                thoughts.append(t_sum)
                                                yield {"type": "thought", "text": t_sum}
                                        elif step.get("type") == "function_call":
                                            function_calls.append(step)
                                elif etype == "interaction.completed":
                                    interaction = evt.get("interaction") or {}
                                    i_steps = list(interaction.get("steps") or [])
                                    if i_steps and not round_steps:
                                        round_steps = i_steps
                                        for s in i_steps:
                                            if s.get("type") == "thought":
                                                t_sum = _extract_thought_summary(s)
                                                if t_sum and t_sum not in thoughts:
                                                    thoughts.append(t_sum)
                                                    yield {"type": "thought", "text": t_sum}
                                            elif s.get("type") == "function_call":
                                                function_calls.append(s)
                                            elif s.get("type") == "google_search_call":
                                                tid = f"gs-{len(tools_trace)}"
                                                q_in = json.dumps(s.get("arguments") or s.get("queries") or {}, ensure_ascii=False)
                                                tool_obj = {"id": tid, "name": "google_search", "input": q_in, "status": "ok"}
                                                tools_trace.append(tool_obj)
                                                yield {"type": "tool_end", "tool": tool_obj}
                                    if not round_text:
                                        ot = interaction.get("output_text")
                                        if ot:
                                            round_text = str(ot)
                                            yield {"type": "text_delta", "delta": round_text}

                    if hit_429_grounding:
                        use_native_grounding = False
                        continue

                    if thought_buffer.strip() and thought_buffer.strip() not in thoughts:
                        thoughts.append(thought_buffer.strip())
                        yield {"type": "thought", "text": thought_buffer.strip()}

                    round_idx += 1
                    history.extend(round_steps)
                    if round_text.strip():
                        full_text = round_text.strip()

                    if not function_calls:
                        if sources:
                            yield {"type": "sources", "sources": sources}
                        yield {
                            "type": "done",
                            "text": full_text,
                            "thoughts": thoughts,
                            "tools": tools_trace,
                            "sources": sources,
                            "scraped": scraped_pages,
                        }
                        return

                    tool_results = []
                    for call in function_calls:
                        cid = str(call.get("id") or f"tc-{len(tools_trace)}")
                        name = str(call.get("name") or "")
                        args = call.get("arguments") or {}
                        arg_preview = json.dumps(args, ensure_ascii=False)
                        start_obj = {"id": cid, "name": name, "input": arg_preview, "status": "running"}
                        yield {"type": "tool_start", "tool": start_obj}
                        payload = _execute_tool(name, args)
                        out_preview = (
                            f"{payload.get('count', 0)} results"
                            if name == "web_search"
                            else str(payload.get("url") or payload.get("error") or "")
                        )
                        end_obj = {
                            "id": cid,
                            "name": name,
                            "input": arg_preview,
                            "output": out_preview,
                            "status": "ok" if payload.get("ok") else "error",
                        }
                        tools_trace.append(end_obj)
                        yield {"type": "tool_end", "tool": end_obj}
                        if sources:
                            yield {"type": "sources", "sources": sources}
                        tool_results.append(
                            {
                                "type": "function_result",
                                "call_id": call.get("id", ""),
                                "name": name,
                                "result": json.dumps(payload, ensure_ascii=False),
                            }
                        )
                    history.extend(tool_results)

                if sources:
                    yield {"type": "sources", "sources": sources}
                yield {
                    "type": "done",
                    "text": full_text,
                    "thoughts": thoughts,
                    "tools": tools_trace,
                    "sources": sources,
                    "scraped": scraped_pages,
                }
                return
        except Exception as exc:
            yield {"type": "error", "error": str(exc)}
            return

    if provider == "ollama":
        base_url = config.get("ollamaBaseUrl", "http://localhost:11434").rstrip("/")
        full_text = ""
        try:
            with httpx.Client(timeout=180) as client:
                with client.stream(
                    "POST",
                    f"{base_url}/api/chat",
                    json={
                        "model": model,
                        "stream": True,
                        "messages": [
                            {"role": "system", "content": system_instruction},
                            {"role": "user", "content": user_input},
                        ],
                    },
                ) as res:
                    res.raise_for_status()
                    for line in res.iter_lines():
                        if not line:
                            continue
                        obj = json.loads(line)
                        chunk = str((obj.get("message") or {}).get("content") or "")
                        if chunk:
                            full_text += chunk
                            yield {"type": "text_delta", "delta": chunk}
            yield {"type": "done", "text": full_text.strip(), "thoughts": [], "tools": [], "sources": [], "scraped": []}
        except Exception as exc:
            yield {"type": "error", "error": str(exc)}
        return

    # OpenAI-compatible SSE streaming
    base_url = config.get("compatibleBaseUrl", "").rstrip("/")
    api_key = os.environ.get("OPENAI_COMPATIBLE_API_KEY", "")
    full_text = ""
    try:
        with httpx.Client(timeout=180) as client:
            with client.stream(
                "POST",
                f"{base_url}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"} if api_key else {},
                json={
                    "model": model,
                    "stream": True,
                    "messages": [
                        {"role": "system", "content": system_instruction},
                        {"role": "user", "content": user_input},
                    ],
                },
            ) as res:
                res.raise_for_status()
                for raw_line in res.iter_lines():
                    if not raw_line.startswith("data:"):
                        continue
                    data_str = raw_line[5:].strip()
                    if data_str == "[DONE]":
                        break
                    obj = json.loads(data_str)
                    delta = ((obj.get("choices") or [{}])[0].get("delta") or {}).get("content") or ""
                    if delta:
                        full_text += delta
                        yield {"type": "text_delta", "delta": delta}
        yield {"type": "done", "text": full_text.strip(), "thoughts": [], "tools": [], "sources": [], "scraped": []}
    except Exception as exc:
        yield {"type": "error", "error": str(exc)}


def call_configured_model_with_search_and_scrape(
    config: dict[str, Any],
    system_instruction: str,
    user_input: str,
    max_rounds: int = 5,
    max_scrapes: int = 6,
) -> tuple[str, list[dict[str, Any]]]:
    """
    Runs a model call equipped with BOTH live web search AND real scraping.
    Uses thinkingLevel from config and retries seamlessly on HTTP 429 grounding quota.
    """
    last_text = ""
    scraped: list[dict[str, Any]] = []
    for evt in stream_configured_model_with_search_and_scrape(
        config, system_instruction, user_input, max_rounds=max_rounds, max_scrapes=max_scrapes
    ):
        if evt["type"] == "error":
            raise RuntimeError(evt["error"])
        if evt["type"] == "done":
            last_text = evt.get("text", "")
            scraped = evt.get("scraped", [])
    return last_text, scraped


def run_agent_1_architect(raw_user_task: str, seed_urls: list[str], config: dict[str, Any]) -> Path:
    ensure_workstation()
    system_prompt = (
        "You are Agent 1 (Confirmation Architect) in falcon Agent. "
        "You have BOTH live web search and real scraping (scrape_url). "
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
    ensure_workstation()
    max_pages = int(config.get("maxPagesPerRun", 5))
    pre_scraped = [crawl_with_rust_or_python(u) for u in ctx.seed_urls[:max_pages]]
    system_prompt = (
        "You are Agent 2 (Isolated Field Executor) in falcon Agent. "
        "You have NO access to any user chat message. "
        "You have BOTH live web search and real scraping (scrape_url). "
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
