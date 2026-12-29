import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderProject } from "../src/render/project.ts";
import { colorRead, footageIn, hexes, type Rgb } from "./colour-read-setup.ts";

setDefaultTimeout(120_000);

/**
 * Whether a place given off a still is the same place everywhere: in the still, in the finished
 * video, in what's measured and in the crop that comes back. The footage is 144 tiles, no two of
 * a colour, so a place a tile out is a colour out.
 */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("pointing at a still (integration)", () => {
  const f = footageIn("mb-read-point-");
  afterAll(f.done);
  const SPOTS: [number, number][] = [
    ...([
      [0.08, 0.06],
      [0.31, 0.17],
      [0.52, 0.29],
      [0.77, 0.38],
      [0.93, 0.47],
    ] as [number, number][]),
    ...([
      [0.12, 0.58],
      [0.37, 0.69],
      [0.61, 0.81],
      [0.86, 0.94],
    ] as [number, number][]),
  ];
  const off = (a: Rgb, b: Rgb) => Math.max(...a.map((v, i) => Math.abs(v - (b[i] as number))));
  let [tiles, barred, photo] = ["", "", ""];
  beforeAll(() => {
    // 16 across and 9 down, from a cube of colours well inside the range, shuffled.
    const raw = new Uint8Array(1280 * 720 * 3);
    for (let y = 0; y < 720; y++)
      for (let x = 0; x < 1280; x++) {
        const n = ((Math.floor(y / 80) * 16 + Math.floor(x / 80)) * 89) % 144;
        const c = [n % 6, Math.floor(n / 6) % 6, Math.floor(n / 36)];
        raw.set(
          [60 + 26 * (c[0] ?? 0), 60 + 26 * (c[1] ?? 0), 70 + 38 * (c[2] ?? 0)],
          (y * 1280 + x) * 3,
        );
      }
    const file = join(f.dir, "tiles.rgb");
    writeFileSync(file, raw);
    const png = join(f.dir, "tiles.png");
    f.ffmpeg(...["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "1280x720", "-i", file, png]);
    const looped = (name: string, vf: string) => {
      const out = join(f.dir, name);
      const to709 = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p";
      const tags = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
      f.ffmpeg(
        ...["-loop", "1", "-framerate", "25", "-t", "2", "-i", png, "-vf", `${vf},${to709}`],
        ...["-c:v", "libx264", "-preset", "ultrafast", "-crf", "6", ...tags, out],
      );
      return out;
    };
    tiles = looped("tiles.mp4", "null");
    barred = looped("barred.mp4", "scale=960:540,pad=1280:720:160:90");
    // As every photo is: BT.601, whole range.
    photo = join(f.dir, "photo.jpg");
    f.ffmpeg("-i", png, "-pix_fmt", "yuvj444p", "-q:v", "1", photo);
  });

  /** Points at every spot of `clip`, and holds each reading to the still, the crop and `video`'s pixels at the same place. */
  const check = async (
    project: string,
    clip: string,
    [w, h]: [number, number],
    video: {
      file: string;
      at?: number;
      to: (x: number, y: number) => [number, number];
      side: number;
    },
  ) => {
    const still = (await colorRead({ project, clips: [clip] })).shown[0]?.file as string;
    const things = SPOTS.map(([x, y], i) => ({ name: `spot ${i}`, clip, x, y }));
    const r = await colorRead({ project, things });
    const read = hexes(r.text);
    const crops = r.shown[0]?.file as string;
    expect(read).toHaveLength(SPOTS.length);
    let clean = 0;
    for (const [i, { now, doubt }] of read.entries()) {
      // On the line between two tiles the middle colour is either's.
      if (doubt) continue;
      clean++;
      const [x, y] = SPOTS[i] as [number, number];
      const where = `${clip} at ${x} ${y}`;
      const own = f.colourAt(still, x * w, y * h, 10);
      expect({ where, still: off(now, own) < 6 }).toEqual({ where, still: true });
      const [X, Y] = video.to(x, y);
      const seen = f.colourAt(video.file, X, Y, video.side, video.at);
      expect({ where, now, seen, video: off(now, seen) < 7 }).toEqual({
        where,
        now,
        seen,
        video: true,
      });
      const [col, row] = [i % 3, Math.floor(i / 3)];
      // A crop is a fifth of the still's width, held inside it, so near an edge the square is off its middle.
      const [side, k] = [w / 5, (384 * 5) / w];
      const held = (v: number, of: number) => v - Math.min(of - side, Math.max(0, v - side / 2));
      const [cx, cy] = [held(x * w, w) * k, held(y * h, h) * k];
      const crop = f.colourAt(crops, 12 + col * 396 + cx, 12 + row * 396 + cy, 16);
      expect({ where, crop: off(now, crop) < 6 }).toEqual({ where, crop: true });
    }
    expect(clean).toBeGreaterThanOrEqual(5);
    return r;
  };

  test("on reframed, barred, tall, photo and graded clips it's what the finished video has there", async () => {
    const lut = join(f.dir, "swap.cube");
    const swap = [0, 1].flatMap((b) =>
      [0, 1].flatMap((g) => [0, 1].map((r) => [g * 0.8 + 0.1, r, b])),
    );
    writeFileSync(lut, `LUT_3D_SIZE 2\n${swap.map((v) => v.join(" ")).join("\n")}\n`);
    const window = { shape: "ellipse", x: 0.2, y: 0.3, w: 0.6, h: 0.5, feather: 0.05 };
    const project = f.project(
      "tall",
      [
        { path: tiles, focus: { x: 0.8, y: 0.3 }, zoom: 1.4 },
        { path: barred, focus: { x: 0.4, y: 0.5 } },
        { path: tiles },
        {
          path: tiles,
          effects: [{ name: "color", contrast: 1.2, saturation: 0.7 }],
        },
        { path: tiles, focus: { x: 0.1, y: 0.5 }, effects: [{ name: "lut", file: lut }] },
        {
          path: tiles,
          effects: [
            { name: "grade", exposure: 0.2, temperature: 25, vignette: -0.5 },
            { name: "grade", exposure: -0.6, mask: window },
          ],
        },
        { path: tiles },
      ],
      {
        size: "720x1280",
        inserts: [
          { id: "photo", path: photo, clip: "c3", from: 0, to: 2 },
          {
            id: "i1",
            path: tiles,
            clip: "c7",
            from: 0,
            to: 2,
            box: { x: 0.1, y: 0.2, w: 0.8, h: 0.3 },
          },
        ],
      },
    );
    const file = join(f.dir, "tall.mp4");
    await renderProject(project, () => {}, file);
    const whole = (at: number) => ({
      ...{ file, at, side: 10 },
      to: (x: number, y: number): [number, number] => [x * 720, y * 1280],
    });
    // At once: each has its own clip, and they share nothing but the file.
    const replies = await Promise.all(
      ["c1", "c2", "photo", "c4", "c5", "c6"].map((id, i) =>
        check(project, id, [720, 1280], whole(2 * i + 1)),
      ),
    );
    // Something was done to the last three, so now isn't what the camera made.
    for (const [i, r] of replies.entries()) {
      const moved = hexes(r.text).some((h) => off(h.camera, h.now) > 12);
      expect(moved).toBe(i > 2);
    }
    // An insert in a box: its own picture is pointed at, wherever the box is.
    const [w, h] = [1280, Math.round((1280 * 384) / 576 / 2) * 2];
    await check(project, "i1", [w, h], {
      ...{ file, at: 13, side: 6 },
      to: (x, y) => [(0.1 + 0.8 * x) * 720, (0.2 + 0.3 * y) * 1280],
    });
  });

  test("in a split and fitted whole, the still is the whole picture, and so is the place", async () => {
    const source = {
      ...{ file: tiles, at: 1, side: 10 },
      to: (x: number, y: number): [number, number] => [x * 1280, y * 720],
    };
    const split = f.project("split", [{ path: tiles }], {
      split: { top: { x: 0, y: 0, w: 0.5, h: 0.5 }, bottom: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } },
    });
    const fitted = f.project("fitted", [{ path: tiles, fit: "contain" }], { size: "720x1280" });
    await Promise.all([split, fitted].map((p) => check(p, "c1", [1280, 720], source)));
  });

  test("another moment is that moment's picture, and one outside the clip is refused", async () => {
    const two = f.film(
      "two.mp4",
      "color=c=0x406080:s=640x360",
      "drawbox=c=0x907050:t=fill:enable='gte(t,1)'",
    );
    const project = f.project("two", [{ path: two, from: 0.2, to: 1.8 }]);
    const thing = { name: "wall", clip: "c1", x: 0.5, y: 0.5 };
    const { text } = await colorRead({
      project,
      things: [
        { ...thing, at: 0.5 },
        { ...thing, name: "later", at: 1.5 },
      ],
    });
    const [a, b] = hexes(text);
    // The clip's own pixels: ffmpeg makes them a few steps off the colour it's asked for, by version.
    const [blue, brown] = [0.5, 1.5].map((at) => f.colourAt(two, 320, 180, 10, at)) as [Rgb, Rgb];
    expect(off(blue, brown)).toBeGreaterThan(40);
    expect(off(a?.now as Rgb, blue)).toBeLessThan(4);
    expect(off(b?.now as Rgb, brown)).toBeLessThan(4);
    expect(colorRead({ project, things: [{ ...thing, at: 1.9 }] })).rejects.toThrow(
      "things[0].at is 1.9, and c1 shows 0.2 to 1.8 s of its file.",
    );
    // No frame starts at a file's end: its last one is still on screen.
    const whole = f.project("whole", [{ path: two }]);
    const [end] = hexes((await colorRead({ project: whole, things: [{ ...thing, at: 2 }] })).text);
    expect(off(end?.now as Rgb, brown)).toBeLessThan(4);
  });

  test("a file written again since is read again, and a kept still isn't shown for it", async () => {
    for (const [i, hex] of ["406080", "907050"].entries()) {
      const path = f.film("again.mp4", `color=c=0x${hex}:s=640x360`);
      // `colourAt` keeps a picture by its file and moment, so the second film is asked for at another.
      const c = f.colourAt(path, 320, 180, 10, i);
      const project = f.project("again", [{ path }]);
      const { shown } = await colorRead({ project });
      const things = [{ name: "wall", clip: "c1", x: 0.5, y: 0.5 }];
      const [read] = hexes((await colorRead({ project, things })).text);
      for (const { file } of shown) {
        const { w, h } = f.frame(file);
        expect(off(f.colourAt(file, w / 2, h / 2, 10), c)).toBeLessThan(6);
      }
      expect(off(read?.camera as Rgb, c)).toBeLessThan(4);
    }
  });

  test("a punch-in on a plain picture has a still of its own, and its places are that still's", async () => {
    // Nothing but a small box tells the two framings apart.
    const box = "drawbox=x=440:y=170:w=20:h=20:c=0xA03030:t=fill";
    const path = f.film("plain.mp4", "color=c=0x808080:s=640x360", box);
    const project = f.project("punched", [{ path }, { path, zoom: 1.3 }], { size: "640x360" });
    const { shown } = await colorRead({ project });
    const stills = shown.slice(1);
    expect(stills.map((s) => s.label.match(/clip \w+/)?.[0])).toEqual(["clip c1", "clip c2"]);
    const [x, y] = [450 / 640, 0.5];
    const places = [x, 0.5 + 1.3 * (x - 0.5)];
    const things = places.map((x, i) => ({ name: "box", clip: `c${i + 1}`, x, y }));
    const read = hexes((await colorRead({ project, things })).text);
    const red = f.colourAt(path, 450, 180, 10);
    expect(off(red, f.colourAt(path, 100, 180, 10))).toBeGreaterThan(40);
    for (const [i, place] of places.entries()) {
      const own = f.colourAt(stills[i]?.file as string, place * 1280, y * 720, 10);
      for (const c of [own, read[i]?.now as Rgb]) expect(off(c, red)).toBeLessThan(6);
    }
  });
});
