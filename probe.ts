// What happens, and when, as a draft's ffmpeg is cancelled on Windows (#1039).
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancellable, spawn } from "./packages/motion/src/children.ts";
const secs = Number(process.argv[3] ?? 70);
const dir = mkdtempSync(join(tmpdir(), "mb-probe-"));
const src = join(dir, "big.mp4");
Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1440x2560:rate=30", "-t", "20", "-pix_fmt", "yuv420p", "-preset", "ultrafast", src]);
console.log("ffmpeg is", Bun.which("ffmpeg"), statSync(Bun.which("ffmpeg")!).size, "bytes");
const args = (out: string) => ["ffmpeg", "-nostdin", "-y", "-loglevel", "error", "-hwaccel", "auto", "-ss", "0", "-t", "20", "-i", src, "-map", "0:v:0", "-vf", "scale=720:-2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-g", "15", "-pix_fmt", "yuv420p", out];
const running = () => Bun.spawnSync(["powershell", "-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"name='ffmpeg.exe'\" | ForEach-Object { \"$($_.ProcessId)<$($_.ParentProcessId) $($_.ExecutablePath)\" }"]).stdout.toString().trim().split(/\r?\n/).join(" | ");
const busy = Number(process.argv[4] ?? 2); // drafts beside the cancelled one
const end = Date.now() + secs * 1000;
const count = { now: [0, 0], waits: [0, 0] } as Record<string, [number, number]>;
let n = 0;
while (Date.now() < end) {
  const way = n++ % 2 ? "waits" : "now";
  const out = join(dir, `p${n}.tmp.mp4`), stop = new AbortController(), rest = new AbortController(), marks: string[] = [];
  let t0 = 0, killed: (() => void) | undefined; const gone = new Promise<void>((r) => { killed = r; });
  const mark = (m: string) => { marks.push(`${Math.round(performance.now() - t0)} ${m}`); if (m.startsWith("taskkill")) killed?.(); };
  const files = Array.from({ length: busy }, (_, i) => join(dir, `k${n}-${i}.mp4`));
  const others = files.map((o) => cancellable(rest.signal, async () => { const p = spawn(args(o), { stderr: "pipe" }); await p.exited; await new Response(p.stderr).text(); }));
  let pid = 0;
  const call = cancellable(stop.signal, async () => {
    const proc = spawn(args(out), { stderr: "pipe" }); pid = proc.pid;
    await proc.exited; mark("exited");
    if (way === "waits") { await gone; }
    else { await new Response(proc.stderr).text(); mark("stderr closed"); }
    count[way]![1]++;
    let first = "";
    for (;;) {
      try { rmSync(out, { force: true }); mark(first ? "deleted" : "deleted at once"); break; }
      catch (e) { if (!first) { first = (e as any).code; count[way]![0]++; mark(`delete failed ${first}`); } if (performance.now() - t0 > 15000) { mark("gave up"); break; } await Bun.sleep(5); }
    }
  });
  const w = Date.now() + 20000; while (!(existsSync(out) && files.every((f) => existsSync(f))) && Date.now() < w) await Bun.sleep(5);
  if (n % 4 > 1) await Bun.sleep(Math.random() * 400);
  (globalThis as any).__mark = mark; t0 = performance.now(); stop.abort();
  await call; await Bun.sleep(150);
  const back = existsSync(out);
  if (back) mark(`THE FILE IS THERE AGAIN: ${running()}`);
  const line = marks.join(", ");
  if (n <= 4 || /failed|AGAIN|exit [^0]/.test(line)) console.log(`${n} ${way} pid ${pid}: ${line}`);
  (globalThis as any).__mark = undefined; rest.abort(); await Promise.all(others);
  await Bun.sleep(300); for (const f of [...files, out]) try { rmSync(f, { force: true }); } catch {}
}
console.log(`RESULT ${busy} beside: deleted at once ${count.now![1] - count.now![0]} of ${count.now![1]} when not waiting, ${count.waits![1] - count.waits![0]} of ${count.waits![1]} after taskkill`);
