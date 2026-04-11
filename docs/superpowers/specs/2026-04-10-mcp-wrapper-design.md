# Design: Sentry Self-Hosted MCP Wrapper

**Date:** 2026-04-10  
**Status:** Implemented — see amendment below for OAuth addition

---

## Overview

A standalone TypeScript service that bridges Claude.ai (MCP Streamable HTTP client) to `@sentry/mcp-server` (MCP stdio server), enabling a self-hosted Sentry instance to be used as a custom Claude connector — without modifying or forking the official sentry-mcp package.

---

## Architecture

```
Claude.ai / Claude Android
        │  Streamable HTTP (MCP)
        ▼
[ Hono HTTP Server ]
        │  raw JSONRPCMessage forwarding
        ▼
[ WebStandardStreamableHTTPServerTransport ]
        ↕  onmessage / send()
[ StdioClientTransport ]
        │  stdin/stdout
        ▼
[ npx @sentry/mcp-server@latest (child process) ]
        │  Sentry REST API
        ▼
[ sentry.diricare.com ]
```

**Bridge approach: raw transport wiring (Option A)**  
`WebStandardStreamableHTTPServerTransport` and `StdioClientTransport` are wired together directly at the `Transport` interface level — no `McpClient` or `McpServer` objects in the middle. All tools, resources, and prompts pass through transparently. New capabilities added to `@sentry/mcp-server` work automatically without any changes to this wrapper.

```typescript
httpTransport.onmessage = msg => stdioTransport.send(msg)
stdioTransport.onmessage = msg => httpTransport.send(msg)
```

---

## File Structure

```
src/
  config/
    env.ts           # Zod schema, env parsing, typed config export
  mcp/
    bridge.ts        # wire(): connects httpTransport ↔ stdioTransport
    session.ts       # Session type + SessionManager (create, route, terminate)
  server/
    app.ts           # Hono app: routes, auth middleware
    handlers.ts      # POST / handler — delegates to SessionManager
  index.ts           # Entrypoint: parse config, build app, start server
Dockerfile
docker-compose.yml
.env.example
README.md
```

---

## HTTP Layer

### Routes

| Method | Path | Auth | Behavior |
|--------|------|------|----------|
| HEAD | `/` | No | `200` + `MCP-Protocol-Version: 2025-06-18` header |
| GET | `/` | No | `405` + `Allow: POST` header |
| GET | `/health` | No | `200` `{ status: "ok" }` |
| POST | `/` | Yes | Route to session's `httpTransport.handleRequest(req.raw)` |
| DELETE | `/` | Yes | Terminate session by `Mcp-Session-Id` |

### Auth Middleware (POST + DELETE only)

- Expect `Authorization: Bearer <WRAPPER_AUTH_TOKEN>`
- `401` if header absent, `403` if token mismatch
- Plain string comparison — no crypto

### Why `WebStandardStreamableHTTPServerTransport`

Hono provides `c.req.raw` as a Web Standard `Request`. This transport variant accepts that directly and returns a standard `Response` — no conversion layer needed.

---

## Session Management

### Types

```typescript
type SessionStatus = 'active' | 'terminated'

interface Session {
  id: string
  httpTransport: WebStandardStreamableHTTPServerTransport
  stdioTransport: StdioClientTransport
  status: SessionStatus
  idleTimer: NodeJS.Timeout
  createdAt: Date
}
```

### SessionManager

Holds `sessions: Map<string, Session>`.

### Session Lifecycle

**Create** (POST `/` with no `Mcp-Session-Id`):
1. If `sessions.size >= MAX_SESSIONS`: terminate oldest session (insertion-order LRU)
2. `sessionId = crypto.randomUUID()`
3. Spawn `StdioClientTransport` with npx command
4. Create `WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: () => sessionId, onsessioninitialized, onsessionclosed })`
5. Call `wire(httpTransport, stdioTransport)` — sets up bidirectional message forwarding and error/close handlers
6. Start both transports
7. Register session in map
8. Call `httpTransport.handleRequest(req.raw)` and return the response

**Route** (POST `/` with `Mcp-Session-Id`):
1. Look up session → `404` if not found
2. If `status === 'terminated'` → `503`
3. Reset idle timer
4. Return `httpTransport.handleRequest(req.raw)`

**Terminate** (any of: child crash, idle timeout, DELETE `/`, MAX_SESSIONS eviction):
1. Guard: if `status === 'terminated'` already, return immediately (idempotent)
2. Set `status = 'terminated'`
3. `httpTransport.close()` + `stdioTransport.close()`
4. `clearTimeout(idleTimer)`
5. `sessions.delete(id)`
6. Log `[session:<id>] terminated: <reason>`

### Idle Timeout

10-minute `setTimeout` per session. Reset on every successfully routed request. On expiry, call terminate.

### Child Crash Handling (Option A — terminate session)

`stdioTransport.onclose` → terminate the session. In-flight HTTP requests see a closed SSE stream / dropped connection. Claude re-connects with a new `initialize` request, which creates a fresh session normally. No restart logic needed.

---

## Child Process Spawn

```
npx @sentry/mcp-server@latest \
  --access-token=<SENTRY_ACCESS_TOKEN> \
  --host=<SENTRY_HOST> \
  --disable-skills=<MCP_DISABLE_SKILLS>
```

`StdioClientTransport` options:
- `command: 'npx'`
- `args: ['@sentry/mcp-server@latest', '--access-token=...', '--host=...', '--disable-skills=...']`
- `stderr: 'pipe'` — pipe child stderr, forward each line to `console.error` tagged with session ID
- `env: process.env` — inherit full environment so `npx` can resolve its PATH

---

## Config

`src/config/env.ts` — parsed once at startup via Zod. Process exits with a clear error on missing required vars.

| Variable | Required | Default | Description |
|---|---|---|---|
| `SENTRY_HOST` | ✅ | — | Hostname only, no `https://` |
| `SENTRY_ACCESS_TOKEN` | ✅ | — | Sentry user auth token |
| `WRAPPER_AUTH_TOKEN` | ✅ | — | Bearer token for this wrapper |
| `PORT` | ❌ | `3000` | HTTP listen port |
| `MCP_DISABLE_SKILLS` | ❌ | `seer` | Pass-through to sentry-mcp |
| `MAX_SESSIONS` | ❌ | `10` | Max concurrent sessions |

---

## Error Handling & Logging

- Logger: `console.log` / `console.error` — no external dependency
- Log format: `[session:<id>] <message>` for session-scoped events, plain for global
- Child stderr: piped and forwarded line-by-line as `console.error` with session tag
- Transport errors: logged, session terminated
- Startup failure (bad env): `console.error` + `process.exit(1)`

---

## Deliverables

1. TypeScript source (`src/`)
2. `Dockerfile` — multi-stage, `node:22-alpine` final image, ARM64-compatible
3. `docker-compose.yml` — Traefik-integrated, `traefik-public` network, auto TLS via letsencrypt
4. `.env.example`
5. `README.md` — how it works, how to deploy on EC2, how to register on claude.ai

---

## Amendment: OAuth Discovery (2026-04-11)

**Problem discovered during deployment:** Claude.ai connector registration requires OAuth discovery. The original plain-bearer-token design caused this failure sequence:
- `POST /` → 401 (no auth)
- `GET /.well-known/oauth-protected-resource` → 404
- `GET /.well-known/oauth-authorization-server` → 404
- `POST /register` → 404
- Registration fails with 405 error in Claude.ai UI

**Solution added to `src/server/app.ts` and `src/server/auth.ts`:**

1. `401` responses now include `WWW-Authenticate: Bearer resource_metadata=<url>` header
2. `GET /.well-known/oauth-protected-resource` → OAuth resource metadata
3. `GET /.well-known/oauth-authorization-server` → OAuth server metadata (points to `/authorize`, `/token`, `/register`)
4. `POST /register` → dynamic client registration (returns fixed `client_id: "claude"`)
5. `GET /authorize` → auto-redirects with `code=mcp-auth-code` (no user prompt — single-tenant tool)
6. `POST /token` → returns `WRAPPER_AUTH_TOKEN` as `access_token`

**Result:** Claude.ai silently completes OAuth, obtains `WRAPPER_AUTH_TOKEN`, and uses it as Bearer on all MCP requests. Auth is enforced (401/403 for missing/wrong tokens). No user interaction needed during connector registration.
