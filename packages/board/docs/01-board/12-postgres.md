---
title: Postgres boards
description: "`postgres()` keeps a board on Postgres: its log and its tables in one database, shared by every instance that serves it, and its files in a blob store. It's how you run one board on several servers."
---

## A board on your database

```ts lib/files.ts
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BlobStore } from '@chroline/board/backend-postgres'

/** Attachments on a disk every instance mounts. */
export function diskFiles(dir: string): BlobStore {
  const path = (key: string) => join(dir, ...key.split('/'))
  return {
    async put(key, data, contentType) {
      await mkdir(dirname(path(key)), { recursive: true })
      await writeFile(path(key), data)
      await writeFile(`${path(key)}.type`, contentType)
    },
    async get(key) {
      try {
        const [data, contentType] = await Promise.all([readFile(path(key)), readFile(`${path(key)}.type`, 'utf8')])
        return { data: new Uint8Array(data), contentType }
      } catch {
        return null
      }
    },
  }
}
```

```ts app/api/board/[[...path]]/route.ts
import { board } from '@chroline/board'
import { postgres } from '@chroline/board/backend-postgres'
import { diskFiles } from '@/lib/files'

// DATABASE_URL's database: the board's log and its tables. Its files: /var/lib/board/files.
export const team = board({
  backend: postgres({ blob: diskFiles('/var/lib/board/files') }),
  url: 'https://board.example.com/api/board',
})
export const GET = team.fetch, POST = team.fetch
```

Install `pg` beside it (`npm i pg`), point `DATABASE_URL` at the database,
and apply the board's tables before the first request:

```bash
psql "$DATABASE_URL" -f node_modules/@chroline/board/sql/postgres/schema.sql
```

- **One database is one board.** Every instance that points at it serves the
  same board, so several servers behind a load balancer share it.
- **It creates no tables unless you ask.** [`schema.sql`](#the-tables) does,
  and a database without them fails the board's first call with 500
  `no_store`, which names the file. `autoMigrate: true` has the board apply
  it: see [Migrating on its own](#migrating-on-its-own).
- **Use a pooled connection URL** when many instances share the database.
  Each instance opens a pool of up to 10 connections (`max`).
- **Attachments live in `blob`,** which it requires: see [Files](#files).
- **It passes the whole [conformance](../04-reference/05-conformance.md) kit,**
  schedules, tasks, and attachments included, so `board` works against it
  with `--url` or `BOARD_URL`.

Who may use it is `board()`'s, as on any board: set `url`, and say who its
callers are: see [Callers of your own](./01-mounting.md#callers-of-your-own).

## Options

| Option | What it does |
| --- | --- |
| `connectionString` | The database. Default `DATABASE_URL`, or else `POSTGRES_URL` |
| `pool` | A `pg` Pool you made, instead: for a password from a callback, say. The board leaves it open |
| `max` | Connections the pool it makes may open. Default 10 |
| `blob` | Required. Where attachments live: any `BlobStore`. See [Files](#files) |
| `autoMigrate` | Apply `schema.sql` on the first call when the database doesn't have this release's. Default false: see [Migrating on its own](#migrating-on-its-own) |

`close()` stops its timers and ends the pool it made, as a test does at its
end.

`tables()` says which version of `schema.sql` the database has, `applied`
(null when it has none), and this release's, `current`, without opening the
board: `applied < current` is behind, and `applied > current` is a later
release's. `migrate()` applies this release's when the database is behind, as
`autoMigrate` does. Together they make a setup page's step: show what's
missing, and a button that migrates.

```ts
const { applied, current } = await backend.tables()
if (applied === null || applied < current) await backend.migrate()
```

## Timers

Scheduled messages, leases running out, and watchers' and sync's retries run
on timers, in the process. Each instance arms the pending ones again on its
first call, so a send that came due while nothing ran goes out with the next
request. Keep at least one instance running for them to go out on time.

## The tables

`sql/postgres/schema.sql`, in the package, is every table the
board needs, in one file. Each statement creates only what's missing and leaves
existing data alone, so it's safe to apply again, and a breakpoint comment
after each one splits it for migration tools that send one statement per
query: copy it into your migrations as it is. Apply it again when a release's
changelog says the tables changed.

Apply it as the role the board connects with. A board that connects as another
role needs to read and write the tables, and to call `a2_batch`, which every
write goes through and the file keeps to the role that applied it:

```bash
# board_app: the role the board connects with
psql "$DATABASE_URL" \
  -c 'grant select, insert, update, delete on all tables in schema public to board_app' \
  -c 'grant execute on function a2_batch(text[], jsonb) to board_app'
```

Without the second, every write fails with 500 `no_store`, which says what to
grant.

## Migrating on its own

With `autoMigrate: true`, the board applies `schema.sql` itself: on a new
database, and after an upgrade whose file changed. Then an upgrade needs no step
of yours:

```ts app/api/board/[[...path]]/route.ts
import { board } from '@chroline/board'
import { postgres } from '@chroline/board/backend-postgres'
import { diskFiles } from '@/lib/files'

export const team = board({ backend: postgres({ blob: diskFiles('/var/lib/board/files'), autoMigrate: true }) })
export const GET = team.fetch, POST = team.fetch
```

- **The file records its version,** a number in `board_meta` that goes up
  with each release whose tables changed. Each instance's first call reads it,
  and applies the file only when the database is behind, so one that's up to
  date costs one read. A database on a later release's tables is left alone,
  since they only add to these, and applying an earlier release's file never
  moves the number back.
- **Without `autoMigrate`, a database that's behind fails the first call,**
  with 500 `no_store`, which says which file to apply.
- **Instances that start together apply it once:** the one that applies it
  holds a Postgres advisory lock, and the others wait for it, then find it
  done.
- **The file only adds, from one release to the next:** tables, columns with
  a default or none, and indexes. An instance still on the last release keeps
  working while the next one rolls out, and a rollback to it does too.
- **Its role needs to create tables** in the database. It's the role that
  applied them, so it needs no other grant: see [The tables](#the-tables) for
  what a role that didn't needs.

## Files

A board's attachments live in its blob store, `blob`, and only their records
in the database. Every instance that serves the board must reach the same
store: a disk they all mount, as above, or an object store such as S3.

For tests, any object with `put` and `get` will do:

```ts
import { postgres, type BlobStore } from '@chroline/board/backend-postgres'

const files = new Map<string, { data: Uint8Array; contentType: string }>()
const blob: BlobStore = {
  put: async (key, data, contentType) => void files.set(key, { data, contentType }),
  get: async (key) => files.get(key) ?? null,
}
const backend = postgres({ blob })
```

- **Any object with `put` and `get` is a store,** `BlobStore` its type. With
  `uploadUrl` and `head` too, it takes files over 4 MB, up to 100 MB, which
  clients upload straight to the store; without, up to 4 MB.
- **Changing stores leaves the old one's files where they are.** The board
  reads each file from the store it has now.
