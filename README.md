# sentry-self-hosted-mcp-wrapper

A lightweight HTTP wrapper that connects a self-hosted Sentry instance to Claude.ai
as a custom MCP connector — without modifying or forking `@sentry/mcp-server`.

## How It Works

```
Claude.ai / Claude Android
        │  Streamable HTTP (MCP)
        ▼
[ This wrapper — Hono HTTP server ]
        │  stdin/stdout
        ▼
[ npx @sentry/mcp-server@latest (child process) ]
        │  Sentry REST API
        ▼
[ your-sentry.example.com ]
```

Each Claude session gets its own spawned `@sentry/mcp-server` child process.
Messages are forwarded transparently at the transport level — all Sentry tools
work automatically without any hardcoding in this wrapper.

## Requirements

- Node.js 22+
- A publicly reachable HTTPS endpoint (required for claude.ai connector)
- A Sentry user auth token with read access

## Local Development

```bash
cp .env.example .env
# Fill in SENTRY_HOST, SENTRY_ACCESS_TOKEN, WRAPPER_AUTH_TOKEN
npm install
npm run dev
```

Verify it's running:

```bash
# Should return MCP-Protocol-Version: 2025-06-18
curl -si -X HEAD http://localhost:3000/

# Should return { "status": "ok" }
curl -s http://localhost:3000/health
```

## Deploy on EC2 (ARM64/Graviton)

1. SSH into your EC2 instance and install Docker:
   ```bash
   sudo apt-get update && sudo apt-get install -y docker.io docker-compose-plugin
   sudo systemctl enable --now docker
   sudo usermod -aG docker $USER && newgrp docker
   ```

2. Clone this repo:
   ```bash
   git clone git@github.com:charsme/sentry-self-hosted-mcp-wrapper.git
   cd sentry-self-hosted-mcp-wrapper
   ```

3. Copy and fill in env vars:
   ```bash
   cp .env.example .env
   nano .env
   ```

4. Build and start:
   ```bash
   docker compose up -d --build
   ```

5. Configure Nginx to proxy HTTPS → `localhost:3000` and point your domain at the instance.
   Ensure the public URL is reachable from [Anthropic's IP ranges](https://docs.anthropic.com/ip-addresses).

## Register on claude.ai

1. Go to **claude.ai → Settings → Connectors → Add Custom Connector**
2. Enter a name (e.g. `Sentry Diricare`) and your public HTTPS URL (e.g. `https://sentry-mcp.diricare.com`)
3. Claude validates via `HEAD /` and then completes an OAuth flow automatically — no user prompt needed
4. Once added on web, it syncs automatically to Claude Android

> **Auth note:** The wrapper implements a minimal OAuth server (`/.well-known/oauth-*`, `/authorize`, `/token`). Claude.ai uses this to obtain the `WRAPPER_AUTH_TOKEN` automatically via OAuth authorization-code flow. No manual token entry is required.

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `SENTRY_HOST` | ✅ | — | Hostname only, no `https://` (e.g. `sentry.diricare.com`) |
| `SENTRY_ACCESS_TOKEN` | ✅ | — | Sentry user auth token (Settings → Auth Tokens) |
| `WRAPPER_AUTH_TOKEN` | ✅ | — | Bearer token protecting this wrapper's endpoint |
| `PORT` | ❌ | `3000` | HTTP listen port |
| `MCP_DISABLE_SKILLS` | ❌ | `seer` | Skills to disable in sentry-mcp (`seer` = Sentry AI, unavailable on self-hosted) |
| `MAX_SESSIONS` | ❌ | `10` | Max concurrent Claude sessions (each spawns one child process) |

## Notes

- On child process crash the session terminates; Claude reconnects automatically with a fresh session
- `MAX_SESSIONS` caps memory and CPU — each session runs a Node.js child process
- The MCP initialize request requires `Accept: application/json, text/event-stream` (Claude sends this automatically)
