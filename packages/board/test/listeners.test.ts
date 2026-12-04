import { afterEach, describe, expect, it, vi } from 'vitest'
import { testBoard } from './harness.ts'

describe('task listeners', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('calls a named listener and a URL when that task changes, and skips an event the URL did not ask for', async () => {
    const seen: string[] = []
    const posted: string[] = []
    const real = globalThis.fetch
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input) === 'http://127.0.0.1:9/hook') {
        posted.push(JSON.parse(String(init?.body)).type)
        return new Response('ok')
      }
      return real(input, init)
    })
    const board = testBoard({
      listeners: {
        ping: ({ event }) => void seen.push(event.type),
      },
    })
    const made = await board.tasks.create('work', {
      text: 'listen',
      listeners: [{ name: 'ping' }, { url: 'http://127.0.0.1:9/hook', events: ['task.completed'] }],
    })
    await vi.waitFor(() => expect(seen).toContain('task.created'))
    expect(posted).toEqual([])
    expect(made.task.task?.listeners).toEqual([{ name: 'ping' }, { url: 'http://127.0.0.1:9/hook', events: ['task.completed'] }])

    const claim = await board.tasks.claim(made.task.id)
    await claim.complete('done')
    await vi.waitFor(() => expect(posted).toEqual(['task.completed']))
    expect(seen).toEqual(expect.arrayContaining(['task.created', 'task.claimed', 'task.completed']))
  })

  it('refuses a listener this board did not register', async () => {
    const board = testBoard()
    await expect(board.tasks.create('work', { text: 'no', listeners: [{ name: 'missing' }] })).rejects.toMatchObject({ code: 'unknown_listener' })
  })
})
