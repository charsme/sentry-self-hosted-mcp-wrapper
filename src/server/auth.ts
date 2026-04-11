import type { MiddlewareHandler } from 'hono'

export function bearerAuth(token: string): MiddlewareHandler {
  return async (c, next) => {
    const authHeader = c.req.header('Authorization')
    if (!authHeader) {
      const host = c.req.header('host') ?? 'localhost'
      const proto = c.req.header('x-forwarded-proto') ?? 'https'
      c.header(
        'WWW-Authenticate',
        `Bearer resource_metadata="${proto}://${host}/.well-known/oauth-protected-resource"`,
      )
      return c.text('Unauthorized', 401)
    }
    if (authHeader !== `Bearer ${token}`) {
      return c.text('Forbidden', 403)
    }
    await next()
  }
}
