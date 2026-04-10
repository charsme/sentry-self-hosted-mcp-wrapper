import { describe, it, expect, vi } from 'vitest'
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
