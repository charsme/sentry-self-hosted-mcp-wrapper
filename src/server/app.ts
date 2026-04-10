import { Hono } from 'hono'
import { bearerAuth } from './auth.js'
import type { SessionManager } from '../mcp/session.js'
import type { Config } from '../config/env.js'

export function createApp(sessionManager: SessionManager, config: Config): Hono {
  const app = new Hono()
  const auth = bearerAuth(config.WRAPPER_AUTH_TOKEN)

  // HEAD must be intercepted before GET — Hono falls HEAD through to GET automatically
  app.use('/', async (c, next) => {
    if (c.req.method === 'HEAD') {
      c.header('MCP-Protocol-Version', '2025-06-18')
      return c.body(null, 200)
    }
    return next()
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
