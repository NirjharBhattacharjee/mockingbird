import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, ownHome, setup } from "./workspace-setup.ts";

/** A graded still shows the grade's mask where the render puts it (#917). */

const [W, H] = [640, 360];

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("a masked grade's still", () => {
  ownHome();
  afterEach(cleanup);
  const run = (...args: string[]) => {
    const got = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (got.exitCode) throw new Error(got.stderr.toString());
    return got.stdout;
  };
  const grey = (f: string) => {
    const made = ["-f", "lavfi", "-i", `color=c=0x505050:s=${W}x${H}:r=30:d=4`];
    run(...made, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-qp", "4", "-f", "mp4", f);
  };
  const clip = { type: "clip", path: "../../footage/a.mp4", from: 0, to: 4 };
  const grade = (mask: object) => [{ name: "grade", exposure: 2, mask }];

  test("in the frame the clip's framing, moves and speed leave of it", async () => {
    const rect = (x: number, y: number, w: number, h: number) => ({ shape: "rect", x, y, w, h });
    const { base, video, r } = await setup({
      footage: grey,
      first: [
        { op: "add", ...clip },
        {
          op: "set",
          id: "c1",
          effects: grade(rect(0, 0, 0.5, 1)),
          zoom: 2,
          focus: { x: 0.75, y: 0.5 },
        },
        {
          ...{ op: "add", ...clip, speed: 2 },
          moves: [{ at: 1, zoom: 2, focus: { x: 0.25, y: 0.5 }, ease: "linear" }],
        },
        { op: "set", id: "c2", effects: grade(rect(0.25, 0.25, 0.5, 0.5)) },
      ],
    });
    const clips = (await video()).timelines[0]?.clips ?? [];
    expect(clips.map((c) => c.masked)).toEqual(["paused", "paused"]);

    /** The still of clip `i` at source time `t`, read at these places across its middle row. */
    const levels = async (i: number, t: number, xs: number[]) => {
      const url = new URL((clips[i]?.still ?? "").replace(/t=[^&]*/, `t=${t}`), base);
      url.searchParams.set("grade", JSON.stringify({ exposure: 2 }));
      url.searchParams.set("w", String(W));
      url.searchParams.set("token", r.token);
      const res = await fetch(url, { headers: { authorization: `Bearer ${r.token}` } });
      expect(res.status).toBe(200);
      const jpg = `${process.env.MOCKINGBIRD_HOME}/still-${i}.jpg`;
      await Bun.write(jpg, await res.arrayBuffer());
      const raw = run("-i", jpg, "-vf", "format=gray", "-f", "rawvideo", "-");
      return xs.map((x) => (raw[(H / 2) * W + Math.round(x * W)] as number) > 110);
    };
    // Half as wide as the source around 0.75, its left half graded: 0.5 to 0.75.
    expect(await levels(0, 1, [0.2, 0.45, 0.55, 0.7, 0.8, 0.95])).toEqual([
      false,
      false,
      true,
      true,
      false,
      false,
    ]);
    // Half a second into the move (source 1 s at 2x): 1.5x around 0.375, so 0.21 to 0.54.
    expect(await levels(1, 1, [0.12, 0.25, 0.5, 0.65])).toEqual([false, true, true, false]);
  }, 60_000);
});
