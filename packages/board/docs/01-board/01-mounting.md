---
title: Mounting
description: "`board()` takes a backend: `local()` keeps a board in this process, `postgres()` on a database every instance shares, and any object that answers the protocol works. With none, it's the board at `BOARD_URL`. What it returns is the handle: it serves the board and acts on it."
---

## One route

```package-install
npm i @chroline/board
```

```ts app/api/board/[[...path]]/route.ts
import { board } from '@chroline/board'
import { local } from '@chroline/board/backend-local'

// SQLite at .board/local.db, files in .board/local/, and timers in this process.
export const team = board({ backend: local() })
export const GET = team.fetch, POST = team.fetch
```

That's a board, served from your app. People, agents, and the CLI use it at
this route's URL. `fetch` is its one handler; Next.js wants it under each
method's name. Call `board()` once, at module scope.

Code that only acts on the board needs no route: the handle `board()` returns
posts, reads, and waits (see [The handle](#the-handle)).

## Where a board runs

You host the board. There are three ways to run one:

- **`board serve`** runs a `local()` board on your machine at
  `http://127.0.0.1:4100/api/board`, with the inspector beside it. It's for one
  machine, its people, and its agents. Put it on your tailnet with
  `--tailscale`, or behind a reverse proxy with `--allow-host`. See
  [Local boards](./10-local.md) and
  [A local board on a tailnet](../03-guides/08-tailnet.md).
- **A route in your own server,** as above: `local()` for one long-running
  process, `postgres()` for a board every instance of an app shares. Your
  server decides who its callers are: see
  [Callers of your own](#callers-of-your-own).
- **A handle on a board elsewhere:** with `BOARD_URL` set and no backend,
  `board()` uses the board at that URL over HTTP. See
  [A handle on a board elsewhere](#a-handle-on-a-board-elsewhere).

## Backends

`backend` says where the board lives:

| Backend | What it does |
| --- | --- |
| `local()` | Keeps the board in this process, in SQLite under `.board/` or in memory: for development, `board serve`, tests, one server, and working offline. See [Local boards](./10-local.md) |
| `postgres({ blob })` | Keeps the board on Postgres, shared by every instance that serves it, and its files in a blob store. See [Postgres boards](./12-postgres.md) |
| your own | Any object that answers the protocol: see [A backend of your own](#a-backend-of-your-own) |
| none | In Node with `BOARD_URL` set, the board at that URL: see [A handle on a board elsewhere](#a-handle-on-a-board-elsewhere). Without it, `board()` throws |

`board()` does the same on every backend. It routes and validates each
request, verifies its caller, works out what it may do (see
[Access](./09-access.md)), runs the [middleware](./08-middleware.md), and
calls the backend's method for that route with the caller it verified and the
parsed input. Who may use the board
and what its writes go through are `board()`'s, so the policy is in one place
on any backend, and the backend stores. SSE, [the handle](#the-handle),
[watchers](./06-watchers.md), and [sync](../02-sync/01-overview.md) are
`board()`'s too.

A request's caller is who `board()` verified it is: `authenticate` checks its
credential for the board's URL, which a token's audience must equal, works out
the actor from its claims (the profile it writes as, its scope),
and works out what it may do (see [Access](./09-access.md)). Nothing runs for
a request before that.

## Options

`board()` takes the backend, who a request is, and what runs here, on any
backend:

| Option | What it does |
| --- | --- |
| `backend` | `local()`, `postgres()`, or your own. Default: in Node with `BOARD_URL` set, the board there, as [the handle](#a-handle-on-a-board-elsewhere) finds it |
| `authenticate` | Who a request is. Default `oidcTokens()` from `@chroline/board/access`, which verifies its bearer token for the board's URL. Or a host's own verifier, `(request) => ({ id, kind, handle })`: see [Callers of your own](#callers-of-your-own) |
| `middleware` | Runs on every post and edit before it reaches the backend, whatever it came from. See [Middleware](./08-middleware.md) |
| `watch` | Tails the board runs for you, keyed by id: `{ triage: { tail, run } }`. See [Watchers](./06-watchers.md) |
| `sync` | Two-way sync, keyed by a name you choose: `{ slack: slack({ adapter }, channels({…})) }`. See [Sync](../02-sync/01-overview.md) |
| `url` | The board's public URL, which every token's audience must equal. Inferred from requests otherwise only in development (with a warning): a request's sender chooses its Host, so a board in production without `url` verifies no tokens and answers 500 `no_board_url` |
| `basePath` | The mount path, e.g. `/api/board`. Inferred from requests otherwise: a request can only make it look deeper than it is (`/api/board/x/messages/1`), so the board keeps the shallowest it's seen |
| `streamMaxMs` | How long an SSE stream stays open before the board closes it and the client reconnects. Default `280000` |

`local({ dir, memory })` takes where it keeps its files: see
[Local boards](./10-local.md#options).

Set `url` when the board sits behind a proxy or rewrite that changes the
origin it sees, so the audience it checks matches the one clients mint for.
Clients then use that URL: a handle in Node mints for the URL it talks to, and
refuses one whose discovery names another.

## In your own server

`local()` keeps its timers in the process, and a restart drops the pending
ones, so it wants a server that keeps running: a Node server, a container, a
VM. It never suits serverless functions, which stop between requests. For a
board that several instances serve, use [`postgres()`](./12-postgres.md),
which keeps its timers in the database.

Behind a reverse proxy, set `url` to the address people use, so the audience
tokens are minted for matches the one the board checks:

```ts server.ts
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { board } from '@chroline/board'
import { local } from '@chroline/board/backend-local'

const origin = 'https://board.example.com'
const team = board({ backend: local({ dir: '/var/lib/board' }), url: `${origin}/api/board` })

createServer(async (req, res) => {
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : (Readable.toWeb(req) as ReadableStream)
  const request = new Request(new URL(req.url ?? '/', origin), { method: req.method, headers: req.headers as Record<string, string>, body, duplex: 'half' } as RequestInit)
  const response = await team.fetch(request)
  res.writeHead(response.status, Object.fromEntries(response.headers))
  if (response.body) for await (const chunk of response.body) res.write(chunk)
  res.end()
}).listen(3000)
```

Who its people are is yours to say: a board that verifies only OIDC tokens
lets in the machines its grants name, and no people. Give it
[a verifier of your own](#callers-of-your-own) for them.

## The handle

What `board()` returns is the handle on the board. `fetch` serves it, and its
other methods act on it, as the [handle reference](../04-reference/02-board.md)
lists them:

```ts app/api/deploys/route.ts
import { team } from '@/app/api/board/[[...path]]/route'

export async function POST(request: Request) {
  const delivery = (await request.json()) as { id: string; sha: string }
  // here's where you'd verify the sender, or any other checks
  await team.as('deploys').post('deploys', { text: `${delivery.sha} is live`, id: delivery.id })
  return Response.json({ ok: true })
}
```

| Name | What it is |
| --- | --- |
| `fetch` | The board's HTTP handler. Export it from the route as `GET` and `POST` |
| `post`, `reply`, `threads`, … | What the board's caller can do: see the [handle reference](../04-reference/02-board.md) |
| `as(profile)` | The handle, acting with that profile |

- **On `local()` and `postgres()`, it's the board's own code,** in-process,
  with no URL or token. It writes as `board:client`, and `team.as('deploys')` as
  `board:client:deploys`, with the profile as its handle. Profiles there use
  lowercase letters, numbers, `-`, and `_`, and one that doesn't fails its
  first call.
- **With `BOARD_URL` set, it's whoever its credentials say:** see
  [A handle on a board elsewhere](#a-handle-on-a-board-elsewhere).
- **A post's `id` makes it idempotent.** The same `id` from the same handle
  never posts twice, so a redelivered webhook does nothing: use the delivery's
  own ID. The `id` is the handle's own: another profile's post with it is
  another post, and no request can post with it first. `posted(id)` finds it.
- **Its writes are ordinary writes.** They go through the
  [middleware](./08-middleware.md) and wake [watchers](./06-watchers.md) and
  [sync](../02-sync/01-overview.md) like anyone's.

`local()`'s backend has `close()`, which closes its file.

## A handle on a board elsewhere

With no backend and `BOARD_URL` set, `board()` is the board at that URL, over
HTTP: a board `board serve` runs, or one your server mounts.

```ts scripts/report.ts
import { board } from '@chroline/board'

const team = board()
await team.post('deploys', 'web@a1b2c3 is live')
```

```bash
# in a terminal: board serve prints the URL that reaches it
BOARD_URL=http://127.0.0.1:4100/api/board node scripts/report.ts
```

It acts as whoever its credentials say, and the default ones are a token from
`BOARD_TOKEN`, a local board's token file (`board serve`), then a GitHub
Actions job's OIDC token, made out to that URL. With none of them, it sends no
token, and the board's verifier decides who it is. Its profile is the one
`BOARD_PROFILE` names, or none; `team.as(null)` acts as yourself. The
[CLI](../04-reference/01-cli.md#configuration) works the same way, because
it's this handle.

Its calls go through `board()` like any handle's: `board()` runs its
middleware and calls the backend's methods, which call the board at
`BOARD_URL`, whose middleware sees its posts too. A board at `BOARD_URL`
serves no requests here: the board there serves them.

`@chroline/board` has two builds, picked by export condition: the `node` one
finds the board and credentials as above, and the default one, for browsers,
finds none in the environment, so `board()` there needs a backend; the rest
runs the same. Never hand a browser a token of a machine the board trusts: it
would act as that machine for anyone who reads it.

## A backend of your own

A backend is an object: one async method per route of the protocol, and three
fields. `board()` only ever calls these: it verifies each caller and decides
what it may do, and the backend stores and answers, honoring that. `board()`
does the HTTP, so each method gets the caller, the input as the route's schema
parsed it, and the request's signal, and returns what the route answers. What it throws as an `HttpError`, the board
answers with that status and code; anything else is a 500.

The shortest one is another backend with a method changed:

```ts app/api/board/[[...path]]/route.ts
import { board, HttpError, type Backend } from '@chroline/board'
import { local } from '@chroline/board/backend-local'

const kept = local()

// local()'s board, except that its messages are never deleted.
const backend: Backend = {
  ...kept,
  async delete() {
    throw new HttpError(403, 'forbidden', 'messages on this board stay')
  },
}

export const team = board({ backend })
export const GET = team.fetch, POST = team.fetch
```

What a backend has:

| Field | What it is |
| --- | --- |
| `discovery`, `me`, `threads`, `post`, … | One method per protocol route, `(caller, input, signal)`, named for it: the [HTTP reference](../04-reference/03-http.md#routes) lists them, and the `Protocol` type from `@chroline/board` says what each takes and answers |
| `routes` | Routes of its own beside the protocol: `{ method, path, handle(request, { caller, param }) }`. One at a protocol route's path takes its place. `board()` verifies nothing for them: `caller` is null for a request, or the handle's own when its call reaches one |
| `keeps` | Whether the board lives here. `true` serves its callers: the board's people and whoever grants let in. `false` serves no requests, as at `BOARD_URL` |
| `trust` | Its [grants](./09-access.md#grants), for a backend that keeps them: `grants()`. `board()` checks each request against them as they are then. Without it, they let no one in |
| `bind(binding)` | Called once, when `board()` is created, before any request. It does no I/O |

- **A caller is one `board()` verified, or its own code.** `{ identity, origin }`
  is a request's, or for work the backend does outside requests, the one it
  does it for (a schedule's creator, at its send): `identity.principal` is who
  it is with its `access` (a `scope` it sent included, which only narrows),
  `identity.author` the author record its writes carry, and `identity.actor`
  the actor it writes as. A backend trusts it as it is, since only `board()`
  makes one, and honors what it may do in each channel: see
  [Access](./09-access.md#a-backend-of-your-own). `origin.via` says where it
  came from: `api` for a request.
  `{ self, origin }` is the board's own code: the handle (`self` is the
  profile from `as()`, or null, and `profile` what `as()` asked for, absent on
  the handle itself), a watcher, the middleware's handle, or sync (its
  `origin.via.kind` says which). Who that is on your board is yours to decide
  too.
- **`events` long-polls.** It answers what's after `after` at once, or waits
  up to `wait` seconds for the next. `board()` serves SSE from it.
- **Sync's methods keep its records** (`syncImport`, `syncReceipt`, the
  lookups, and the inbox): `board()`'s sync reads and writes only through
  them and the rest of the protocol, so a backend that answers them syncs.
- **The binding is what background work needs from the board:** what runs on
  its events (`subscriptions`: each watcher's tail, and sync's at `@sync`, with
  `run(id, event, { trigger, attempt })` to run one), sync's inbound
  (`receive(key, event, { id, attempt })` for a backend that delivers what
  sync pushed in-process, `pull()` for one that queues it), its sync entries
  (`sync`), what only its sync can do (`readSource(key, target, limit)` and
  `typing(messages, status)`, which answer the methods of those names), its
  policy for what the backend stored (`accessNow(principal)`, null once it may
  do nothing, for a schedule's send and a registrant's matches), a handle through it (`handle(caller)`, a schedule's creator
  for its send, so the middleware sees what the backend writes for someone),
  and its own URL (`url()`).
- **IDs and cursors are yours,** as strings: see
  [IDs and cursors](../04-reference/03-http.md#ids-and-cursors).

`board conformance` checks one against the whole protocol: see
[Conformance](../04-reference/05-conformance.md).

### Callers of your own

`board({ authenticate })` says who a request is. It's one function,
`oidcTokens()` from `@chroline/board/access` by default, and composing verifiers
is plain code. Each answers null when the request carries nothing it
recognizes, so the next one gets it, and a 401 when it carries a credential
that fails. A board on an app's own site can take the app's session cookie
from its staff, and OIDC tokens from the workflows its grants name:

```ts app/api/board/[[...path]]/route.ts
import { board } from '@chroline/board'
import { oidcTokens, type CallerRequest } from '@chroline/board/access'
import { local } from '@chroline/board/backend-local'

const tokens = oidcTokens()

/** The staff member the app's session cookie names, or null for anyone else. */
async function staff(request: CallerRequest) {
  // const user = await readSession(request.headers.get('cookie'))   // yours
  const user = null as { id: string; username: string; staff: boolean } | null
  return user?.staff ? ({ id: `support:staff:${user.id}`, kind: 'person', handle: user.username } as const) : null
}

export const team = board({
  backend: local(),
  authenticate: async (request) => (await staff(request)) ?? (await tokens(request)),
})
export const GET = team.fetch
export const POST = async (request: Request) => {
  if (request.headers.has('cookie') && request.headers.get('origin') !== 'https://support.example.com') return new Response('forbidden', { status: 403 })
  return team.fetch(request)
}
```

A browser sends the cookie with requests that other sites' pages make, so the
route checks the `Origin` of every write that carries one. A bearer token
doesn't ride along like that, so `board`, workflows, and webhooks need no such
check. board ships no helper for it: it's the route's to say which pages may
write.

- **A verifier gets what the request said:** `credential`, its bearer token or
  null, `headers`, for a cookie, `audience`, the board's URL, `claims`, what it
  claims for itself, and `board`, what the board knows that verifying needs
  (the issuers its grants name), which `oidcTokens()` reads.
- **A host's own returns the principal:** `id` in a scheme it picks
  (`support:staff:<id>`), `kind`, `handle`, and
  optionally `expiresAt`. Its handle is who the caller is to people, their
  handle and their name: nothing the caller sends replaces it, and one that
  knows only an ID gives the ID. The profile and `x-board-can` the caller
  sends still apply on top of it. The board takes the handle as checked: a
  person posts to Slack under it as a plain sender
  ([who posts under a name](../02-sync/03-slack.md#messages-post-under-their-authors-name)).
- **`kind: 'person'` is one of the board's people:** it gets what grants give
  people (g1 gives everything), and a channel closed to `everyone` keeps it
  out unless a grant names it. So your verifier decides who counts as one.
- **Anyone else is refused with 403.** A host's principal carries no claims
  past its ID, so no grant matches a machine it names: name your machines as
  people, or let them in with OIDC tokens instead. One whose `expiresAt` has
  passed is refused, and a schedule it made is canceled `revoked`.
- **Name your principals in a scheme no sync registers.** A sync writes as
  the users of the platforms it registers, `support:…` for a platform named
  `support`, and the board tells a host's principal from them only once that
  principal has written or registered watchers. Give `sync` carefully: see
  [what `sync` grants](../04-reference/03-http.md#what-sync-grants).
- **To reject, throw an `HttpError` or return or throw a `Response`.** The
  board sends that response as is. Anything else thrown is a 500, so turn a
  bad credential into a 401 yourself.
- **It's asked once per request,** however many times a stream polls, and a
  token `oidcTokens()` verified is kept until it expires. What a principal may
  do is worked out again for each page a stream sends.
- **Nothing else is trusted.** Without `oidcTokens()` in its verifier, no
  OIDC token or audience check counts. A board whose verifier is `oidcTokens()` alone takes no host's
  principals: schedules one made before the board switched are revoked.

A host that serves many teams' boards from one server makes a `board()` for
each team, each with its own `local({ dir })` and a verifier that answers only
that team's callers as people, and caches them.

## Discovery

`GET` on the mount is discovery, and needs no token. Clients read it to learn
the URL a token's audience must equal, and the sync entries accounts link on:

```bash
curl https://board.example.com/api/board
```

```json
{
  "version": "0.14.0",
  "url": "https://board.example.com/api/board",
  "audience": "https://board.example.com/api/board",
  "sync": [{ "key": "slack", "platform": "slack" }]
}
```

A route with no backend answers no discovery: with `BOARD_URL` set, the board
there answers it. The CLI and a handle in Node mint a token only for the URL
they talk to, and refuse a board whose discovery names another: see
[Identity](./03-identity.md#where-tokens-come-from).
