import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probe } from "../../apps/daemon/src/inspect/probe.ts";
import { fetched } from "./index.ts";
import { ffmpeg } from "./versions.ts";

const dir = mkdtempSync(join(tmpdir(), "eval-fetched-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  "a clip waits when it's told 429, and one without frames is never kept",
  async () => {
    const source = join(dir, "source.mkv");
    await ffmpeg([
      ...["-f", "lavfi", "-i", "testsrc2=s=640x360:d=20:r=25", "-c:v", "libx264", "-g", "25"],
      source,
    ]);
    const whole = await Bun.file(source).bytes();
    let asked = 0;
    // As Commons does it: every request after the first is told to come back in a second, once.
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(q) {
        const bytes = q.url.endsWith("/whole") ? whole : whole.subarray(0, 1500);
        if (q.url.endsWith("/whole") && ++asked % 2 === 0)
          return new Response("Too many requests", {
            status: 429,
            headers: { "Retry-After": "1" },
          });
        const from = Number(q.headers.get("range")?.match(/\d+/)?.[0] ?? 0);
        return new Response(bytes.slice(from), {
          status: 206,
          headers: { "Content-Range": `bytes ${from}-${bytes.length - 1}/${bytes.length}` },
        });
      },
    });
    const get = (name: string) =>
      fetched({ id: "1", test: "", seconds: 20, file: "" }, 0.5, join(dir, `${name}.mkv`), [
        `${server.url}${name}`,
      ]);
    expect((await probe((await get("whole")) as string)).seconds).toBeGreaterThan(2.5);
    expect(asked).toBeGreaterThan(1);
    expect(get("head")).rejects.toThrow("Commons wants a break");
    await get("head").catch(() => {});
    expect(existsSync(join(dir, "head.mkv"))).toBe(false);
  },
  60_000,
);
