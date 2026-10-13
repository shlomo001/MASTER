#!/usr/bin/env bash
# Mac / Linux setup. Run from the project folder:  bash scripts/setup.sh
set -euo pipefail
step() { echo; echo "==> $1"; }
fail() { echo; echo "FAILED: $1"; exit 1; }

step "Checking tools"
command -v node >/dev/null || fail "Node.js is missing. Install Node.js 22 from https://nodejs.org"
command -v docker >/dev/null || fail "Docker is missing. Install Docker Desktop and start it."
docker info >/dev/null 2>&1 || fail "Docker is not running. Start Docker Desktop and run again."
command -v pnpm >/dev/null || npm install -g pnpm@10

if [ ! -f .env ]; then cp .env.example .env; echo "Created .env - paste the bot token after DISCORD_BOT_TOKEN="; fi

step "Installing packages";        pnpm install
step "Starting Postgres";          docker compose up -d db
step "Waiting for Postgres"
for i in $(seq 1 30); do docker compose exec -T db pg_isready -U ng >/dev/null 2>&1 && break; sleep 2; done
docker compose exec -T db pg_isready -U ng >/dev/null 2>&1 || fail "Postgres did not start (docker compose logs db)"
step "Generating database client";  pnpm db:generate
step "Creating / updating tables"; pnpm db:migrate
echo; echo "DONE. Put the token in .env, then: pnpm bot"
