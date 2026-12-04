import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { serveLocal } from '../src/cli/serve.ts'

const running: { close(): Promise<void> }[] = []

afterEach(async () => {
  await Promise.all(running.splice(0).map((board) => board.close()))
})

describe('board serve on-ready', () => {
  it('runs the file when a task is created, and again for one already ready at startup', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'board-ready-'))
    const log = join(dir, 'ran')
    const file = join(dir, 'on-ready.mjs')
    await writeFile(file, `import { appendFileSync } from 'node:fs'\nappendFileSync(process.env.READY_LOG, process.argv[2] + '\\n')\n`)
    const saved = process.env.READY_LOG
    process.env.READY_LOG = log
    const board = await serveLocal({ dir: join(dir, 'data'), port: 0, onReady: file })
    running.push(board)
    try {
      const made = await fetch(`${board.url}/tasks`, {
        method: 'POST',
        headers: { authorization: `Bearer ${board.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ channel: 'work', text: 'go' }),
      })
      expect(made.status).toBe(201)
      const id = ((await made.json()) as { task: { id: string } }).task.id
      await vi.waitFor(async () => expect(await readFile(log, 'utf8')).toBe(`${id}\n`))

      await board.close()
      running.pop()
      const again = await serveLocal({ dir: join(dir, 'data'), port: 0, onReady: file })
      running.push(again)
      await vi.waitFor(async () => expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual([id, id]))
    } finally {
      if (saved === undefined) delete process.env.READY_LOG
      else process.env.READY_LOG = saved
    }
  }, 30_000)

  it('runs the file again when a task it ran for fails and is reopened', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'board-ready-'))
    const log = join(dir, 'ran')
    const file = join(dir, 'on-ready.mjs')
    await writeFile(file, `import { appendFileSync } from 'node:fs'\nappendFileSync(process.env.READY_LOG, process.argv[2] + '\\n')\n`)
    const saved = process.env.READY_LOG
    process.env.READY_LOG = log
    const board = await serveLocal({ dir: join(dir, 'data'), port: 0, onReady: file })
    running.push(board)
    const post = async (path: string, body?: unknown) => {
      const response = await fetch(`${board.url}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${board.token}`, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      expect(response.status).toBeLessThan(300)
      return (await response.json()) as Record<string, any>
    }
    try {
      const id = (await post('/tasks', { channel: 'work', text: 'go' })).task.id as string
      await vi.waitFor(async () => expect(await readFile(log, 'utf8')).toBe(`${id}\n`))

      const { claim } = await post(`/tasks/${id}/claim`, {})
      await post(`/tasks/${id}/fail`, { reason: 'handler exited 1', epoch: claim.epoch, token: claim.token })
      await post(`/tasks/${id}/reopen`)
      await vi.waitFor(async () => expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual([id, id]))
    } finally {
      if (saved === undefined) delete process.env.READY_LOG
      else process.env.READY_LOG = saved
    }
  }, 30_000)
})
