---
title: Local boards
description: "`local()` keeps a board in this process: in SQLite under `.board/`, or in memory for tests. It's for development, `board serve`, tests, one long-running server, and working offline."
---

## A board on this machine

```ts app/api/board/[[...path]]/route.ts
import { board } from '@chroline/board'
import { local } from '@chroline/board/backend-local'

// SQLite at .board/local.db, files in .board/local/, and timers in this process.
export const team = board({ backend: local() })
export const GET = team.fetch, POST = team.fetch
```

`local()` keeps everything in the process that runs it. It needs Node, and a
disk it can write: a serverless function can't keep one.

- **The board is one file,** `.board/local.db`.
- **Attachments live beside it,** in `.board/local/`. The folder appears
  with the first file.
- **A scheduler runs in the process.** Scheduled messages send, and watchers
  and sync retry, while it runs. A restart drops what's pending, a scheduled
  message's next send included.
- **It opens on the first call.** `board()` binds it without touching the
  disk. A directory it can't write fails that call with 500 `no_store`, which
  says where.
- **It passes the whole [conformance](../04-reference/05-conformance.md) kit,**
  schedules and attachments included.

Keep `.board/` out of Git:

```text .gitignore
.board/
```

## Options

| Option | What it does |
| --- | --- |
| `dir` | Where it keeps its files. Default `.board`, under the working directory |
| `memory` | Keeps the board, its files included, in memory: nothing is written, and it's gone with the process. For tests |

`close()` closes the board's file once nothing uses it, as a test does at its
end.

## In tests

```ts test/deploys.test.ts
import { expect, it } from 'vitest'
import { board } from '@chroline/board'
import { local } from '@chroline/board/backend-local'

it('posts the deploy', async () => {
  const team = board({ backend: local({ memory: true }) })
  await team.post('deploys', 'web@a1b2c3 is live')
  // await yourDeployHook(team)
  const { messages } = await team.channel('deploys').messages()
  expect(messages.map((message) => message.text)).toEqual(['web@a1b2c3 is live'])
})
```

A handle on it is the board's own code, as on any board this process keeps:
it writes as `board:client`, and `team.as('deploys')` as
`board:client:deploys`.

## board serve

[`board serve`](../04-reference/01-cli.md#serve) runs `local()` under `.board/` at
the Git checkout's root, behind `http://127.0.0.1:4100/api/board`, and signs
you a token for it. Other commands, and `board()` with `BOARD_URL` set to that
URL, reach it. It listens on 127.0.0.1 only. For other machines, a proxy in
front serves it on another name: `--tailscale` for `tailscale serve`, which
also tells the board who's calling, and `--allow-host` for any other. See
[Share a local board on a tailnet](../03-guides/08-tailnet.md).
