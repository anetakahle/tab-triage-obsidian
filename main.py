"""
Tab Triage backend.

Run:
  pip install fastapi uvicorn anthropic python-dotenv
  # put ANTHROPIC_API_KEY and VAULT_PATH in a .env file (copy .env.example)
  uvicorn main:app --port 8000

Notes land in  VAULT_PATH/Inbox/<Category>/<Title>.md
Obsidian does NOT need to be open — files are written straight to disk; your
existing sync (Obsidian Sync / Git / Syncthing) carries them to mobile.
"""

import os
import re
import json
import datetime
from pathlib import Path

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import anthropic

VAULT_PATH = Path(os.environ.get("VAULT_PATH", "")).expanduser()
INBOX_SUBDIR = "Inbox"
MODEL = os.environ.get("TRIAGE_MODEL", "claude-sonnet-4-6")

client = anthropic.Anthropic()

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------- /triage : classify only, no side effects ----------

class Tab(BaseModel):
    id: int
    url: str
    title: str = ""
    text: str = ""

class TriageIn(BaseModel):
    tabs: list[Tab]

SYSTEM = (
    "You triage a user's open browser tabs. For each tab pick exactly one action:\n"
    "- keep_open: still actively useful / in-progress work the user likely wants left open.\n"
    "- save_and_close: worth keeping the content as a note, but no need to stay open "
    "(articles, docs, references, finished research).\n"
    "- close: junk, duplicate, transient, or no lasting value (search result pages, "
    "login screens, blank/new tabs, dead ends).\n"
    "Also give: category (1-3 words, REUSE the same wording across similar tabs so they "
    "group together) and summary (one sentence).\n"
    "Return ONLY a JSON array. No prose, no markdown, no code fences.\n"
    'Each element: {"id": <int>, "action": "keep_open|save_and_close|close", '
    '"category": "<str>", "summary": "<str>"}'
)

def build_user(tabs: list[Tab]) -> str:
    blocks = []
    for t in tabs:
        snippet = (t.text or "").replace("\n", " ")[:1200]
        blocks.append(f"#{t.id} | {t.title} | {t.url}\n{snippet}")
    return "Tabs:\n\n" + "\n\n---\n\n".join(blocks)

def parse_json(s: str):
    s = s.strip()
    s = re.sub(r"^```(?:json)?\s*|\s*```$", "", s, flags=re.DOTALL).strip()
    return json.loads(s)

@app.post("/triage")
def triage(inp: TriageIn):
    msg = client.messages.create(
        model=MODEL,
        max_tokens=4096,
        system=SYSTEM,
        messages=[{"role": "user", "content": build_user(inp.tabs)}],
    )
    decisions = parse_json(msg.content[0].text)
    by_id = {t.id: t for t in inp.tabs}
    for d in decisions:
        src = by_id.get(d.get("id"))
        if src:
            d.setdefault("url", src.url)
            d.setdefault("title", src.title)
    return {"decisions": decisions}

# ---------- /apply : write confirmed notes to the vault ----------

class SaveItem(BaseModel):
    url: str
    title: str = ""
    category: str = "Misc"
    summary: str = ""
    text: str = ""

class ApplyIn(BaseModel):
    items: list[SaveItem]

def sanitize(name: str) -> str:
    name = re.sub(r'[\\/:*?"<>|#^\[\]]', "", name).strip()
    return (name or "untitled")[:80]

@app.post("/apply")
def apply(inp: ApplyIn):
    if not VAULT_PATH or not VAULT_PATH.exists():
        return {"error": f"VAULT_PATH not set or does not exist: '{VAULT_PATH}'"}
    today = datetime.date.today().isoformat()
    saved = []
    for it in inp.items:
        category = it.category or "Misc"
        folder = VAULT_PATH / INBOX_SUBDIR / sanitize(category)
        folder.mkdir(parents=True, exist_ok=True)

        path = folder / f"{sanitize(it.title)}.md"
        if path.exists():
            path = folder / f"{sanitize(it.title)} {today}.md"

        tag = re.sub(r"\s+", "-", category.lower())
        front = (
            "---\n"
            f"title: {it.title}\n"
            f'url: "{it.url}"\n'
            f"category: {category}\n"
            f"date: {today}\n"
            f"tags: [tab-triage, {tag}]\n"
            "---\n\n"
        )
        body = (it.summary or "").strip() + "\n\n"
        if it.text:
            body += "## Captured content\n\n" + it.text.strip()[:6000] + "\n\n"
        body += f"[Open original]({it.url})\n"

        path.write_text(front + body, encoding="utf-8")
        saved.append(str(path))
    return {"saved": saved}
