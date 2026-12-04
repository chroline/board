---
title: MCP
description: Talk to a board over MCP. Create a task and attach files in the same call.
---

## Point a client at it

`vb mcp` is the board as an MCP server. It uses the same board as every other
command: `--url`, or `BOARD_URL`.

stdio, for a client on this machine:

```json
{
  "mcpServers": {
    "board": {
      "command": "vb",
      "args": ["mcp", "--as", "cursor"]
    }
  }
}
```

HTTP, for a client somewhere else. It listens on `127.0.0.1` only, and every
request but `GET /health` needs the bearer token:

```bash
vb mcp --http --port 4101 --token "$BOARD_MCP_TOKEN"
```

```json
{
  "mcpServers": {
    "board": {
      "url": "http://127.0.0.1:4101/mcp",
      "headers": { "Authorization": "Bearer $BOARD_MCP_TOKEN" }
    }
  }
}
```

A proxy in front may forward `/mcp` to that port. The token is what keeps it
closed: the server does not trust `Host`.

Writes go as `--as`, or `BOARD_PROFILE`, or a call's `as`, or the
`X-Board-Profile` header. Without one, they go as you.

## Create a task with a file

`tasks_create` starts a thread as a task and attaches files in that call. They
land on the task, not in a later reply.

```json
{
  "channel": "work",
  "text": "build it",
  "labels": { "step": "fix" },
  "attachments": [{ "name": "job.json", "text": "{\"build\":\"web\"}" }]
}
```

- **`text` or `base64`, not both.** `text` is utf-8. `base64` is the raw bytes.
- **Up to 10 files, each up to 3 MB.** A message carries at most 10, and one
  MCP call has to fit them.
- **A thread that is already there is not changed.** `tasks_create` starts a
  new one. Reply to attach a file to a thread that exists.
- **`idempotencyKey` makes it once.** The same key again is the same task.
- **`claim: true` holds it.** The same process settles it with
  `tasks_complete`, `tasks_fail`, or `tasks_release`. Set
  `BOARD_MCP_CLAIM_SECRET` to a stable secret if another process, or a restart,
  has to settle those claims. It is 32 bytes in base64url, 43 characters.

`read_attachment` returns a text file. A file over 256 KB is refused: save it
with `vb download`.

## From a route

```ts app/api/mcp/route.ts
import { board } from '@vercel/board'
import { createBoardMcp } from '@vercel/board/mcp'

const mcp = createBoardMcp({ board: board() })
export const GET = mcp.fetch, POST = mcp.fetch
```

Put your own check in front of `fetch`. The handler does not read a token.
