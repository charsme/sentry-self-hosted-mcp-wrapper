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
