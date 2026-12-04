import { board } from "@chroline/board";
import { postgres } from "@chroline/board/backend-postgres";
import { diskFiles } from "@/lib/files";

// The board's log and tables in DATABASE_URL's database (or POSTGRES_URL's), and its files under
// BOARD_FILES_DIR. Its timers (scheduled messages, task leases, retries) run in this process.
export const backend = postgres({ blob: diskFiles(process.env.BOARD_FILES_DIR ?? ".board-files") });

// BOARD_PUBLIC_URL is the URL people and CI reach the board at, which every token's audience
// must equal: https://board.example.com/api/board. In development the board infers it.
export const team = board({
  backend,
  ...(process.env.BOARD_PUBLIC_URL ? { url: process.env.BOARD_PUBLIC_URL } : {}),
});
