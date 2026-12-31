import { expect, test } from "bun:test";
import { keepOutOfDumps } from "../src/nodump.ts";

function fake(platform: NodeJS.Platform, pid: number) {
  const ran: string[][] = [];
  let navigated: (() => void) | undefined;
  const web = {
    on: (_: string, f: () => void) => {
      navigated = f;
    },
    getOSProcessId: () => pid,
  };
  keepOutOfDumps(web as never, platform, ((file: string, args: string[]) => {
    ran.push([file, ...args]);
  }) as never);
  return { ran, navigate: () => navigated?.() };
}

test("on Linux each page's process is kept out of core dumps", () => {
  const f = fake("linux", 42);
  f.navigate();
  f.navigate();
  const limit = ["prlimit", "--pid", "42", "--core=1:1"];
  expect(f.ran).toEqual([limit, limit]);
});

test("other systems, and a page with no process, are left alone", () => {
  for (const f of [fake("darwin", 42), fake("win32", 42), fake("linux", 0)]) {
    f.navigate();
    expect(f.ran).toEqual([]);
  }
});
