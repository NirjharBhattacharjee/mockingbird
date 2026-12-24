import { expect, test } from "bun:test";
import { lockPermissions } from "../src/permissions.ts";

test("only full screen is allowed", () => {
  let request: (wc: unknown, permission: string, done: (ok: boolean) => void) => void = () => {};
  let check: (...args: unknown[]) => boolean = () => true;
  lockPermissions({
    setPermissionRequestHandler: (handler: typeof request) => (request = handler),
    setPermissionCheckHandler: (handler: typeof check) => (check = handler),
  } as never);
  const ask = (permission: string) => {
    let answer: boolean | undefined;
    request(null, permission, (ok) => (answer = ok));
    return answer;
  };
  expect(ask("fullscreen")).toBe(true);
  for (const other of [
    "media",
    "geolocation",
    "notifications",
    "clipboard-read",
    "display-capture",
  ]) {
    expect(ask(other)).toBe(false);
  }
  expect(check(null, "media")).toBe(false);
});
