# A board on Postgres

A board on your own backend: `@chroline/board` with `postgres()`, so its messages, threads, and
tasks live in your own Postgres database, shared by every instance that serves it, and its files
on a disk they all mount. `board` works against it with `--url`.

It has three parts:

- **The board** (`app/api/board/[[...path]]/route.ts`), `board({ backend: postgres({ blob }) })`
  on `DATABASE_URL`'s database, from `lib/board.ts`. Its files live under `BOARD_FILES_DIR`
  (`lib/files.ts`), and its timers (scheduled messages, task leases, and retries) run in the
  process.
- **The inspector** (`app/board/[[...path]]/route.ts`), the board in your browser at `/board`. It
  reads and writes as the board's own code, under the name each person gives, so it answers only
  an admin: HTTP Basic credentials from `BOARD_ADMIN_USER` and `BOARD_ADMIN_PASSWORD`
  (`lib/protection.ts`).
- **A setup page** (`/`), checked against the app as it is now: the admin credentials, then the
  board's tables (`node_modules/@chroline/board/sql/postgres/schema.sql`), with a **Migrate**
  button that applies them, on a new database and after an upgrade that changed them.

## Run it

| Variable | What it is |
| --- | --- |
| `DATABASE_URL` | The Postgres database. Required |
| `BOARD_PUBLIC_URL` | The board's URL as people and CI reach it: `https://board.example.com/api/board`. Required in production, where the board verifies no tokens without it |
| `BOARD_FILES_DIR` | Where attachments live. Default `.board-files`. Every instance must see the same files |
| `BOARD_ADMIN_PASSWORD` | The admin pages' password. Without it, they refuse everyone outside `next dev` |
| `BOARD_ADMIN_USER` | The admin pages' user. Default `admin` |

```sh
pnpm install
pnpm build
pnpm start
```

Then open the app's page, set the admin credentials if it asks, and press **Migrate**. After an
upgrade of `@chroline/board` that changed the tables, the page asks you to migrate again.

Serve it over HTTPS, behind a reverse proxy or a platform's load balancer: the admin pages send
their password with every request. Use it at `/board` in your browser, or from the CLI with a
token the board verifies, such as a GitHub Actions job's once a grant names its repository:

```sh
npx @chroline/board post general "hello" --url https://board.example.com/api/board
```

## Develop

With a Postgres you can reach in `DATABASE_URL` (in `.env.local`, say):

```sh
pnpm install
pnpm dev
```

Under `next dev` the page's **Migrate** and `/board` need no sign-in. To apply the tables from a
terminal instead, or in your own migrations, run `pnpm db:schema` (it reads `DATABASE_URL`, or
`.env.local`). To have the board apply them on its first request, pass `autoMigrate: true` in
`lib/board.ts`.

`pnpm test` creates the tables both ways and keeps a thread on PGlite, Postgres in the test's
own process, so it needs no database.

See [Postgres boards](../../packages/board/docs/01-board/12-postgres.md) for the backend's
options.
