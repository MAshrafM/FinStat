#!/usr/bin/env python3
import argparse
import os
import random
import re
import subprocess
import sys
import time
from pathlib import Path

from google import genai
from google.genai import types
from google.genai.errors import APIError

# Ordered by preference. Override with --models or GEMINI_MODELS="a,b,c".
DEFAULT_MODELS = [
    "gemini-4-hydrogen",
    "gemini-4-neon",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
]

RETRYABLE = {429, 500, 502, 503, 504}   # retry, then fall back to next model
# Matched by class name so it works regardless of which httpx/httpcore variant is installed.
TRANSIENT_NAMES = ("timeout", "connect", "network", "remoteprotocol", "readerror", "closed")

FALLBACK_ONLY = {404}                   # model name invalid/unavailable: skip immediately

SKIP_DIRS = {".git", "node_modules", "dist", "build", "__pycache__", ".venv", "venv", "target"}
SKIP_SUFFIXES = {
    ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".pdf", ".zip", ".woff", ".woff2",
    ".lock", ".min.js", ".map", ".pyc", ".mp4", ".mp3",
}
KEY_FILES = [
    "package.json", "requirements.txt", "pyproject.toml", "Cargo.toml",
    "go.mod", "README.md", "AGENTS.md", "GEMINI.md",
]

VERDICTS = {
    "APPROVED": 0,
    "APPROVED WITH CHANGES": 2,
    "NOT READY": 3,
}

SYSTEM_INSTRUCTION = (
    "You are a principal software architect reviewing an AI coding agent's "
    "Implementation Plan before any code is written. Audit the plan against the "
    "repository structure and dependencies. Be concise, direct, and actionable. "
    "Structure your response into:\n"
    "1. Critical Risks & Breaking Changes\n"
    "2. Missing Edge Cases or Files\n"
    "3. Recommended Plan Edits (concrete bullet points)\n"
    "4. Sign-off Verdict\n\n"
    "For the Sign-off Verdict, decide whether the plan is sound and ready to be "
    "signed off so execution can start. Use these definitions:\n"
    "- APPROVED: the plan is sound, complete, and safe to execute as written.\n"
    "- APPROVED WITH CHANGES: the plan is fundamentally sound, but the listed edits "
    "should be applied before or during execution. No blockers.\n"
    "- NOT READY: there is at least one critical risk, missing piece, or flaw that "
    "must be resolved and the plan revised before any code is written.\n"
    "Give a one- or two-sentence justification, then finish your response with a "
    "final line in exactly this format and nothing after it:\n"
    "VERDICT: <APPROVED | APPROVED WITH CHANGES | NOT READY>"
)

def is_transient_network_error(exc: BaseException) -> bool:
    """True if exc (or anything in its cause chain) looks like a timeout/network failure."""
    seen = set()
    while exc is not None and id(exc) not in seen:
        seen.add(id(exc))
        if isinstance(exc, (TimeoutError, ConnectionError)):
            return True
        if any(t in type(exc).__name__.lower() for t in TRANSIENT_NAMES):
            return True
        exc = exc.__cause__ or exc.__context__
    return False

def list_files() -> list[str]:
    try:
        out = subprocess.check_output(
            ["git", "ls-files", "-z"], stderr=subprocess.DEVNULL
        ).decode("utf-8", "ignore")
        files = [f for f in out.split("\0") if f]
    except Exception:
        files = []
        for root, dirs, names in os.walk("."):
            dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
            files.extend(os.path.join(root, n)[2:] for n in names)
    return [f for f in files if not f.endswith(tuple(SKIP_SUFFIXES))]


def get_repo_context(max_files: int = 300, max_chars: int = 8000) -> str:
    files = list_files()
    tree = "\n".join(files[:max_files])
    if len(files) > max_files:
        tree += f"\n... (+{len(files) - max_files} more files)"
    parts = [f"### Repository File Tree\n{tree}"]

    for name in KEY_FILES:
        p = Path(name)
        if p.is_file():
            with p.open(encoding="utf-8", errors="ignore") as fh:
                parts.append(f"### File: {name}\n```\n{fh.read(max_chars)}\n```")
    return "\n\n".join(parts)


def stream_review(client, models, prompt, retries=3):
    """Stream from the first model that works. Returns (model, last_chunk, full_text)."""
    config = types.GenerateContentConfig(system_instruction=SYSTEM_INSTRUCTION, temperature=0.2)
    for model in models:
        for attempt in range(retries):
            pieces, last = [], None
            try:
                print(f"[{model}] Waiting for response...", file=sys.stderr)
                for chunk in client.models.generate_content_stream(
                    model=model, contents=prompt, config=config
                ):
                    if chunk.text:
                        print(chunk.text, end="", flush=True)
                        pieces.append(chunk.text)
                    last = chunk
                return model, last, "".join(pieces)

            except APIError as e:
                if pieces:
                    raise
                if e.code in RETRYABLE and attempt < retries - 1:
                    wait = 2 ** (attempt + 1) + random.uniform(0, 1)
                    print(f"[{model}] {e.code}. Retrying in {wait:.1f}s...", file=sys.stderr)
                    time.sleep(wait)
                    continue
                if e.code in RETRYABLE or e.code in FALLBACK_ONLY:
                    print(f"[{model}] Unavailable ({e.code}). Trying next model...", file=sys.stderr)
                    break
                raise

            except Exception as e:
                if not is_transient_network_error(e):
                    raise
                if pieces:
                    sys.exit(f"\n[{model}] Connection dropped mid-response: {type(e).__name__}")
                # Timed out or network failure before any output: don't retry the same model.
                print(f"[{model}] {type(e).__name__}. Trying next model...", file=sys.stderr)
                break
    return None, None, ""


def parse_verdict(text: str) -> str | None:
    matches = re.findall(
        r"VERDICT:\s*\**\s*(APPROVED WITH CHANGES|APPROVED|NOT READY)", text, re.IGNORECASE
    )
    return matches[-1].upper() if matches else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("plan", nargs="?", default=".antigravity/current_plan.md")
    ap.add_argument("--models", default=os.environ.get("GEMINI_MODELS", ""),
                    help="Comma-separated model list, in priority order")
    ap.add_argument("--list-models", action="store_true", help="Print available models and exit")
    ap.add_argument("--timeout", type=int, default=int(os.environ.get("GEMINI_TIMEOUT", "300")),
                    help="Per-request timeout in seconds (default 300)")
    args = ap.parse_args()

    if not os.environ.get("GEMINI_API_KEY"):
        sys.exit("Error: GEMINI_API_KEY environment variable is not set.")

    client = genai.Client(http_options=types.HttpOptions(timeout=args.timeout * 1000))  # ms

    if args.list_models:
        for m in client.models.list():
            print(m.name)
        return

    models = [m.strip() for m in args.models.split(",") if m.strip()] or DEFAULT_MODELS

    plan_path = Path(args.plan)
    if not plan_path.is_file():
        sys.exit(f"Error: Plan file not found at {plan_path}")

    prompt = (
        f"## Proposed Implementation Plan\n\n{plan_path.read_text(encoding='utf-8')}\n\n"
        f"## Repository Context\n\n{get_repo_context()}"
    )

    model, last, text = stream_review(client, models, prompt)
    if not last:
        sys.exit("\nError: all configured models failed or are overloaded. Try again shortly.")

    u = last.usage_metadata
    verdict = parse_verdict(text)
    icon = {"APPROVED": "🟢", "APPROVED WITH CHANGES": "🟡", "NOT READY": "🔴"}.get(verdict, "⚪")
    print(
        f"\n\n---\n{icon} Sign-off: {verdict or 'UNKNOWN (no verdict line found)'}\n"
        f"Model: {last.model_version or model} | "
        f"Tokens sent: {u.prompt_token_count}, received: {u.candidates_token_count}"
    )
    sys.exit(VERDICTS.get(verdict, 1))


if __name__ == "__main__":
    main()