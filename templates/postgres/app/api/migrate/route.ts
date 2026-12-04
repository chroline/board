import { backend } from "@/lib/board";
import { challenge, isAdmin } from "@/lib/protection";

// The page's Migrate button: applies @chroline/board's schema.sql unless the database has this
// release's. Only for an admin, and only from the page itself.
export async function POST(request: Request): Promise<Response> {
  const host = request.headers.get("host");
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== host) return new Response("Migrate from this app's own page.", { status: 403 });
  if (!isAdmin(request)) return challenge();
  await backend.migrate();
  return Response.redirect(new URL("/", origin), 303);
}
