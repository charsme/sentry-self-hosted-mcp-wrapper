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
