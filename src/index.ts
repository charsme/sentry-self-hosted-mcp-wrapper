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
