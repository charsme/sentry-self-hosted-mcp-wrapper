# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview
A lightweight remote MCP HTTP wrapper around the official `@sentry/mcp-server` stdio package. Enables connecting a self-hosted Sentry instance to Claude.ai and Claude Android as a custom MCP connector — without forking or modifying the official sentry-mcp source.

**Deployed at:** `https://sentry-mcp.internals.diricare.com` (ARM64 EC2, ap-southeast-1, behind Traefik)  
**Target Sentry instance:** `sentry.diricare.com`

---

## Commands

```bash
npm install          # Install deps
npm run dev          # Local dev with watch
npm run build        # Compile TypeScript
npm start            # Run built output
npm test             # Run Vitest test suite
docker compose up --build  # Docker local test
```

---

## Architecture

```
Claude.ai / Claude Android
        │  Streamable HTTP (MCP) + OAuth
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

**Source layout:**
```
src/
  config/env.ts        # Zod schema, env parsing, typed config export
  mcp/bridge.ts        # wire(): StdioClientTransport ↔ WebStandardStreamableHTTPServerTransport
  mcp/session.ts       # SessionManager: create, route, terminate sessions
  server/auth.ts       # bearerAuth() Hono middleware
  server/app.ts        # Hono app: all routes + OAuth discovery endpoints
  index.ts             # Entrypoint: parse config, start server
```

---

## HTTP Routes

| Method | Path | Auth | Behavior |
|--------|------|------|----------|
| HEAD | `/` | No | `200` + `MCP-Protocol-Version: 2025-06-18` |
| GET | `/` | No | `405` + `Allow: POST` |
| GET | `/health` | No | `200` `{ status: "ok" }` |
| POST | `/` | Yes (Bearer) | Route to session's transport |
| DELETE | `/` | Yes (Bearer) | Terminate session by `Mcp-Session-Id` |
| GET | `/.well-known/oauth-protected-resource` | No | OAuth resource metadata |
| GET | `/.well-known/oauth-authorization-server` | No | OAuth server metadata |
| POST | `/register` | No | Dynamic client registration |
| GET | `/authorize` | No | Auto-grant auth code (no user prompt) |
| POST | `/token` | No | Exchange code → `WRAPPER_AUTH_TOKEN` |

**Auth:** Bearer token on POST `/` and DELETE `/`. Returns `401` with `WWW-Authenticate` header pointing to OAuth discovery, so Claude.ai can auto-obtain the token via OAuth flow without any user prompt.

**HEAD handling:** Hono 4.x routes HEAD to GET automatically. Intercepted via `app.use('/')` middleware before the GET route.

---

## OAuth Flow (Claude.ai connector registration)

Claude.ai requires OAuth discovery to authenticate. Our implementation auto-grants without user interaction (single-tenant internal tool):

1. Claude POSTs to `/` → `401` with `WWW-Authenticate: Bearer resource_metadata=...`
2. Claude discovers `/.well-known/oauth-protected-resource` → `/.well-known/oauth-authorization-server`
3. Claude POSTs to `/register` → gets `client_id: "claude"`
4. Claude GETs `/authorize?redirect_uri=...&state=...` → auto-redirects with `code=mcp-auth-code`
5. Claude POSTs to `/token` with the code → gets `WRAPPER_AUTH_TOKEN` as `access_token`
6. Claude uses `Authorization: Bearer <WRAPPER_AUTH_TOKEN>` on all subsequent requests

---

## Session Management

- New `POST /` without `Mcp-Session-Id`: spawn new child, assign new session ID
- Existing `Mcp-Session-Id`: route to that child process
- Idle timeout: 10 min → terminate session
- Child crash: session terminates; client re-connects with a fresh `initialize` (no restart logic)
- `MAX_SESSIONS` env (default: `10`) caps concurrent sessions; oldest evicted on overflow

---

## Child Process Spawn

```
npx --yes @sentry/mcp-server@latest \
  --access-token=<SENTRY_ACCESS_TOKEN> \
  --host=<SENTRY_HOST> \
  --disable-skills=<MCP_DISABLE_SKILLS>
```

Uses `WebStandardStreamableHTTPServerTransport` (Hono-native, Web Standard APIs) and `StdioClientTransport` from `@modelcontextprotocol/sdk`. Stderr is piped and logged per session.

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `SENTRY_HOST` | ✅ | — | Hostname only, no `https://` (e.g. `sentry.diricare.com`) |
| `SENTRY_ACCESS_TOKEN` | ✅ | — | Sentry user auth token |
| `WRAPPER_AUTH_TOKEN` | ✅ | — | Bearer token protecting this wrapper |
| `PORT` | ❌ | `3000` | HTTP port |
| `MCP_DISABLE_SKILLS` | ❌ | `seer` | Pass-through to sentry-mcp; always `seer` for self-hosted |
| `MAX_SESSIONS` | ❌ | `10` | Max concurrent sessions |

---

## Known Limitations

- Seer (Sentry AI) disabled — not available on self-hosted Sentry; always set `MCP_DISABLE_SKILLS=seer`
- AI-powered `search_events` / `search_issues` require `OPENAI_API_KEY` in the child process — omit for now
- stdio transport on `@sentry/mcp-server` is marked "work in progress" by Sentry team
- OAuth auto-grants without user confirmation — anyone who reaches the URL gets a token; rely on network-level access control (Traefik, firewall)

---

## Deployment

- Docker base: `node:22-alpine` (native ARM64, no cross-compilation)
- Traefik handles TLS termination and routing via Docker labels in `docker-compose.yml`
- `@sentry/mcp-server` is pre-cached in the Docker image (`npm install --no-save`) so `npx` works offline at runtime
- Register at: claude.ai → Settings → Connectors → Add Custom Connector → `https://sentry-mcp.internals.diricare.com`
