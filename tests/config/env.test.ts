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
