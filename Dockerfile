# syntax=docker/dockerfile:1
# SIGNAL: one container with the dashboard, API v1, login, decision store and the Python engine.
# Build:  docker build -t signal .
# Run:    docker compose up            (see docs/DEPLOY.md)
# No raw data, database, password or secret is ever baked into this image.

# ---- build stage: JavaScript dependencies and the Node server build --------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -f /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    npm install -g bun@1.4.4 --no-audit --no-fund
COPY package.json bun.lock bunfig.toml ./
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -f /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    bun install --frozen-lockfile
COPY . .
RUN NITRO_PRESET=node-server node node_modules/vite/bin/vite.js build

# ---- runtime stage: Python 3.11 + the Node 22 binary (Debian bookworm, no apt needed) ----------
FROM node:22-bookworm-slim AS node
FROM python:3.11-slim-bookworm AS runtime
COPY --from=node /usr/local/bin/node /usr/local/bin/node
ENV NODE_ENV=production \
    PORT=3000 \
    SIGNAL_DATA_DIR=/data \
    SIGNAL_DECISION_STORE=sqlite \
    SIGNAL_DATA=/data/raw \
    PATH=/opt/venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1
RUN groupadd --gid 1000 signal && useradd --uid 1000 --gid signal --no-create-home --shell /usr/sbin/nologin signal
WORKDIR /app
# Python engine (runtime dependencies only, no dev/test extras)
COPY pyproject.toml ./
COPY engine ./engine
# Optional build-time CA for networks with a TLS-inspecting proxy: docker build --secret id=build_ca,src=ca.crt
# (mounted only for this step, never stored in the image; ignored when absent).
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -f /run/secrets/build_ca ]; then export PIP_CERT=/run/secrets/build_ca; fi; \
    python3 -m venv /opt/venv && pip install --no-compile . && rm -rf /root/.cache build *.egg-info \
    && find /opt/venv -depth -type d \( -name tests -o -name __pycache__ \) -exec rm -rf {} +
# Built app, committed pseudonymised outputs, dataset configs and the user CLI
COPY --from=build /app/.output ./.output
COPY outputs ./outputs
COPY datasets ./datasets
COPY scripts/users.ts scripts/db.ts scripts/privacy_scan.py ./scripts/
COPY src/server/security ./src/server/security
COPY src/server/db ./src/server/db
# Postgres migrations (also bundled into the server) and the pure-JS client for the CLIs above
COPY db ./db
COPY --from=build /app/node_modules/postgres ./node_modules/postgres
COPY package.json ./
# Persistent files live under /data (mount a volume there): uploads/, cache/, and signal.db when no
# DATABASE_URL is set (with DATABASE_URL, users, decisions and the audit trail live in Postgres).
RUN mkdir -p /data && chown signal:signal /data
USER signal
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", ".output/server/index.mjs"]
