import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { local } from '../src/cli/local.ts'
import { main } from '../src/cli/main.ts'
import { readServeConfig } from '../src/cli/serve-config.ts'

async function capture(argv: string[]) {
  let stdout = ''
  let stderr = ''
  const out = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => ((stdout += String(chunk)), true))
  const err = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => ((stderr += String(chunk)), true))
  try {
    return { code: await main(argv, { name: 'board', commands: local }), stdout, stderr }
  } finally {
    out.mockRestore()
    err.mockRestore()
  }
}

describe('board serve config', () => {
  it('reads the listener and the port, and resolves a path from the file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'board-config-'))
    const file = join(dir, 'board.json')
    await writeFile(file, JSON.stringify({ port: 4100, noInspect: true, onReady: 'handle-task.mjs', tailscale: ['box.tailnet.ts.net:4100'] }))
    await expect(readServeConfig(file)).resolves.toEqual({
      port: 4100,
      noInspect: true,
      onReady: join(dir, 'handle-task.mjs'),
      tailscale: ['box.tailnet.ts.net:4100'],
    })
  })

  it('refuses a file that names a board, and one that is missing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'board-config-'))
    const named = join(dir, 'board.json')
    await writeFile(named, JSON.stringify({ url: 'https://board.example/api/board', onReady: 'handle-task.mjs' }))
    const refused = await capture(['serve', '--config', named])
    expect(refused).toMatchObject({ code: 2, stderr: expect.stringMatching(/can't set url/) })
    const missing = await capture(['serve', '--config', join(dir, 'missing.json')])
    expect(missing).toMatchObject({ code: 2, stderr: expect.stringMatching(/Couldn't find/) })
  })
})
