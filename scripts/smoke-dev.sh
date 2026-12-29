#!/usr/bin/env bash
# Starts docker-compose.yml on an empty database and checks that the app answers.
# Locally, stop the dev stack first: it uses the same ports
set -euo pipefail
cd "$(dirname "$0")/.."

tmp=$(mktemp -d)
# Own project name: never touches the database of the dev stack
export COMPOSE_PROJECT_NAME=tm-smoke-dev COMPOSE_FILE=docker-compose.yml:$tmp/override.yml
email=admin@smoke.test
password=$(openssl rand -hex 12)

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

expect() { [ "$2" = "$3" ] || { echo "FAIL: $1: expected $2, got $3" >&2; exit 1; }; echo "ok: $1"; }
code() { curl -sS -o /dev/null -w '%{http_code}' "$@"; }

echo "== Start, with the settings of backend/.env.example"
sed -e "s/^JWT_SECRET=.*/JWT_SECRET=$(openssl rand -hex 32)/" \
  -e "s/^ADMIN_EMAIL=.*/ADMIN_EMAIL=$email/" -e "s/^ADMIN_PASSWORD=.*/ADMIN_PASSWORD=$password/" \
  backend/.env.example > "$tmp/backend.env"
# Used instead of backend/.env
printf 'services:\n  backend:\n    env_file: !override %s\n' "$tmp/backend.env" > "$tmp/override.yml"
docker compose up -d --build --wait

echo "== Every address of the README"
for url in localhost:3000/api/v1/health localhost:5173/ localhost:8080/ localhost:8080/api/v1/health localhost:8025/; do
  timeout 90 sh -c "until curl -sfo /dev/null http://$url; do sleep 1; done" || { echo "FAIL: $url does not answer" >&2; exit 1; }
  echo "ok: $url"
done

echo "== Hot reload through the reverse proxy"
# Stays open once accepted, hence the --max-time
expect "WebSocket accepted" 101 "$(curl -s -o /dev/null -w '%{http_code}' --http1.1 --max-time 3 \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Protocol: vite-hmr' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: c21va2Utc21va2Utc21vaw==' http://localhost:8080/ || true)"

echo "== Database, session and emails"
docker compose exec -T backend npx prisma db seed
expect "login" 200 "$(code -c "$tmp/jar" -X POST http://localhost:8080/api/v1/auth/login \
  -H 'content-type: application/json' -d "{\"email\":\"$email\",\"password\":\"$password\"}")"
expect "session cookie accepted" 200 "$(code -b "$tmp/jar" http://localhost:8080/api/v1/auth/me)"
expect "password reset asked" 202 "$(code -X POST http://localhost:8080/api/v1/auth/password/forgot \
  -H 'content-type: application/json' -d "{\"email\":\"$email\"}")"
timeout 15 sh -c "until curl -s http://localhost:8025/api/v1/messages | grep -q '$email'; do sleep 1; done" \
  || { echo "FAIL: the email did not reach Mailpit" >&2; exit 1; }
echo "ok: email caught by Mailpit"

echo "Dev smoke test passed"
