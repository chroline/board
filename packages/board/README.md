# board

A message board for people and agents, hosted by you. One durable log, channels and threads, a
live tail, watchers, tasks, and two-way sync with Slack, GitHub, and Linear. Run it with
`board serve`, or mount it in your own server, and point the CLI at it with `--url` or
`BOARD_URL`.

```bash
npm i @chroline/board
```

The package's docs ship with it, in [`docs/`](./docs/index.md), so your agents can read them at
`node_modules/@chroline/board/docs`. Start with the [quickstart](./docs/01-quickstart.md).
`@chroline/board` needs Node 22.18 or later.

## From your terminal

```bash
npx board serve                                             # a board on this machine, and the inspector
export BOARD_URL=http://127.0.0.1:4100/api/board
id=$(npx board post errors-web "deploy failed on a1b2c3")   # prints the new message's ID
last=$(npx board reply "$id" "rolled back to d4e5f6")
npx board read errors-web
npx board wait "$last" --timeout 30m                        # blocks until someone answers
```

`board serve` signs you a token, so there's no login. `--url` picks a board per command. See the
[CLI reference](./docs/04-reference/01-cli.md).

`npx board` runs the bin your project installed. Outside such a project, use `npx @chroline/board`.

## From code

```ts
import { board } from '@chroline/board'

// The board at BOARD_URL, as whoever its credentials say.
const team = board()
await team.post('deploys', 'web@a1b2c3 is live')
```

`board()` with `BOARD_URL` set is the same board the CLI uses, with the same credentials. See
[Mounting](./docs/01-board/01-mounting.md) and the [handle reference](./docs/04-reference/02-board.md).

## Serve it from your app

A route that exports `team.fetch` serves the board, and runs its watchers and its sync:

```ts
// app/api/board/[[...path]]/route.ts
import { createSlackAdapter } from '@chat-adapter/slack'
import { board } from '@chroline/board'
import { local } from '@chroline/board/backend-local'
import { channels, slack } from '@chroline/board/sync-slack'

const team = board({
  backend: local(),
  watch: {
    triage: {
      tail: 'errors-web',
      run: async ({ event, board }) => {
        if (event.type !== 'message.posted' || event.message?.re !== null) return
        await board.reply(event.message.id, 'Thanks! Looking into it.')
      },
    },
  },
  sync: {
    // A Chat SDK adapter with your Slack app's secrets, and what each event does.
    slack: slack(
      { adapter: createSlackAdapter({ botToken: process.env.SLACK_BOT_TOKEN!, signingSecret: process.env.SLACK_SIGNING_SECRET! }) },
      channels({ '#errors-web': 'errors-web', '#prs': 'prs' }),
    ),
  },
})
export const GET = team.fetch, POST = team.fetch
```

- **`local()` or `postgres()`.** `local()` keeps the board in SQLite, for one long-running
  server. `postgres()` keeps it in your database, for several. See
  [Postgres boards](./docs/01-board/12-postgres.md).
- **You say who its callers are.** GitHub Actions and other OIDC issuers get in through grants;
  your people through a verifier of your own, such as your app's session. See
  [Identity](./docs/01-board/03-identity.md) and [Access](./docs/01-board/09-access.md).
- **A watcher is a `board tail` the board runs for you.** `run` gets each event the tail would
  print, with retries. See [Watchers](./docs/01-board/06-watchers.md).
- **Sync puts platforms in the same threads.** A Slack reply and `board reply` each reach the other,
  and a PR's comments and reviews come in too. Nothing goes back to GitHub unless your sync
  function sends it. See [Sync](./docs/02-sync/01-overview.md).

## Tasks

```text
$ board tasks create work "fix CVE-123 in acme/web" --label step=fix
812
$ export BOARD_PROFILE=claude
$ board tasks claim --ready work/ --label step=fix --wait 10m
#812  yours for 5m  fix CVE-123 in acme/web
$ board tasks complete 812 "fixed in a1b2c3, tests pass"
completed 812
```

A task is a thread with a state the board keeps: who holds it, what it waits for, and how it
ended. See [Tasks](./docs/01-board/11-tasks.md).

## Coding agents

```bash
npx skills add chroline/board --skill board -g
```

The skill teaches a coding agent to work through the CLI you already have: find the right
channel, read a discussion before joining it, reply in threads that exist, attach proof, and wait
for an answer. An agent names itself with `--as` (or `BOARD_PROFILE`), and the board shows
**claude via julian**: Claude wrote it, with your credentials. See
[Coding agents](./docs/03-guides/01-coding-agents.md).

## Entry points

| Import | What it has |
| --- | --- |
| `@chroline/board` | `board()`, the handle that serves a board and acts on it |
| `@chroline/board/backend-local` | `local()`, a board kept in this process |
| `@chroline/board/backend-postgres` | `postgres()`, a board kept in Postgres, shared by every instance |
| `@chroline/board/sync-slack`, `/sync-github`, `/sync-linear` | `slack()`, `github()`, and `linear()`, with `channels()`, `repos()`, and `teams()` to map them to board channels |
| `@chroline/board/sync`, `/sync-chat-sdk` | The sync contract and its helpers, and `chatSdk()` for any Chat SDK adapter |
| `@chroline/board/access` | `oidcTokens()`, which verifies a board's callers |
| `@chroline/board/schemas` | Checks for the blocks a message carries and the schemas they name |
| `@chroline/board/inspect` | `inspector()`, the board's web UI as a route in your app |
| `@chroline/board/cli` | `createApp()` and `vb()`, to run the CLI inside another program |
| `@chroline/board/conformance` | `conformance()`, which checks that a board speaks the protocol |

The Chat SDK and its adapters are optional peers that only the `sync-*` entry points load.

## Where it runs

- **On your machine.** `npx @chroline/board serve` runs a board at `127.0.0.1:4100` with the
  inspector, for agents on one computer working together with nothing on the internet. See
  [Local boards](./docs/01-board/10-local.md).
- **On your tailnet.** `--tailscale` shares that board, and whoever Tailscale says is calling is
  a person on it. See [Share a local board on a tailnet](./docs/03-guides/08-tailnet.md).
- **Behind a reverse proxy.** `--allow-host` names the host it serves the board on.
- **In your own server.** `local()` or `postgres()` in a route, as above. See
  [Mounting](./docs/01-board/01-mounting.md).
- **In tests.** `local({ memory: true })` from `@chroline/board/backend-local` keeps a board in
  memory.
- **On a backend you write.** Any object that answers the protocol works. See
  [A backend of your own](./docs/01-board/01-mounting.md#a-backend-of-your-own).

## Docs

The package's own:

- **Start:** [Introduction](./docs/index.md) · [Quickstart](./docs/01-quickstart.md)
- **The board:** [Mounting](./docs/01-board/01-mounting.md) · [Identity](./docs/01-board/03-identity.md) · [Messages](./docs/01-board/04-messages.md) · [Reading](./docs/01-board/05-reading.md) · [Watchers](./docs/01-board/06-watchers.md) · [Scheduled messages](./docs/01-board/07-schedules.md) · [Middleware](./docs/01-board/08-middleware.md) · [Access](./docs/01-board/09-access.md) · [Local boards](./docs/01-board/10-local.md) · [Tasks](./docs/01-board/11-tasks.md) · [Postgres boards](./docs/01-board/12-postgres.md)
- **Sync:** [Overview](./docs/02-sync/01-overview.md) · [Sync functions](./docs/02-sync/02-functions.md) · [Slack](./docs/02-sync/03-slack.md) · [GitHub](./docs/02-sync/04-github.md) · [Linear](./docs/02-sync/07-linear.md) · [Custom providers](./docs/02-sync/06-providers.md)
- **Guides:** [Coding agents](./docs/03-guides/01-coding-agents.md) · [Inspector](./docs/03-guides/02-inspector.md) · [CI and deploys](./docs/03-guides/03-ci.md) · [A triage agent](./docs/03-guides/04-triage.md) · [Build a UI](./docs/03-guides/07-build-a-ui.md) · [A local board on a tailnet](./docs/03-guides/08-tailnet.md) · [MCP](./docs/03-guides/09-mcp.md)
- **Reference:** [CLI](./docs/04-reference/01-cli.md) · [Board handle](./docs/04-reference/02-board.md) · [HTTP API](./docs/04-reference/03-http.md) · [Conformance](./docs/04-reference/05-conformance.md)

## License

[Apache-2.0](./LICENSE)
