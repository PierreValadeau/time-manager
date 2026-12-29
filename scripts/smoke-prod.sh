#!/usr/bin/env bash
# Starts docker-compose.prod.yml on an empty database and checks that the app answers
set -euo pipefail
cd "$(dirname "$0")/.."

# Own project name: never touches the real database
export COMPOSE_PROJECT_NAME=tm-smoke COMPOSE_FILE=docker-compose.prod.yml
tmp=$(mktemp -d)
export COMPOSE_ENV_FILES=$tmp/.env
email=admin@smoke.test
password=$(openssl rand -hex 12)
api=http://127.0.0.1:3100/api/v1
front=http://127.0.0.1:8100

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    docker compose ps -a || true
    docker compose logs --tail 50 || true
  fi
  docker compose down -v --remove-orphans > /dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

fail() { echo "FAIL: $1" >&2; exit 1; }
expect() { [ "$2" = "$3" ] || fail "$1: expected $2, got $3"; echo "ok: $1"; }
code() { curl -sS -o /dev/null -w '%{http_code}' "$@"; }

echo "== Missing settings stop the deployment"
grep -v '^COMPOSE_FILE=' .env.prod.example > "$tmp/.env"
if docker compose config -q 2> /dev/null; then fail "an empty .env is accepted"; fi

sed -i -e "s/^DOMAIN=.*/DOMAIN=smoke.test/" \
  -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 32)/" \
  -e "s/^JWT_SECRET=.*/JWT_SECRET=$(openssl rand -hex 32)/" \
  -e "s/^SMTP_HOST=.*/SMTP_HOST=127.0.0.1/" \
  -e "s/^SMTP_USER=.*/SMTP_USER=smoke/" -e "s/^SMTP_PASSWORD=.*/SMTP_PASSWORD=smoke/" \
  -e "s/^MAIL_FROM=.*/MAIL_FROM=no-reply@smoke.test/" "$tmp/.env"

echo "== Build, migrate, create the admin, start"
docker compose build --pull
docker compose run --rm migrate
ADMIN_EMAIL=$email ADMIN_PASSWORD=$password \
  docker compose run --rm -e ADMIN_EMAIL -e ADMIN_PASSWORD migrate node dist/prisma/seed.js
docker compose up -d --wait

echo "== The app answers"
expect "front page" 200 "$(code "$front/conges")"
script=$(curl -sS "$front/" | grep -o '/assets/[^"]*\.js' | head -n 1)
expect "built JavaScript file" 200 "$(code "$front$script")"
expect "API health" 200 "$(code "$api/health")"
expect "login" 200 "$(code -X POST "$api/auth/login" -H 'content-type: application/json' \
  -d "{\"email\":\"$email\",\"password\":\"$password\"}")"

echo "== Security headers and logs"
expect "CSP on a page and on a 404" 2 \
  "$(curl -sSI "$front/" "$front/assets/missing.js" | grep -ci '^content-security-policy:' || true)"
curl -sS -o /dev/null "$front/reset-password?token=smoke-token"
expect "reset token absent from the logs" 0 "$(docker compose logs | grep -c smoke-token || true)"

echo "Production smoke test passed"
