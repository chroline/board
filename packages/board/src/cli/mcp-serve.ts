// `board mcp`: the board as an MCP server, on stdio or on 127.0.0.1. Loaded only when it runs.
import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { boardServer, createBoardMcp } from '../mcp/index.ts'
import { stopped } from './inspect.ts'
import type { CommandContext } from './main.ts'

const DEFAULT_PORT = 4101

/** One secret for every claim this process takes, so a later call can settle it. */
const claimToken = process.env.BOARD_MCP_CLAIM_SECRET || randomToken()

/** Serves the board this command is pointed at. `--http` needs a bearer token, checked before this runs. */
export async function serveMcp({ flags, out, portFlag, client }: CommandContext): Promise<number> {
  const board = client()
  if (!flags.http) {
    // stdout is the protocol. A missing board fails before any of it is written.
    await board.me()
    console.error('mcp on stdio')
    const handle = serveStdio(() => boardServer({ board, claimToken }))
    await stdinClosed()
    await handle.close()
    return 0
  }
  const token = flags.token ?? process.env.BOARD_MCP_TOKEN
  if (!token) throw new Error('mcp --http needs a bearer token')
  const port = portFlag() ?? DEFAULT_PORT
  await board.me()
  const mcp = createBoardMcp({ board, claimToken })
  return listen(mcp, token, port, out)
}

function randomToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Buffer.from(bytes).toString('base64url')
}

/** Until the client closes stdin, or the process is stopped. stdout stays the protocol. */
function stdinClosed(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      process.off('SIGINT', done)
      process.off('SIGTERM', done)
      process.stdin.off('end', done)
      resolve()
    }
    process.once('SIGINT', done)
    process.once('SIGTERM', done)
    process.stdin.once('end', done)
  })
}

function listen(mcp: ReturnType<typeof createBoardMcp>, token: string, port: number, out: (text: string) => void): Promise<number> {
  const nodeHandler = toNodeHandler(mcp)
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end('{"ok":true}')
      return
    }
    if (!bearer(req.headers.authorization, token)) {
      res.writeHead(401, { 'www-authenticate': 'Bearer', 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end('{"error":"unauthorized"}')
      return
    }
    req.url = `/mcp${url.search}`
    void nodeHandler(req, res)
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      out(`mcp at http://127.0.0.1:${port}/mcp  (Ctrl-C to stop)`)
      out('clients send Authorization: Bearer <token>')
      void stopped().finally(async () => {
        await mcp.close()
        server.close()
        resolve(0)
      })
    })
  })
}

function bearer(header: string | undefined, token: string): boolean {
  if (!header?.startsWith('Bearer ')) return false
  const given = Buffer.from(header.slice('Bearer '.length).trim())
  const want = Buffer.from(token)
  if (given.length !== want.length) return false
  return timingSafeEqual(given, want)
}
