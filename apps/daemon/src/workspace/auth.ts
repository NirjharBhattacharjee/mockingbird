import { timingSafeEqual } from "node:crypto";

/**
 * Who may talk to the workspace's server (SECURITY_PRIVACY.md, "The
 * workspace"). Loopback isn't private: another user of this computer, or a
 * web page open in a browser on it, can reach 127.0.0.1. So every request
 * carries the token, and the checks below stop a page on another site from
 * using a browser that already has it.
 */

/** A response with one plain sentence, for refusals the page never draws itself. */
export const plain = (status: number, text: string) =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

/**
 * What a page with an old link, or none, is told (#414). A token is made new
 * each start and never kept, so a page from before a restart can't be let in:
 * the user opens the link this start printed.
 */
export const REOPEN =
  "Open the workspace from the link mockingbird workspace printed when it last started. If it isn't running, run mockingbird workspace again.";

/** The names this server answers to. Anything else is a page on another site that pointed its own name here. */
export const hostsFor = (port: number) => new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

function same(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Cookies ignore the port, so two workspaces on one computer would
 * overwrite each other's under one name. The port keeps them apart.
 */
const cookieName = (port: number) => `mockingbird_${port}`;

function given(req: Request, port: number): string {
  const bearer = req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (bearer) return bearer;
  const cookie = req.headers.get("cookie") ?? "";
  const name = cookieName(port);
  for (const part of cookie.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return "";
}

/**
 * Lets a request in, or answers it. A page opened from the link carries
 * `?token=`: it gets the cookie and is sent on to the same address without
 * the token, so the token doesn't stay in the address bar or the history.
 */
export function admit(req: Request, url: URL, token: string, port: number): Response | undefined {
  const inLink = url.searchParams.get("token");
  if (inLink !== null && req.method === "GET" && !url.pathname.startsWith("/api/")) {
    if (!same(inLink, token)) return plain(403, REOPEN);
    url.searchParams.delete("token");
    return new Response(null, {
      status: 302,
      headers: {
        location: url.pathname + url.search,
        "set-cookie": `${cookieName(port)}=${token}; HttpOnly; SameSite=Strict; Path=/`,
      },
    });
  }
  if (same(given(req, port), token)) return;
  return plain(403, REOPEN);
}

/**
 * A browser names the page a request came from in `Origin`. One that isn't
 * this server's own page is another site using the browser's cookie.
 */
export function ownOrigin(req: Request, host: string): Response | undefined {
  const origin = req.headers.get("origin");
  if (origin !== null && origin !== `http://${host}`) {
    return plain(403, "Only the workspace's own page can do that.");
  }
}

/**
 * A change must say it's JSON, which a form on another site can't send
 * without the browser asking this server first. Uploads are the raw bytes.
 */
export function changeType(req: Request, url: URL): Response | undefined {
  const type = req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  const wanted = url.pathname === "/api/uploads" ? "application/octet-stream" : "application/json";
  if (type !== wanted) return plain(415, `Send this as ${wanted}.`);
}

/** Headers on every answer: nothing cached, nothing sniffed, nothing loaded from anywhere else. */
export function harden(res: Response, host: string): Response {
  const h = res.headers;
  h.set("cache-control", "no-store");
  h.set("x-content-type-options", "nosniff");
  h.set("referrer-policy", "no-referrer");
  h.set(
    "content-security-policy",
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob:",
      "font-src 'self' data:",
      `connect-src 'self' ws://${host}`,
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
  );
  return res;
}
