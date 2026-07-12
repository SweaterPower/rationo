#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
COMPOSE_FILE="docker/docker-compose.yml"
COMPOSE="docker compose -f ${ROOT_DIR}/${COMPOSE_FILE}"

echo "Rationo setup: starting from $ROOT_DIR"

# Ensure we are in repo root
if [ ! -d "$ROOT_DIR/.git" ]; then
  echo "Error: Script must be run from the repository root (where .git is located)."
  exit 1
fi

# ── Prerequisites check ────────────────────────────────────────────────
if ! command -v docker &>/dev/null; then
  echo "Error: Docker is not installed. Please install Docker and Docker Compose first."
  exit 1
fi

# ── Step 1: Configure environment ──────────────────────────────────────
echo ""
echo "Step 1: Configure environment"
if [ -f "$ROOT_DIR/.env" ]; then
  echo "  .env already exists. Using existing file."
  echo "  Please verify it has the required values (especially ENCRYPTION_KEY)."
else
  cp "$ROOT_DIR/.env.example" "$ROOT_DIR/.env"
  # Generate a random encryption key so the app works immediately
  ENC_KEY=$(openssl rand -hex 32 2>/dev/null || echo "0000000000000000000000000000000000000000000000000000000000000000")
  if [ "$ENC_KEY" != "0000000000000000000000000000000000000000000000000000000000000000" ]; then
    # Replace the placeholder encryption key with a real one
    if [[ "$OSTYPE" == "darwin"* ]]; then
      sed -i '' "s/ENCRYPTION_KEY=0000000000000000000000000000000000000000000000000000000000000000/ENCRYPTION_KEY=${ENC_KEY}/" "$ROOT_DIR/.env"
    else
      sed -i "s/ENCRYPTION_KEY=0000000000000000000000000000000000000000000000000000000000000000/ENCRYPTION_KEY=${ENC_KEY}/" "$ROOT_DIR/.env"
    fi
    echo "  Generated a random ENCRYPTION_KEY."
  fi
  echo "  Created .env from .env.example. Edit it to add your LLM API key if desired."
fi

# ── Step 2: Build the dev image ────────────────────────────────────────
echo ""
echo "Step 2: Build the development Docker image"
${COMPOSE} build app

# ── Step 3: Start infrastructure ───────────────────────────────────────
echo ""
echo "Step 3: Start PostgreSQL and Redis"
${COMPOSE} up -d postgres redis
echo "  Waiting for services to be healthy..."
# Wait for PostgreSQL healthcheck
${COMPOSE} exec -T postgres sh -c "until pg_isready -U rationo; do sleep 1; done" 2>/dev/null \
  || ${COMPOSE} run --rm app sh -c "while ! nc -z postgres 5432; do sleep 1; done" 2>/dev/null || true
sleep 2
echo "  Infrastructure is ready."

# ── Step 4: Run database migrations ────────────────────────────────────
echo ""
echo "Step 4: Run database migrations"
${COMPOSE} run --rm app sh -c "cd packages/database && npx drizzle-kit push"
echo "  Migrations completed."

# ── Step 5: Seed a dev user ────────────────────────────────────────────
echo ""
echo "Step 5: Seed a dev user"
${COMPOSE} exec -T postgres psql -U rationo -d rationo -c "
INSERT INTO users (id, email, name)
VALUES ('00000000-0000-4000-a000-000000000001', 'dev@example.com', 'Dev User')
ON CONFLICT DO NOTHING;
"
echo "  Dev user seeded."

# ── Step 6: Start the dev servers ──────────────────────────────────────
echo ""
echo "Step 6: Start development servers"
echo "  Starting API (port 3001) and Web (port 3000)..."
${COMPOSE} up -d api web

echo ""
echo "───────────────────────────────────────────────────────────────────"
echo "  Setup complete!"
echo ""
echo "  Open http://localhost:3000 in your browser."
echo ""
echo "  To stop all services:"
echo "    docker compose -f ${COMPOSE_FILE} down"
echo ""
echo "  To view logs:"
echo "    docker compose -f ${COMPOSE_FILE} logs -f api"
echo "    docker compose -f ${COMPOSE_FILE} logs -f web"
echo ""
echo "  To run one-off commands (e.g., drizzle studio, tests):"
echo "    docker compose -f ${COMPOSE_FILE} run --rm app <command>"
echo ""
echo "  Examples:"
echo "    docker compose -f ${COMPOSE_FILE} run --rm app npm run test"
echo "    docker compose -f ${COMPOSE_FILE} run --rm app npx drizzle-kit studio"
echo "    docker compose -f ${COMPOSE_FILE} run --rm app sh"
echo "───────────────────────────────────────────────────────────────────"