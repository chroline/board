import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, describe, expect, it } from 'vitest'
import { http } from '../src/backend-http/index.ts'
import { createBoardMcp, type BoardMcp } from '../src/mcp/index.ts'
import { local } from '../src/cli/local.ts'
import { main } from '../src/cli/main.ts'
import { board as projectBoard, BOARD_URL, personToken, testBoard } from './harness.ts'

/** What `main` printed. */
async function capture(argv: string[]) {
  let stdout = ''
  let stderr = ''
  const { vi } = await import('vitest')
  const out = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => ((stdout += String(chunk)), true))
  const err = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => ((stderr += String(chunk)), true))
  try {
    return { code: await main(argv, { name: 'board', commands: local }), stdout, stderr }
  } finally {
    out.mockRestore()
    err.mockRestore()
  }
}

/** A handle on an in-process board, as ada. */
async function ada() {
  const served = testBoard()
  const team = projectBoard({
    backend: http(BOARD_URL, {
      fetch: async (input, init) => {
        const request = new Request(input, init)
        request.headers.set('authorization', `Bearer ${await personToken('u_ada')}`)
        return served.fetch(request)
      },
    }),
  }).as(null)
  return team
}

async function connect(board: Awaited<ReturnType<typeof ada>>) {
  const mcp = createBoardMcp({ board, claimToken: Buffer.from(new Uint8Array(32).fill(7)).toString('base64url') })
  const client = new Client({ name: 'mcp-test', version: '0' }, { versionNegotiation: { mode: 'auto' } })
  await client.connect(new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), { fetch: (url, init) => mcp.fetch(new Request(url, init)) }))
  return { mcp, client }
}

describe('the board as MCP', () => {
  const open: { mcp?: BoardMcp; client?: Client } = {}

  afterEach(async () => {
    await open.client?.close()
    await open.mcp?.close()
    open.client = undefined
    open.mcp = undefined
  })

  it('creates a task with a file attached, and the file is the one sent', async () => {
    const team = await ada()
    const connected = await connect(team)
    open.mcp = connected.mcp
    open.client = connected.client
    const listed = await connected.client.listTools()
    expect(listed.tools.map((tool) => tool.name)).toContain('tasks_create')

    const made = await connected.client.callTool({
      name: 'tasks_create',
      arguments: {
        channel: 'work',
        text: 'build it',
        labels: { step: 'fix' },
        attachments: [{ name: 'job.json', text: '{"build":"web"}' }],
      },
    })
    expect(made.isError).toBeFalsy()
    const created = made.structuredContent as { id: string; state: string; attachments: { id: string; name: string; size: number }[] }
    expect(created).toMatchObject({ state: 'ready', attachments: [{ name: 'job.json', size: 15 }] })

    const thread = await team.thread(created.id)
    expect(thread.message).toMatchObject({ text: 'build it', labels: { step: 'fix' }, task: { state: 'ready' } })
    expect(await (await team.download(thread.message.attachments[0]!.id)).text()).toBe('{"build":"web"}')

    const again = await connected.client.callTool({ name: 'read_attachment', arguments: { id: created.attachments[0]!.id } })
    expect(again.structuredContent).toEqual({ id: created.attachments[0]!.id, type: 'application/json', text: '{"build":"web"}' })

    // Unpadded base64url is the bytes, not a second encoding of the text.
    const binary = await connected.client.callTool({
      name: 'tasks_create',
      arguments: { channel: 'work', text: 'bytes', attachments: [{ name: 'note.bin', base64: Buffer.from('hi').toString('base64url'), type: 'application/octet-stream' }] },
    })
    const bin = binary.structuredContent as { id: string }
    expect(await (await team.download((await team.thread(bin.id)).message.attachments[0]!.id)).text()).toBe('hi')
  })

  it('refuses a file passed both ways, and creates no task', async () => {
    const team = await ada()
    const connected = await connect(team)
    open.mcp = connected.mcp
    open.client = connected.client
    const refused = await connected.client.callTool({
      name: 'tasks_create',
      arguments: { channel: 'work', text: 'nope', attachments: [{ name: 'job.json', text: '{}', base64: 'e30=' }] },
    })
    expect(refused.isError).toBe(true)
    expect(refused.content).toEqual([{ type: 'text', text: 'job.json: pass text or base64, not both' }])
    expect(await team.tasks.list({ channel: 'work' })).toMatchObject({ tasks: [] })
  })

  it('claims a task it created and completes it with the same secret', async () => {
    const team = await ada()
    const connected = await connect(team)
    open.mcp = connected.mcp
    open.client = connected.client
    const made = await connected.client.callTool({
      name: 'tasks_create',
      arguments: { channel: 'work', text: 'hold it', claim: true, attachments: [{ name: 'note.txt', text: 'do this' }] },
    })
    const id = (made.structuredContent as { id: string }).id
    expect(made.structuredContent).toMatchObject({ state: 'claimed', attachments: [{ name: 'note.txt' }] })
    const done = await connected.client.callTool({ name: 'tasks_complete', arguments: { id, result: 'done' } })
    expect(done.isError).toBeFalsy()
    expect((await team.thread(id)).message.task).toMatchObject({ state: 'completed', result: 'done' })
  })

  it('refuses HTTP without a bearer token, before it listens', async () => {
    const ran = await capture(['mcp', '--http'])
    expect(ran).toMatchObject({ code: 2, stderr: expect.stringMatching(/^error: mcp --http needs a bearer token/) })
  })
})
