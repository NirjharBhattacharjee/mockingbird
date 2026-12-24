import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A write the disk refuses part way through an upload (#858). A limit on the size
 * of a file stands in for a full disk: the write fails the same way, and no disk
 * has to be filled. In a process of its own, since the bug ended the process.
 * Windows has no such limit.
 */
test.skipIf(process.platform === "win32")(
  "a write that fails during an upload is an error, not the end of the engine",
  async () => {
    const home = mkdtempSync(join(tmpdir(), "mb-full-"));
    try {
      const code = `
        const { upload } = await import(${JSON.stringify(join(import.meta.dir, "../src/workspace/upload.ts"))});
        const url = new URL("http://127.0.0.1/api/uploads?name=big.mp4");
        // Sent in pieces with a wait between, as a browser's arrive.
        const body = new ReadableStream({
          async pull(c) {
            await Bun.sleep(1);
            if (++this.n > 64) c.close();
            else c.enqueue(new Uint8Array(256 * 1024));
          },
          n: 0,
        });
        const req = new Request(url, { method: "POST", body });
        const said = await upload(${JSON.stringify(home)}, req, url).then(() => "saved", (e) => e.code);
        await Bun.sleep(50);
        console.log("alive", said);
      `;
      // 4096 blocks of 512 bytes or 1 KB, by the shell: 2 or 4 MB of the 16 MB sent.
      const run = Bun.spawn(
        ["sh", "-c", `trap '' XFSZ; ulimit -f 4096; exec "$0" -e "$1"`, process.execPath, code],
        { stdout: "pipe", stderr: "pipe" },
      );
      const [out, err] = await Promise.all([
        new Response(run.stdout).text(),
        new Response(run.stderr).text(),
      ]);
      expect([out.trim(), err, await run.exited]).toEqual(["alive EFBIG", "", 0]);
      expect(readdirSync(join(home, "uploads"))).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  },
);
