# MCP Wrapper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Hono HTTP server that bridges Claude.ai (MCP Streamable HTTP) to `@sentry/mcp-server` (MCP stdio child process) via transparent raw-transport message forwarding.

**Architecture:** Each MCP session gets its own `WebStandardStreamableHTTPServerTransport` + `StdioClientTransport` pair. The two transports are wired together at the `onmessage`/`send()` level — no `McpClient` or `McpServer` in the middle. On child crash, the session is terminated and Claude re-initialises.

**Tech Stack:** Node.js 22, TypeScript (strict, NodeNext modules), Hono 4, `@modelcontextprotocol/sdk` 1.29, Zod 4, Vitest 4, `@hono/node-server` 1.

---

## File Map

| File | Responsibility |
|------|---------------|
| `src/config/env.ts` | Zod schema + `parseConfig()` — no side-effects at import |
| `src/server/auth.ts` | `bearerAuth(token)` Hono middleware |
| `src/server/app.ts` | `createApp(sessionManager, config)` — all routes wired |
| `src/mcp/bridge.ts` | `wire(httpT, stdioT, onTerminate)` — bidirectional message forwarding |
| `src/mcp/session.ts` | `SessionManager` class — create / route / terminate sessions |
| `src/index.ts` | Boot: parse config → create session manager → create app → serve |
| `tests/config/env.test.ts` | Unit tests for `envSchema` |
| `tests/server/auth.test.ts` | Unit tests for `bearerAuth` |
| `tests/server/app.test.ts` | Unit tests for all HTTP routes |
| `Dockerfile` | Multi-stage ARM64 build, pre-caches `@sentry/mcp-server` |
| `docker-compose.yml` | Local dev compose |
| `.env.example` | Template for required env vars |
| `README.md` | How it works, deploy on EC2, register on claude.ai |

---

## Task 1: Project Scaffold

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `src/` directory structure (empty placeholder files)

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "sentry-self-hosted-mcp-wrapper",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "build": "tsc",
    "start": "node dist/index.js",
    "test": "vitest run"
  },
  "dependencies": {
    "@hono/node-server": "^1.19.13",
    "@modelcontextprotocol/sdk": "^1.29.0",
    "hono": "^4.12.12",
    "zod": "^3.24.2"
  },
  "devDependencies": {
    "@types/node": "^22.15.3",
    "tsx": "^4.21.0",
    "typescript": "^5.8.3",
    "vitest": "^2.2.5"
  }
}
```

- [ ] **Step 2: Create `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "skipLibCheck": true
  },
  "include": ["src"],
  "exclude": ["node_modules", "dist"]
}
```

- [ ] **Step 3: Create `vitest.config.ts`**

```typescript
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
  },
})
```

- [ ] **Step 4: Create directory structure**

```bash
mkdir -p src/config src/server src/mcp tests/config tests/server tests/mcp
```

- [ ] **Step 5: Install dependencies**

```bash
npm install
```

Expected: `node_modules/` created, no errors.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.json vitest.config.ts
git commit -m "scaffold: project setup with TypeScript, Hono, MCP SDK, Vitest"
```

---

## Task 2: Config Module

**Files:**
- Create: `src/config/env.ts`
- Create: `tests/config/env.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `tests/config/env.test.ts`:

```typescript
import { describe, it, expect } from 'vitest'
import { envSchema } from '../../src/config/env.js'

describe('envSchema', () => {
  it('parses a complete valid environment with defaults', () => {
    const result = envSchema.safeParse({
      SENTRY_HOST: 'sentry.example.com',
      SENTRY_ACCESS_TOKEN: 'sntryu_abc123',
      WRAPPER_AUTH_TOKEN: 'super-secret',
    })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.PORT).toBe(3000)
      expect(result.data.MCP_DISABLE_SKILLS).toBe('seer')
      expect(result.data.MAX_SESSIONS).toBe(10)
    }
  })

  it('coerces PORT string to number', () => {
    const result = envSchema.safeParse({
      SENTRY_HOST: 'sentry.example.com',
      SENTRY_ACCESS_TOKEN: 'token',
      WRAPPER_AUTH_TOKEN: 'secret',
      PORT: '8080',
    })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.PORT).toBe(8080)
  })

  it('fails when SENTRY_HOST is missing', () => {
    const result = envSchema.safeParse({
      SENTRY_ACCESS_TOKEN: 'token',
      WRAPPER_AUTH_TOKEN: 'secret',
    })
    expect(result.success).toBe(false)
  })

  it('fails when SENTRY_ACCESS_TOKEN is missing', () => {
    const result = envSchema.safeParse({
      SENTRY_HOST: 'sentry.example.com',
      WRAPPER_AUTH_TOKEN: 'secret',
    })
    expect(result.success).toBe(false)
  })

  it('fails when WRAPPER_AUTH_TOKEN is missing', () => {
    const result = envSchema.safeParse({
      SENTRY_HOST: 'sentry.example.com',
      SENTRY_ACCESS_TOKEN: 'token',
    })
    expect(result.success).toBe(false)
  })

  it('fails when SENTRY_HOST is empty string', () => {
    const result = envSchema.safeParse({
      SENTRY_HOST: '',
      SENTRY_ACCESS_TOKEN: 'token',
      WRAPPER_AUTH_TOKEN: 'secret',
    })
    expect(result.success).toBe(false)
  })
})
```

- [ ] **Step 2: Run tests — expect FAIL**

```bash
npm test -- tests/config/env.test.ts
```

Expected: `Cannot find module '../../src/config/env.js'`

- [ ] **Step 3: Implement `src/config/env.ts`**

```typescript
import { z } from 'zod'

export const envSchema = z.object({
  SENTRY_HOST: z.string().min(1),
  SENTRY_ACCESS_TOKEN: z.string().min(1),
  WRAPPER_AUTH_TOKEN: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3000),
  MCP_DISABLE_SKILLS: z.string().default('seer'),
  MAX_SESSIONS: z.coerce.number().int().positive().default(10),
})

export type Config = z.infer<typeof envSchema>

export function parseConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(env)
  if (!result.success) {
    const fields = result.error.issues.map((i) => i.path.join('.')).join(', ')
    console.error(`[config] Missing or invalid environment variables: ${fields}`)
    process.exit(1)
  }
  return result.data
}
```

- [ ] **Step 4: Run tests — expect PASS**

```bash
npm test -- tests/config/env.test.ts
```

Expected: `6 tests passed`

- [ ] **Step 5: Commit**

```bash
git add src/config/env.ts tests/config/env.test.ts
git commit -m "feat: config module with Zod schema and parseConfig"
```

---

## Task 3: Auth Middleware

**Files:**
- Create: `src/server/auth.ts`
- Create: `tests/server/auth.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `tests/server/auth.test.ts`:

```typescript
import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { bearerAuth } from '../../src/server/auth.js'

function makeApp(token: string) {
  const app = new Hono()
  app.get('/protected', bearerAuth(token), (c) => c.text('ok'))
  return app
}

describe('bearerAuth', () => {
  const app = makeApp('my-secret-token')

  it('returns 401 when Authorization header is absent', async () => {
    const res = await app.request('/protected')
    expect(res.status).toBe(401)
  })

  it('returns 403 when token does not match', async () => {
    const res = await app.request('/protected', {
      headers: { Authorization: 'Bearer wrong-token' },
    })
    expect(res.status).toBe(403)
  })

  it('returns 403 when scheme is not Bearer', async () => {
    const res = await app.request('/protected', {
      headers: { Authorization: 'Basic my-secret-token' },
    })
    expect(res.status).toBe(403)
  })

  it('passes through when token is correct', async () => {
    const res = await app.request('/protected', {
      headers: { Authorization: 'Bearer my-secret-token' },
    })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('ok')
  })
})
```

- [ ] **Step 2: Run tests — expect FAIL**

```bash
npm test -- tests/server/auth.test.ts
```

Expected: `Cannot find module '../../src/server/auth.js'`

- [ ] **Step 3: Implement `src/server/auth.ts`**

```typescript
import type { MiddlewareHandler } from 'hono'

export function bearerAuth(token: string): MiddlewareHandler {
  return async (c, next) => {
    const authHeader = c.req.header('Authorization')
    if (!authHeader) {
      return c.text('Unauthorized', 401)
    }
    if (authHeader !== `Bearer ${token}`) {
      return c.text('Forbidden', 403)
    }
    await next()
  }
}
```

- [ ] **Step 4: Run tests — expect PASS**

```bash
npm test -- tests/server/auth.test.ts
```

Expected: `4 tests passed`

- [ ] **Step 5: Commit**

```bash
git add src/server/auth.ts tests/server/auth.test.ts
git commit -m "feat: bearerAuth middleware"
```

---

## Task 4: Hono App (all routes)

**Files:**
- Create: `src/server/app.ts`
- Create: `tests/server/app.test.ts`

The app factory accepts a `SessionManager` and `Config`. This allows tests to inject a mock session manager.

- [ ] **Step 1: Write the failing tests**

Create `tests/server/app.test.ts`:

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createApp } from '../../src/server/app.js'
import type { SessionManager } from '../../src/mcp/session.js'
import type { Config } from '../../src/config/env.js'

const mockConfig: Config = {
  SENTRY_HOST: 'sentry.example.com',
  SENTRY_ACCESS_TOKEN: 'token',
  WRAPPER_AUTH_TOKEN: 'test-token',
  PORT: 3000,
  MCP_DISABLE_SKILLS: 'seer',
  MAX_SESSIONS: 10,
}

function makeMockSessionManager() {
  return {
    handleRequest: vi.fn().mockResolvedValue(new Response('mcp-ok', { status: 200 })),
    terminateSession: vi.fn().mockResolvedValue(new Response(null, { status: 204 })),
  } as unknown as SessionManager
}

describe('HEAD /', () => {
  it('returns 200 with MCP-Protocol-Version: 2025-06-18', async () => {
    const app = createApp(makeMockSessionManager(), mockConfig)
    const res = await app.request('/', { method: 'HEAD' })
    expect(res.status).toBe(200)
    expect(res.headers.get('MCP-Protocol-Version')).toBe('2025-06-18')
  })
})

describe('GET /', () => {
  it('returns 405 with Allow: POST header', async () => {
    const app = createApp(makeMockSessionManager(), mockConfig)
    const res = await app.request('/', { method: 'GET' })
    expect(res.status).toBe(405)
    expect(res.headers.get('Allow')).toBe('POST')
  })
})

describe('GET /health', () => {
  it('returns 200 with { status: "ok" }', async () => {
    const app = createApp(makeMockSessionManager(), mockConfig)
    const res = await app.request('/health')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
  })
})

describe('POST / auth', () => {
  it('returns 401 when Authorization header is absent', async () => {
    const app = createApp(makeMockSessionManager(), mockConfig)
    const res = await app.request('/', { method: 'POST' })
    expect(res.status).toBe(401)
  })

  it('returns 403 when token is wrong', async () => {
    const app = createApp(makeMockSessionManager(), mockConfig)
    const res = await app.request('/', {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong' },
    })
    expect(res.status).toBe(403)
  })

  it('delegates to sessionManager.handleRequest when auth is correct', async () => {
    const mgr = makeMockSessionManager()
    const app = createApp(mgr, mockConfig)
    await app.request('/', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'initialize', id: 1, params: {} }),
    })
    expect(mgr.handleRequest).toHaveBeenCalledOnce()
  })
})

describe('DELETE / auth', () => {
  it('returns 401 when Authorization header is absent', async () => {
    const app = createApp(makeMockSessionManager(), mockConfig)
    const res = await app.request('/', { method: 'DELETE' })
    expect(res.status).toBe(401)
  })

  it('returns 400 when Mcp-Session-Id header is absent', async () => {
    const app = createApp(makeMockSessionManager(), mockConfig)
    const res = await app.request('/', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer test-token' },
    })
    expect(res.status).toBe(400)
  })

  it('delegates to sessionManager.terminateSession when session ID provided', async () => {
    const mgr = makeMockSessionManager()
    const app = createApp(mgr, mockConfig)
    await app.request('/', {
      method: 'DELETE',
      headers: {
        Authorization: 'Bearer test-token',
        'mcp-session-id': 'test-session-123',
      },
    })
    expect(mgr.terminateSession).toHaveBeenCalledWith('test-session-123')
  })
})
```

- [ ] **Step 2: Run tests — expect FAIL**

```bash
npm test -- tests/server/app.test.ts
```

Expected: `Cannot find module '../../src/server/app.js'`

- [ ] **Step 3: Implement `src/server/app.ts`**

```typescript
import { Hono } from 'hono'
import { bearerAuth } from './auth.js'
import type { SessionManager } from '../mcp/session.js'
import type { Config } from '../config/env.js'

export function createApp(sessionManager: SessionManager, config: Config): Hono {
  const app = new Hono()
  const auth = bearerAuth(config.WRAPPER_AUTH_TOKEN)

  app.head('/', (c) => {
    c.header('MCP-Protocol-Version', '2025-06-18')
    return c.body(null, 200)
  })

  app.get('/', (c) => {
    c.header('Allow', 'POST')
    return c.body(null, 405)
  })

  app.get('/health', (c) => c.json({ status: 'ok' }))

  app.post('/', auth, async (c) => {
    return sessionManager.handleRequest(c.req.raw)
  })

  app.delete('/', auth, async (c) => {
    const sessionId = c.req.header('mcp-session-id')
    if (!sessionId) return c.text('Mcp-Session-Id header required', 400)
    return sessionManager.terminateSession(sessionId)
  })

  return app
}
```

Note: `app.ts` imports from `../mcp/session.js` — that file doesn't exist yet. TypeScript will compile fine as long as it's only imported as a type (`import type`). The tests mock the session manager so there's no runtime dependency.

- [ ] **Step 4: Run tests — expect PASS**

```bash
npm test -- tests/server/app.test.ts
```

Expected: `10 tests passed`

- [ ] **Step 5: Commit**

```bash
git add src/server/app.ts tests/server/app.test.ts
git commit -m "feat: Hono app with all MCP routes and auth middleware"
```

---

## Task 5: Bridge Module

**Files:**
- Create: `src/mcp/bridge.ts`

No unit tests — `wire()` delegates to real SDK transport callbacks, which are tested via the end-to-end smoke test in Task 8.

- [ ] **Step 1: Implement `src/mcp/bridge.ts`**

```typescript
import type { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import type { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

/**
 * Wires httpTransport ↔ stdioTransport together at the Transport interface level.
 * Messages received on either side are forwarded to the other.
 * When either transport closes, onTerminate() is called.
 */
export function wire(
  httpTransport: WebStandardStreamableHTTPServerTransport,
  stdioTransport: StdioClientTransport,
  onTerminate: () => void,
): void {
  httpTransport.onmessage = (msg) => {
    stdioTransport.send(msg).catch((err: unknown) => {
      console.error('[bridge] http→stdio send error:', err)
    })
  }

  stdioTransport.onmessage = (msg) => {
    httpTransport.send(msg).catch((err: unknown) => {
      console.error('[bridge] stdio→http send error:', err)
    })
  }

  stdioTransport.onerror = (err) => {
    console.error('[bridge] stdio transport error:', err)
  }

  stdioTransport.onclose = () => {
    onTerminate()
  }

  httpTransport.onclose = () => {
    onTerminate()
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add src/mcp/bridge.ts
git commit -m "feat: bridge wire() function for bidirectional transport forwarding"
```

---

## Task 6: Session Manager

**Files:**
- Create: `src/mcp/session.ts`

No unit tests — session manager spawns real child processes. Verified in Task 8 (end-to-end).

- [ ] **Step 1: Implement `src/mcp/session.ts`**

```typescript
import { randomUUID } from 'node:crypto'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { wire } from './bridge.js'
import type { Config } from '../config/env.js'

const IDLE_TIMEOUT_MS = 10 * 60 * 1000 // 10 minutes

interface Session {
  id: string
  httpTransport: WebStandardStreamableHTTPServerTransport
  stdioTransport: StdioClientTransport
  status: 'active' | 'terminated'
  idleTimer: ReturnType<typeof setTimeout>
  createdAt: Date
}

export class SessionManager {
  private readonly sessions = new Map<string, Session>()

  constructor(private readonly config: Config) {}

  async handleRequest(req: Request): Promise<Response> {
    const sessionId = req.headers.get('mcp-session-id')
    if (sessionId) {
      return this.routeToExisting(sessionId, req)
    }
    return this.createSession(req)
  }

  async terminateSession(sessionId: string): Promise<Response> {
    const session = this.sessions.get(sessionId)
    if (!session) return new Response('Session not found', { status: 404 })
    this.terminate(session, 'client DELETE')
    return new Response(null, { status: 204 })
  }

  private async routeToExisting(sessionId: string, req: Request): Promise<Response> {
    const session = this.sessions.get(sessionId)
    if (!session) return new Response('Session not found', { status: 404 })
    if (session.status === 'terminated') return new Response('Session terminated', { status: 503 })
    this.resetIdleTimer(session)
    return session.httpTransport.handleRequest(req)
  }

  private async createSession(req: Request): Promise<Response> {
    if (this.sessions.size >= this.config.MAX_SESSIONS) {
      this.evictOldest()
    }

    const sessionId = randomUUID()

    const stdioTransport = new StdioClientTransport({
      command: 'npx',
      args: [
        '--yes',
        '@sentry/mcp-server@latest',
        `--access-token=${this.config.SENTRY_ACCESS_TOKEN}`,
        `--host=${this.config.SENTRY_HOST}`,
        `--disable-skills=${this.config.MCP_DISABLE_SKILLS}`,
      ],
      stderr: 'pipe',
      env: process.env as Record<string, string>,
    })

    const httpTransport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => sessionId,
      onsessioninitialized: (id) => {
        console.log(`[session:${id}] initialized`)
      },
      onsessionclosed: (id) => {
        const s = this.sessions.get(id)
        if (s) this.terminate(s, 'client DELETE')
      },
    })

    const session: Session = {
      id: sessionId,
      httpTransport,
      stdioTransport,
      status: 'active',
      idleTimer: this.createIdleTimer(sessionId),
      createdAt: new Date(),
    }

    wire(httpTransport, stdioTransport, () => this.terminate(session, 'transport closed'))

    stdioTransport.stderr?.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        console.error(`[session:${sessionId}] ${line}`)
      }
    })

    this.sessions.set(sessionId, session)

    try {
      await stdioTransport.start()
      await httpTransport.start()
    } catch (err) {
      this.terminate(session, `startup error: ${String(err)}`)
      return new Response('Failed to start MCP session', { status: 503 })
    }

    console.log(`[session:${sessionId}] created (active: ${this.sessions.size})`)
    return httpTransport.handleRequest(req)
  }

  private terminate(session: Session, reason: string): void {
    if (session.status === 'terminated') return // idempotent
    session.status = 'terminated'
    clearTimeout(session.idleTimer)
    session.httpTransport.close().catch(() => {})
    session.stdioTransport.close().catch(() => {})
    this.sessions.delete(session.id)
    console.log(`[session:${session.id}] terminated: ${reason}`)
  }

  private resetIdleTimer(session: Session): void {
    clearTimeout(session.idleTimer)
    session.idleTimer = this.createIdleTimer(session.id)
  }

  private createIdleTimer(sessionId: string): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      const session = this.sessions.get(sessionId)
      if (session) this.terminate(session, 'idle timeout')
    }, IDLE_TIMEOUT_MS)
  }

  private evictOldest(): void {
    const entry = this.sessions.entries().next().value as [string, Session] | undefined
    if (entry) {
      const [, oldest] = entry
      this.terminate(oldest, 'max sessions eviction')
    }
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add src/mcp/session.ts
git commit -m "feat: SessionManager with create/route/terminate lifecycle"
```

---

## Task 7: Entrypoint + Build Verification

**Files:**
- Create: `src/index.ts`

- [ ] **Step 1: Implement `src/index.ts`**

```typescript
import { serve } from '@hono/node-server'
import { parseConfig } from './config/env.js'
import { SessionManager } from './mcp/session.js'
import { createApp } from './server/app.js'

const config = parseConfig()
const sessionManager = new SessionManager(config)
const app = createApp(sessionManager, config)

serve(
  { fetch: app.fetch, port: config.PORT },
  (info) => {
    console.log(`MCP wrapper listening on port ${info.port}`)
  },
)
```

- [ ] **Step 2: Run full test suite**

```bash
npm test
```

Expected: all tests pass (config + auth + app suites).

- [ ] **Step 3: Build TypeScript**

```bash
npm run build
```

Expected: `dist/` created with no errors.

- [ ] **Step 4: Commit**

```bash
git add src/index.ts dist/
git commit -m "feat: entrypoint — wire config, session manager, and Hono app"
```

Note: if you want to gitignore dist/, add `dist/` to `.gitignore` and commit that instead. The built output is not required in the repo since Docker rebuilds it.

---

## Task 8: End-to-End Smoke Test

No new files. Verifies the running service responds correctly before adding Docker/docs.

- [ ] **Step 1: Create `.env` from example values**

```bash
cat > .env << 'EOF'
SENTRY_HOST=sentry.diricare.com
SENTRY_ACCESS_TOKEN=<your-real-token>
WRAPPER_AUTH_TOKEN=test-bearer-secret
PORT=3000
MCP_DISABLE_SKILLS=seer
MAX_SESSIONS=10
EOF
```

- [ ] **Step 2: Start the server**

```bash
source .env && \
  SENTRY_HOST=$SENTRY_HOST \
  SENTRY_ACCESS_TOKEN=$SENTRY_ACCESS_TOKEN \
  WRAPPER_AUTH_TOKEN=$WRAPPER_AUTH_TOKEN \
  npm run dev
```

Expected: `MCP wrapper listening on port 3000`

- [ ] **Step 3: Verify HEAD /**

```bash
curl -si -X HEAD http://localhost:3000/
```

Expected:
```
HTTP/1.1 200 OK
MCP-Protocol-Version: 2025-06-18
```

- [ ] **Step 4: Verify GET / returns 405**

```bash
curl -si http://localhost:3000/
```

Expected:
```
HTTP/1.1 405 Method Not Allowed
Allow: POST
```

- [ ] **Step 5: Verify GET /health**

```bash
curl -s http://localhost:3000/health
```

Expected: `{"status":"ok"}`

- [ ] **Step 6: Verify auth on POST /**

```bash
# No auth header → 401
curl -si -X POST http://localhost:3000/

# Wrong token → 403
curl -si -X POST http://localhost:3000/ -H "Authorization: Bearer wrong"
```

- [ ] **Step 7: Send MCP initialize request**

```bash
curl -si -X POST http://localhost:3000/ \
  -H "Authorization: Bearer test-bearer-secret" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"initialize","id":1,"params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}'
```

Expected: HTTP 200 with `Mcp-Session-Id` response header and a JSON-RPC result body containing `protocolVersion` and the sentry-mcp server info.

---

## Task 9: Dockerfile + docker-compose.yml

**Files:**
- Create: `Dockerfile`
- Create: `docker-compose.yml`
- Create: `.gitignore`

- [ ] **Step 1: Create `.gitignore`**

```
node_modules/
dist/
.env
```

- [ ] **Step 2: Create `Dockerfile`**

```dockerfile
# Build stage
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

# Production stage
FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
# Pre-cache @sentry/mcp-server so npx uses it at runtime without network access
RUN npm install --no-save @sentry/mcp-server@latest
COPY --from=builder /app/dist ./dist
EXPOSE 3000
ENV NODE_ENV=production
CMD ["node", "dist/index.js"]
```

- [ ] **Step 3: Create `docker-compose.yml`**

```yaml
services:
  mcp-wrapper:
    build: .
    ports:
      - "${PORT:-3000}:3000"
    env_file: .env
    restart: unless-stopped
```

- [ ] **Step 4: Verify Docker build**

```bash
docker compose build
```

Expected: build completes with no errors, final image is `node:22-alpine`-based.

- [ ] **Step 5: Verify Docker run**

```bash
docker compose up
```

Expected: `MCP wrapper listening on port 3000`, then repeat the HEAD / curl from Task 8 Step 3 to confirm the container responds.

```bash
curl -si -X HEAD http://localhost:3000/
```

Expected: `MCP-Protocol-Version: 2025-06-18`

- [ ] **Step 6: Commit**

```bash
git add Dockerfile docker-compose.yml .gitignore
git commit -m "feat: Dockerfile (multi-stage ARM64) and docker-compose"
```

---

## Task 10: `.env.example` + `README.md`

**Files:**
- Create: `.env.example`
- Create: `README.md`

- [ ] **Step 1: Create `.env.example`**

```bash
cat > .env.example << 'EOF'
# Hostname of your self-hosted Sentry instance — no https://
SENTRY_HOST=sentry.example.com

# User auth token from Sentry: Settings → Auth Tokens → Create New Token
SENTRY_ACCESS_TOKEN=sntryu_your_token_here

# Secret bearer token Claude will send to authenticate to this wrapper
WRAPPER_AUTH_TOKEN=your_secret_bearer_token_here

# HTTP port this wrapper listens on (default: 3000)
PORT=3000

# Sentry skills to disable (seer = Sentry AI, not available on self-hosted)
MCP_DISABLE_SKILLS=seer

# Maximum concurrent MCP sessions (each session spawns one sentry-mcp process)
MAX_SESSIONS=10
EOF
```

- [ ] **Step 2: Create `README.md`**

```markdown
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
Messages are forwarded transparently — all Sentry tools work without any
hardcoding in this wrapper.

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

## Deploy on EC2 (ARM64/Graviton)

1. SSH into your EC2 instance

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

4. Build and start with Docker Compose:
   ```bash
   docker compose up -d --build
   ```

5. Configure Nginx to proxy the public HTTPS endpoint to `localhost:3000`.
   Ensure the public URL is reachable from [Anthropic's IP ranges](https://docs.anthropic.com/ip-addresses).

## Register on claude.ai

1. Go to **claude.ai → Settings → Connectors → Add Custom Connector**
2. Enter a name (e.g. `Sentry Diricare`) and your public HTTPS URL
3. Claude calls `HEAD /` to validate — the wrapper returns `MCP-Protocol-Version: 2025-06-18`
4. Once added on web, it syncs automatically to Claude Android

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `SENTRY_HOST` | ✅ | — | Hostname only, no `https://` |
| `SENTRY_ACCESS_TOKEN` | ✅ | — | Sentry user auth token |
| `WRAPPER_AUTH_TOKEN` | ✅ | — | Bearer token protecting this wrapper |
| `PORT` | ❌ | `3000` | HTTP listen port |
| `MCP_DISABLE_SKILLS` | ❌ | `seer` | Skills to disable in sentry-mcp |
| `MAX_SESSIONS` | ❌ | `10` | Max concurrent Claude sessions |

## Notes

- Seer (Sentry AI) is disabled by default — not available on self-hosted Sentry
- Each session spawns a child process; `MAX_SESSIONS` caps memory/CPU usage
- On child crash the session terminates cleanly; Claude reconnects automatically
```

- [ ] **Step 3: Commit**

```bash
git add .env.example README.md
git commit -m "docs: add README, .env.example"
```

---

## Self-Review

**Spec coverage check:**

| Spec requirement | Covered by |
|---|---|
| HEAD / returns MCP-Protocol-Version | Task 4, app.ts |
| GET / returns 405 + Allow: POST | Task 4, app.ts |
| GET /health returns 200 ok | Task 4, app.ts |
| Bearer token auth on POST/DELETE | Task 3, auth.ts |
| Per-session child process | Task 6, session.ts `createSession` |
| StdioClientTransport spawn command | Task 6, session.ts |
| Bidirectional message forwarding | Task 5, bridge.ts |
| Mcp-Session-Id routing | Task 6, session.ts `routeToExisting` |
| Idle timeout (10 min) | Task 6, `createIdleTimer` |
| Child crash → terminate session | Task 5, `stdioTransport.onclose` |
| MAX_SESSIONS eviction | Task 6, `evictOldest` |
| terminate() idempotent | Task 6, guard at top of `terminate` |
| stderr piped + logged | Task 6, `stdioTransport.stderr?.on('data')` |
| Dockerfile multi-stage ARM64 | Task 9 |
| docker-compose.yml | Task 9 |
| .env.example | Task 10 |
| README.md | Task 10 |

All spec requirements covered. No placeholders. Type names are consistent across all tasks (`SessionManager`, `Config`, `Session`, `wire`).
