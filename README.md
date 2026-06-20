# Tab Triage → Obsidian

AI-powered Chrome extension that triages all your open tabs in one click.

Claude looks at every open tab and decides: **keep open**, **save as a note**, or **close**. The keepers land in your Obsidian vault as structured Markdown and get grouped by topic in Chrome. The rest gets closed.

No cloud storage. No subscriptions. Runs locally.

---

## How it works

```
[Chrome extension]
  → reads all open tabs (title + page text)
  → POST /triage

[FastAPI backend]
  → Claude decides: keep_open / save_and_close / close
  → returns decisions + category + summary per tab

[You review in the popup — override anything]
  → click Apply

[Backend] writes Markdown notes to your vault
[Extension] closes tabs, groups keepers by category
```

---

## Requirements

- Python 3.10+
- Google Chrome
- [Anthropic API key](https://console.anthropic.com/) (pay-per-use, ~$0.01–0.05 per triage session)

---

## Setup

### 1. Clone the repo

```bash
git clone https://github.com/yourusername/tab-triage-obsidian.git
cd tab-triage-obsidian
```

### 2. Configure

```bash
cp .env.example .env
```

Open `.env` and fill in:

```
ANTHROPIC_API_KEY=sk-ant-...
VAULT_PATH=/path/to/your/obsidian/vault
```

`VAULT_PATH` is the root folder of your Obsidian vault (where your `.md` files live).

### 3. Start the backend

**Windows:**
```powershell
powershell -ExecutionPolicy Bypass -File run.ps1
```

**Mac / Linux:**
```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --port 8000
```

Keep this terminal window open while using the extension.

### 4. Load the extension

1. Go to `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** → select this folder
4. Pin the extension to your toolbar

### 5. Use it

Click the extension icon → **Scan tabs** → review the plan → **Apply**

Notes appear in `<your vault>/Inbox/<Category>/` as Markdown files with frontmatter.

---

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `ANTHROPIC_API_KEY` | required | Your Anthropic API key |
| `VAULT_PATH` | required | Absolute path to your Obsidian vault root |
| `TRIAGE_MODEL` | `claude-sonnet-4-6` | Switch to `claude-haiku-4-5-20251001` for cheaper/faster triage |

---

## File structure

```
tab-triage-obsidian/
├── manifest.json   # Chrome extension manifest (MV3)
├── popup.html      # Extension popup UI
├── popup.js        # Tab reading, batched extraction, apply logic
├── main.py         # FastAPI backend — triage + vault write
├── requirements.txt
├── run.ps1         # Windows one-command launcher
├── .env.example
└── .gitignore
```

---

## Notes

- **Nothing closes until you hit Apply.** Every AI decision is overridable via dropdown.
- **Pinned tabs are never closed.** `Ctrl+Shift+T` reopens the last closed tab.
- **Obsidian doesn't need to be running.** The backend writes files directly to disk. Your sync (Obsidian Sync / iCloud / Git / Syncthing) carries them to mobile automatically.
- **Your API key stays in the backend**, never in the extension. The backend binds to `127.0.0.1` only — don't expose it publicly.
- **222 tabs?** No problem. Extraction runs 8 tabs at a time with a 4s timeout per tab. Triage is batched (60 tabs per Claude call).

---

## Cost

Roughly $0.01–0.05 per session depending on how many tabs you scan and which model you use. Switch to `claude-haiku-4-5-20251001` in `.env` to cut costs on large tab piles.
