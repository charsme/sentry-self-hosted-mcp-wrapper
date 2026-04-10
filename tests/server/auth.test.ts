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
