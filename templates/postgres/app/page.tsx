import { headers } from "next/headers";
import type { ReactNode } from "react";
import { backend } from "@/lib/board";

// Every load checks the app and its database as they are now.
export const dynamic = "force-dynamic";

type Tables = { applied: number | null; current: number } | Error;

export default async function Page(): Promise<ReactNode> {
  const host = (await headers()).get("host") ?? "localhost:3000";
  const local = host.startsWith("localhost") || host.startsWith("127.");
  const url = process.env.BOARD_PUBLIC_URL ?? `${local ? "http" : "https"}://${host}/api/board`;
  const tables = await backend.tables().catch((error: unknown): Tables => (error instanceof Error ? error : new Error(String(error))));
  const development = process.env.NODE_ENV === "development";
  const guarded = development || Boolean(process.env.BOARD_ADMIN_PASSWORD);
  // A version only goes up: a database ahead of this app is a later release's, which this one uses as it is.
  const ready = !(tables instanceof Error) && tables.applied !== null && tables.applied >= tables.current;

  return (
    <main>
      <h1>A board on Postgres</h1>
      <p>
        This app serves a board at <code>{url}</code>, kept in your Postgres database.
      </p>

      <h2>1. Admin credentials {guarded ? "✓" : ""}</h2>
      {development ? (
        <p>Under <code>next dev</code>, the admin pages need no sign-in.</p>
      ) : guarded ? (
        <p>The inspector and Migrate ask for <code>BOARD_ADMIN_USER</code> and <code>BOARD_ADMIN_PASSWORD</code>.</p>
      ) : (
        <p>
          Set <code>BOARD_ADMIN_PASSWORD</code> (and optionally <code>BOARD_ADMIN_USER</code>, <code>admin</code> by default), then
          restart. Until then the inspector and Migrate refuse everyone.
        </p>
      )}

      <h2>2. The board&apos;s tables {ready ? "✓" : ""}</h2>
      {tables instanceof Error ? (
        <p>Couldn&apos;t reach the database: {tables.message}. Set <code>DATABASE_URL</code> to a Postgres database.</p>
      ) : ready ? (
        <p>
          {tables.applied === tables.current
            ? "The database has this release's tables."
            : "The database has a later release's tables, which this app uses as they are."}
        </p>
      ) : (
        <>
          <p>{tables.applied === null ? "The database has none of the board's tables yet." : "The database has an older release's tables."}</p>
          <form method="post" action="/api/migrate">
            <button type="submit" disabled={!guarded}>
              Migrate
            </button>
          </form>
          {guarded ? null : <p>Migrate works once step 1 is done.</p>}
        </>
      )}

      {guarded && ready ? (
        <>
          <h2>Use it</h2>
          <p>
            Open it in your browser at <a href="/board">/board</a>. To let a GitHub Actions workflow post, grant its
            repository in the inspector&apos;s settings, then from the workflow:
          </p>
          <pre>{`npx @chroline/board post general "hello" --url ${url}`}</pre>
        </>
      ) : null}
    </main>
  );
}
