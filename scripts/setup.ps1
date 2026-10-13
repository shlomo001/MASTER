# Windows setup. Run from the project folder:
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1

function Step($title) { Write-Host ""; Write-Host "==> $title" -ForegroundColor Cyan }
function Fail($msg) { Write-Host ""; Write-Host "FAILED: $msg" -ForegroundColor Red; exit 1 }
function Run($title, [scriptblock]$cmd) {
  Step $title
  & $cmd
  if ($LASTEXITCODE -ne 0) { Fail "$title (exit code $LASTEXITCODE). Send the output above to Claude." }
}

Step "Checking tools"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail "Node.js is missing. Install Node.js 22 from https://nodejs.org and open a new terminal." }
$nodeMajor = [int]((node -v).TrimStart('v').Split('.')[0])
if ($nodeMajor -lt 20) { Fail "Node.js $(node -v) is too old. Install Node.js 22 from https://nodejs.org" }
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Fail "Docker is missing. Install Docker Desktop and start it." }
docker info *> $null
if ($LASTEXITCODE -ne 0) { Fail "Docker is installed but not running. Start Docker Desktop, wait until it says 'running', and run this script again." }
Write-Host "node $(node -v), docker OK"

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  Run "Installing pnpm" { npm install -g pnpm@10 }
}

if (-not (Test-Path .env)) {
  Copy-Item .env.example .env
  Write-Host "Created .env - open it and paste the bot token after DISCORD_BOT_TOKEN=" -ForegroundColor Yellow
}

Run "Installing packages (pnpm install)" { pnpm install }
Run "Starting Postgres (docker compose)" { docker compose up -d db }

Step "Waiting for Postgres"
$ready = $false
for ($i = 0; $i -lt 30; $i++) {
  docker compose exec -T db pg_isready -U ng *> $null
  if ($LASTEXITCODE -eq 0) { $ready = $true; break }
  Start-Sleep -Seconds 2
}
if (-not $ready) { Fail "Postgres did not start. Run 'docker compose logs db' and send the output to Claude." }
Write-Host "Postgres is ready"

Run "Generating database client" { pnpm db:generate }
Run "Creating / updating tables" { pnpm db:migrate }

Write-Host ""
Write-Host "DONE." -ForegroundColor Green
Write-Host "1. Make sure the token is in .env (DISCORD_BOT_TOKEN=...)"
Write-Host "2. Optional - load the backup:  cmd /c `"docker compose exec -T db psql -U ng newgamers < newgamers-backup.sql`""
Write-Host "3. Start the bot:  pnpm bot"
