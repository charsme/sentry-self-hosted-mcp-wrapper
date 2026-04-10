import type { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import type { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

/**
 * Wires httpTransport ↔ stdioTransport together at the Transport interface level.
 * Messages received on either side are forwarded to the other.
 * When either transport closes, onTerminate() is called.
 */
export function wire(
  httpTransport: WebStandardStreamableHTTPServerTransport,
  stdioTransport: StdioClientTransport,
  onTerminate: () => void,
): void {
  httpTransport.onmessage = (msg) => {
    stdioTransport.send(msg).catch((err: unknown) => {
      console.error('[bridge] http→stdio send error:', err)
    })
  }

  stdioTransport.onmessage = (msg) => {
    httpTransport.send(msg).catch((err: unknown) => {
      console.error('[bridge] stdio→http send error:', err)
    })
  }

  stdioTransport.onerror = (err) => {
    console.error('[bridge] stdio transport error:', err)
  }

  stdioTransport.onclose = () => {
    onTerminate()
  }

  httpTransport.onclose = () => {
    onTerminate()
  }
}
