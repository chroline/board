import { board } from "@vercel/board";
import { postgres } from "@vercel/board/backend-postgres";

// The board's log and tables in DATABASE_URL's database (or POSTGRES_URL's).
// This fork has no Vercel Blob store and no Vercel Queues. Pass your own blob
// and scheduler to postgres() if the board should keep files or run timers
// off this process. Without a scheduler, timers run in this process.
export const backend = postgres();

export const team = board({ backend });
