import { Hono } from 'hono'
import { bearerAuth } from './auth.js'
import type { SessionManager } from '../mcp/session.js'
import type { Config } from '../config/env.js'

function baseUrl(c: { req: { header: (h: string) => string | undefined } }): string {
  const host = c.req.header('host') ?? 'localhost'
  const proto = c.req.header('x-forwarded-proto') ?? 'https'
  return `${proto}://${host}`
}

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

  // ── OAuth discovery (required by Claude.ai connector registration) ──────────
  // Claude.ai sees 401 → reads WWW-Authenticate → discovers these endpoints →
  // gets a token → uses it as Bearer on all subsequent requests.

  app.get('/.well-known/oauth-protected-resource', (c) => {
    const base = baseUrl(c)
    return c.json({
      resource: base,
      authorization_servers: [base],
      bearer_methods_supported: ['header'],
    })
  })

  app.get('/.well-known/oauth-authorization-server', (c) => {
    const base = baseUrl(c)
    return c.json({
      issuer: base,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      registration_endpoint: `${base}/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    })
  })

  // Dynamic client registration — accept any client, return fixed client_id
  app.post('/register', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { redirect_uris?: string[] }
    return c.json(
      {
        client_id: 'claude',
        client_id_issued_at: Math.floor(Date.now() / 1000),
        redirect_uris: body.redirect_uris ?? [],
        grant_types: ['authorization_code'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      201,
    )
  })

  // Authorization endpoint — auto-grants without user interaction.
  // Safe for a single-tenant internal tool with a shared bearer token.
  app.get('/authorize', (c) => {
    const redirectUri = c.req.query('redirect_uri')
    const state = c.req.query('state')
    if (!redirectUri) return c.text('redirect_uri is required', 400)
    const dest = new URL(redirectUri)
    dest.searchParams.set('code', 'mcp-auth-code')
    if (state) dest.searchParams.set('state', state)
    return c.redirect(dest.toString(), 302)
  })

  // Token endpoint — exchange the auth code for the WRAPPER_AUTH_TOKEN
  app.post('/token', (c) => {
    return c.json({
      access_token: config.WRAPPER_AUTH_TOKEN,
      token_type: 'Bearer',
      expires_in: 31536000, // 1 year
    })
  })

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
