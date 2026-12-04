import { inspector } from "@chroline/board/inspect";
import { team } from "@/lib/board";
import { challenge, isAdmin } from "@/lib/protection";

// The board in your browser, at /board: the inspector `npx @chroline/board inspect` opens, served by
// this app. It reads and writes as the board's own code, under the name each person gives, so it
// answers only an admin (see lib/protection.ts).

// The page follows the board's events on a stream that stays open: the page reconnects when it ends.
export const maxDuration = 300;

const inspect = inspector({ board: team.as(null), basePath: "/board" });

async function handle(request: Request): Promise<Response> {
  if (!isAdmin(request)) return challenge();
  return inspect(request);
}

export const GET = handle, POST = handle, PATCH = handle, PUT = handle, DELETE = handle;
