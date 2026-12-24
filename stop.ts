// How long a cancelled call takes to end, and what's left running: bun stop.ts <checkout> <n>
const [root, n] = [process.argv[2]!, Number(process.argv[3] ?? 40)];
const { spawn, cancellable } = await import(`${root}/packages/motion/src/children.ts`);
import { mkdtempSync, rmSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "stop-")); const ms: number[] = []; const pids: number[] = [];
for (let i = 0; i < n; i++) {
  const c = new AbortController(); const out = join(dir, `${i}.mp4`);
  const call = cancellable(c.signal, async () => { const p = spawn(["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=600", "-preset", "ultrafast", out], { stderr: "pipe" }); pids.push(p.pid); await p.exited; await new Response(p.stderr).text(); rmSync(out, { force: true }); });
  await Bun.sleep(150 + Math.random() * 100); const t = performance.now(); c.abort(); await call; ms.push(performance.now() - t);
}
const live = pids.filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } });
ms.sort((a, b) => a - b); rmSync(dir, { recursive: true, force: true });
console.log(`RESULT stop ${process.platform} n=${n} median ${ms[n >> 1]!.toFixed(1)} ms, slowest ${ms[n - 1]!.toFixed(1)} ms, still running ${live.length}`);
