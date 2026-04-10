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
