import { createHash, timingSafeEqual } from "node:crypto";

/** `next dev` on your machine: the one place nothing needs to turn strangers away. */
const isLocal = () => process.env.NODE_ENV === "development";

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Whether a request may use the admin pages (the inspector and Migrate): under `next dev`, or with
 * HTTP Basic credentials that match BOARD_ADMIN_USER and BOARD_ADMIN_PASSWORD. With no password
 * set, no one may, outside development.
 */
export function isAdmin(request: Request): boolean {
  if (isLocal()) return true;
  const user = process.env.BOARD_ADMIN_USER ?? "admin";
  const password = process.env.BOARD_ADMIN_PASSWORD;
  if (!password) return false;
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Basic ")) return false;
  const sent = Buffer.from(header.slice("Basic ".length), "base64").toString("utf8");
  return timingSafeEqual(digest(sent), digest(`${user}:${password}`));
}

/** The answer to a request that isn't an admin's: the browser asks for the credentials. */
export function challenge(): Response {
  const configured = Boolean(process.env.BOARD_ADMIN_PASSWORD) || isLocal();
  return new Response(configured ? "Sign in with the board's admin credentials." : "Set BOARD_ADMIN_PASSWORD to use this page.", {
    status: 401,
    headers: { "www-authenticate": 'Basic realm="board", charset="UTF-8"', "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}
