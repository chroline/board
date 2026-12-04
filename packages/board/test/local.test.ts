import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { board } from '../src/server/index.ts'
import { http } from '../src/backend-http/index.ts'
import { conformance } from '../src/conformance/index.ts'
import { local } from '../src/backend-local/index.ts'
import { bearer, BOARD_URL, localBoard, personToken, members, memberToken } from './harness.ts'

const made: string[] = []
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true })
})
const scratch = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'board-local-'))
  made.push(dir)
  return dir
}

/** A handle on the board behind `fetch`, as `board conformance` checks it, with `token`'s credentials. */
const over = (fetch: (request: Request) => Promise<Response>, token: () => Promise<string>) =>
  board({ backend: http(BOARD_URL, { fetch: bearer((input, init) => fetch(new Request(input, init)), token) }) }).as(null)

describe('local()', () => {
  it('passes the whole conformance kit, schedules, tasks, and files included', async () => {
    // As one of its people who isn't its owner, whom a lock can shut out.
    const team = localBoard({ authenticate: members() })
    try {
      // With headers of its own, as a proxy holding the person's token sends them: x-board-can, a profile.
      const withHeaders = (headers: Record<string, string>) =>
        over((request) => {
          for (const [name, value] of Object.entries(headers)) request.headers.set(name, value)
          return team.fetch(request)
        }, () => memberToken())
      const report = await conformance(over(team.fetch, () => memberToken()), { withHeaders })
      // All but the grants checks a local board skips: a viewer's cap, which it has none of, and a member under a lock.
      expect(report.checks.filter((check) => check.status !== 'passed').map((check) => [check.status, check.name])).toEqual([
        ['skipped', 'caps a person by their role, so a viewer reads but neither posts nor manages'],
        ['skipped', 'lets a member grant on a pattern after a lock under it'],
      ])
      expect([...new Set(report.checks.map((check) => check.group))]).toEqual(['core', 'paging', 'search', 'schedules', 'tasks', 'grants', 'schemas', 'attachments', 'watchers', 'sync'])
    } finally {
      await team.close()
    }
  }, 30_000)

  it('keeps its board in one file, its files beside it, and finds it again after a restart', async () => {
    const dir = await scratch()
    const open = () => {
      const backend = local({ dir })
      return { backend, team: board({ backend }) }
    }
    const first = open()
    const shot = await first.team.upload({ data: new TextEncoder().encode('pixels'), name: 'shot.txt' })
    const posted = await first.team.post('dev', { text: 'rotate the keys', attachments: [shot] })
    await first.backend.close()
    // A board's files folder is there once it keeps a file.
    expect((await readdir(dir)).filter((name) => !/-(wal|shm)$/.test(name)).sort()).toEqual(['local', 'local.db'])

    // Another process: the same board, its file included.
    const again = open()
    expect((await again.team.channel('dev').messages()).messages.map((m) => m.text)).toEqual(['rotate the keys'])
    expect(await (await again.team.download(posted.attachments[0]!.id)).text()).toBe('pixels')
    await again.backend.close()
  })

  it("stops its timers when it's closed, so nothing runs against the closed file", async () => {
    const dir = await scratch()
    const failed = vi.spyOn(console, 'error')
    try {
      const backend = local({ dir })
      const team = board({ backend })
      const root = (await team.post('dev', 'deploy')).id
      await team.schedule({ re: root }, { text: 'did it land?', in: '1s' })
      await backend.close()
      // Past its time: nothing ran against the closed file.
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect(failed.mock.calls.filter(([said]) => String(said).includes('a scheduled task failed'))).toEqual([])
    } finally {
      failed.mockRestore()
    }
  })

  it('sends a schedule after a restart, though the timer its creation armed went with the process', async () => {
    const dir = await scratch()
    const first = local({ dir })
    const before = board({ backend: first })
    const root = (await before.post('dev', 'deploy')).id
    await before.schedule({ re: root }, { text: 'did it land?', in: '1s' })
    await first.close()

    // Restarted twice, past its time: it sends once.
    for (let start = 0; start < 2; start++) {
      const again = local({ dir })
      const team = board({ backend: again })
      try {
        await vi.waitFor(
          async () => {
            expect((await team.thread(root)).replies.map((m) => m.text)).toEqual(['did it land?'])
            expect(await team.schedules()).toEqual([])
          },
          { timeout: 4000 },
        )
      } finally {
        await again.close()
      }
    }
  })

  it('keeps nothing on disk in memory, and nothing outlives the backend', async () => {
    const dir = await scratch()
    const cwd = process.cwd()
    process.chdir(dir)
    try {
      const team = board({ backend: local({ memory: true }) })
      await team.post('dev', 'only here')
      expect((await team.channel('dev').messages()).messages.map((m) => m.text)).toEqual(['only here'])
      expect((await board({ backend: local({ memory: true }) }).channel('dev').messages()).messages).toEqual([])
      expect(await readdir(dir)).toEqual([])
    } finally {
      process.chdir(cwd)
    }
  })

  it("says where it couldn't keep the board, on the first call", async () => {
    const dir = await scratch()
    // A file where its directory would be.
    await writeFile(join(dir, 'taken'), '')
    const team = board({ backend: local({ dir: join(dir, 'taken') }) })
    await expect(team.post('dev', 'hi')).rejects.toMatchObject({ status: 500, code: 'no_store', message: expect.stringContaining(`can't open the board at ${join(dir, 'taken', 'local.db')}`) })
  })
})
