import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FONT_FILES } from "../src/install/fonts.ts";
import { FFMPEG_NEEDS } from "../src/install/probes.ts";
import { setup } from "../src/setup.ts";

test("with no pinned Chrome (linux-arm64), setup asks before downloading the fonts alone (#293)", async () => {
  const go = async (yes: boolean) => {
    const h = mkdtempSync(join(tmpdir(), "mb-setup-"));
    const mb = join(h, ".mockingbird");
    const asked: string[] = [];
    const logs: string[] = [];
    let pulled = false;
    await setup([], {
      home: h,
      mbHome: mb,
      env: {},
      platform: "linux",
      arch: "arm64",
      which: (n) => `/usr/bin/${n}`,
      run: () => ({
        code: 0,
        out: [...FFMPEG_NEEDS.encoders, ...FFMPEG_NEEDS.filters]
          .map((n) => ` V..... ${n}  something`)
          .join("\n"),
      }),
      ask: (q) => {
        asked.push(q);
        return yes && q.includes("fonts");
      },
      pullChrome: async () => {
        pulled = true;
        mkdirSync(join(mb, "fonts"), { recursive: true });
        for (const f of FONT_FILES) writeFileSync(join(mb, "fonts", f.file), "");
        // As pullChrome does with no pin, though the fonts arrived.
        return 1;
      },
      log: (m) => logs.push(m),
    });
    return { asked, pulled, out: logs.join("\n") };
  };
  const yes = await go(true);
  expect(yes.asked).toContain(
    "Download the fonts that captions and motion graphics use (about 60 MB), from raw.githubusercontent.com? [Y/n]",
  );
  expect(yes.pulled).toBe(true);
  expect(yes.out).not.toContain("didn't download");
  const no = await go(false);
  expect(no.pulled).toBe(false);
  expect(no.out).toContain("Skipped the fonts");
});
