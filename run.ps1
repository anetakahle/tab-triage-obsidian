# run.ps1 — start the Tab Triage backend
# Usage: powershell -ExecutionPolicy Bypass -File run.ps1

Set-Location $PSScriptRoot

if (-not (Test-Path ".venv")) {
    Write-Host "First run: creating virtual environment..." -ForegroundColor Cyan
    python -m venv .venv
    .\.venv\Scripts\pip.exe install -r requirements.txt --quiet
}

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host ""
    Write-Host "Created .env -> fill in ANTHROPIC_API_KEY and VAULT_PATH, then run again." -ForegroundColor Yellow
    exit 1
}

Write-Host "Backend running at http://127.0.0.1:8000  (Ctrl+C to stop)" -ForegroundColor Green
.\.venv\Scripts\uvicorn.exe main:app --port 8000
