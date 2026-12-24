// What happens, and when, as a draft's ffmpeg is cancelled on Windows (#1039).
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancellable, spawn } from "./packages/motion/src/children.ts";
const [mode, secs] = [process.argv[2] ?? "mid", Number(process.argv[3] ?? 70)];
const dir = mkdtempSync(join(tmpdir(), "mb-probe-"));
const src = join(dir, "big.mp4");
Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1440x2560:rate=30", "-t", "20", "-pix_fmt", "yuv420p", "-preset", "ultrafast", src]);
console.log("ffmpeg is", Bun.which("ffmpeg"), statSync(Bun.which("ffmpeg")!).size, "bytes");
const args = (out: string) => ["ffmpeg", "-nostdin", "-y", "-loglevel", "error", "-hwaccel", "auto", "-ss", "0", "-t", "20", "-i", src, "-map", "0:v:0", "-vf", "scale=720:-2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-g", "15", "-pix_fmt", "yuv420p", out];
const running = () => Bun.spawnSync(["powershell", "-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"name='ffmpeg.exe'\" | ForEach-Object { \"$($_.ProcessId)<$($_.ParentProcessId) $($_.ExecutablePath)\" }"]).stdout.toString().trim().split(/\r?\n/).join(" | ");
const end = Date.now() + secs * 1000;
let n = 0, left = 0;
while (Date.now() < end) {
  n++;
  const out = join(dir, `p${n}.tmp.mp4`), stop = new AbortController(), marks: string[] = [];
  let t0 = 0; const mark = (m: string) => marks.push(`${Math.round(performance.now() - t0)} ${m}`);
  (globalThis as any).__mark = mark;
  let pid = 0;
  const other = mode === "two" ? cancellable(new AbortController().signal, async () => { const o = join(dir, `k${n}.mp4`); await spawn(args(o), { stderr: "pipe" }).exited; rmSync(o, { force: true }); }) : undefined;
  const call = cancellable(stop.signal, async () => {
    const proc = spawn(args(out), { stderr: "pipe" }); pid = proc.pid;
    await proc.exited; mark("exited");
    await new Response(proc.stderr).text(); mark("stderr closed");
    let first = "";
    for (;;) {
      try { rmSync(out, { force: true }); mark(first ? "deleted" : "deleted at once"); break; }
      catch (e) { if (!first) { first = (e as any).code; mark(`delete failed ${first}`); } if (performance.now() - t0 > 15000) { mark("gave up"); break; } await Bun.sleep(5); }
    }
    if (first) left++;
  });
  if (mode === "early") await Bun.sleep(Math.random() * 500);
  else { const w = Date.now() + 20000; while (!existsSync(out) && Date.now() < w) await Bun.sleep(5); if (mode === "mid") await Bun.sleep(Math.random() * 300); }
  const tree = n <= 2 ? running() : "";
  const had = existsSync(out);
  t0 = performance.now(); stop.abort();
  await call;
  await Bun.sleep(300);
  const back = existsSync(out); // an ffmpeg that got away writes it again
  if (back) mark(`THE FILE IS BACK, ${running()}`);
  console.log(`${n} pid ${pid} file ${had ? "there" : "not yet"}: ${marks.join(", ")}${tree && `\n   before: ${tree}`}`);
  await other;
  if (back) try { rmSync(out, { force: true }); } catch {}
}
console.log(`RESULT ${mode}: ${left} of ${n} deletes failed at first`);
