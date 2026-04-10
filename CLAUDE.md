# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview
A lightweight remote MCP HTTP wrapper around the official `@sentry/mcp-server` stdio package. Enables connecting a self-hosted Sentry instance to Claude.ai and Claude Android as a custom MCP connector — without forking or modifying the official sentry-mcp source.

**Target Sentry instance:** sentry.diricare.com (self-hosted, ARM64 EC2, ap-southeast-1)

---

## Commands

```bash
npm install          # Install deps
npm run dev          # Local dev with watch
npm run build        # Compile TypeScript
npm start            # Run built output
docker compose up --build  # Docker local test
```

No test runner is configured yet. When adding one, update this file.

---

## Architecture

```
Claude.ai / Claude Android
        │  Streamable HTTP (MCP)
        ▼
[ This Wrapper — Hono HTTP Server ]
        │  spawns & communicates via stdio
        ▼
[ @sentry/mcp-server (child process) ]
        │  Sentry REST API
        ▼
[ sentry.diricare.com ]
```

**Key design decision:** Each MCP session gets its own spawned `@sentry/mcp-server` child process. Do NOT share one child process across sessions — MCP stdio is stateful and not multiplexable.

**Planned source layout:**
```
src/
  config/env.ts        # Zod schema, env parsing, typed config export
  mcp/bridge.ts        # Core: StdioClientTransport ↔ StreamableHTTPServerTransport
  mcp/session.ts       # Session lifecycle: spawn, track, cleanup, restart
  server/app.ts        # Hono app setup, routes, auth middleware
  server/handlers.ts   # MCP HTTP request handlers
  index.ts             # Entrypoint
```

---

## Critical MCP HTTP Protocol Requirements

These exact behaviors are required for Claude to connect successfully:

1. **HEAD `/`** → return `MCP-Protocol-Version: 2025-06-18` header
2. **GET `/`** → `405 Method Not Allowed` with `Allow: POST` header — NOT 501 (Claude treats 501 as fatal)
3. **POST `/`** → main MCP endpoint (Streamable HTTP); `Mcp-Session-Id` header routes to existing child process
4. **GET `/sse`** → optional SSE fallback
5. **GET `/health`** → `200 OK` `{ status: "ok" }` — exempt from auth

---

## Session Management

- New `POST /` without `Mcp-Session-Id`: spawn new child, assign new session ID
- Existing `Mcp-Session-Id`: route to that child process
- Idle timeout: 10 min → kill child, clean up
- Child crash: exponential backoff restart (1s → 2s → 4s, max 30s); return `503` while restarting
- `MAX_SESSIONS` env (default: `10`) caps concurrent sessions

---

## Auth

Bearer token middleware on all routes except `GET /health` and `HEAD /`:
```
Authorization: Bearer <WRAPPER_AUTH_TOKEN>
```

---

## Child Process Spawn

```
npx @sentry/mcp-server@latest \
  --access-token=<SENTRY_ACCESS_TOKEN> \
  --host=<SENTRY_HOST> \
  --disable-skills=<MCP_DISABLE_SKILLS>
```

Use `StdioClientTransport` from `@modelcontextprotocol/sdk/client/stdio.js`. Capture stderr for logging.

---

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `SENTRY_HOST` | ✅ | Hostname only, no `https://` (e.g. `sentry.diricare.com`) |
| `SENTRY_ACCESS_TOKEN` | ✅ | Sentry user auth token |
| `WRAPPER_AUTH_TOKEN` | ✅ | Bearer token protecting this wrapper |
| `PORT` | ❌ | HTTP port (default: `3000`) |
| `MCP_DISABLE_SKILLS` | ❌ | Pass-through to sentry-mcp; set `seer` for self-hosted |
| `MAX_SESSIONS` | ❌ | Max concurrent sessions (default: `10`) |

---

## Known Limitations

- Seer (Sentry AI) disabled — not available on self-hosted Sentry; always set `MCP_DISABLE_SKILLS=seer`
- AI-powered `search_events` / `search_issues` require `OPENAI_API_KEY` in the child process — omit for now
- stdio transport on `@sentry/mcp-server` is marked "work in progress" by Sentry team

---

## Deployment

- Docker base: `node:22-alpine` (native ARM64, no cross-compilation)
- Reverse proxy (Nginx/ALB) handles TLS termination
- Public endpoint must be reachable from [Anthropic's IP ranges](https://docs.anthropic.com/ip-addresses)
- Register at: claude.ai → Settings → Connectors → Add Custom Connector → enter the public HTTPS URL
