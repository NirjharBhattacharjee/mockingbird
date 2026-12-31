import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLUGIN } from "../src/guide.ts";
import { mcpTools } from "../src/mcp/tools.ts";

const RECIPES = join(PLUGIN, "skills", "motion-graphics", "recipes");
const [W, H, FPS] = [320, 180, 10];
const dir = mkdtempSync(join(tmpdir(), "mb-recipes-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Rgb = [number, number, number];
/** The picture of each frame: a pixel at a place from 0 to 1, and how many are like a test. */
type Frame = { at: (x: number, y: number) => Rgb; count: (like: (p: Rgb) => boolean) => number };

const ff = (args: string[]) => {
  const p = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", ...args]);
  if (p.exitCode) throw new Error(p.stderr.toString());
  return p.stdout;
};

function framesOf(video: string): Frame[] {
  const raw = ff(["-i", video, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  const size = W * H * 3;
  return Array.from({ length: raw.length / size }, (_, n) => {
    const pixel = (i: number): Rgb => [0, 1, 2].map((c) => raw[n * size + i * 3 + c]) as Rgb;
    return {
      at: (x, y) => pixel(Math.floor(y * H) * W + Math.floor(x * W)),
      count: (like) => Array.from({ length: W * H }, (_, i) => pixel(i)).filter(like).length,
    };
  });
}

const red = ([r, g, b]: Rgb) => r > 150 && g < 100 && b < 100;
const blue = ([r, g, b]: Rgb) => b > 100 && r < 100 && g < 120;

/**
 * The files a recipe wants beside it. A library's is a few lines written here, with the calls the
 * recipe makes: nothing is downloaded, and mockingbird ships none of them.
 */
const BESIDE: Record<string, string> = {
  "gsap.min.js": `window.gsap = { timeline() {
    const tweens = []; let end = 0;
    const film = {
      from: (el, { x, duration }) => (tweens.push([el, end, duration, (p) => "translate: " + x * (1 - p) + "px"]), (end += duration), film),
      to: (el, { duration }) => (tweens.push([el, end, duration, () => ""]), (end += duration), film),
      seek(t) { const [el, at, dur, css] = tweens[0]; document.querySelector(el).style.cssText += ";" + css(Math.min(1, Math.max(0, (t - at) / dur))); return film; },
      // As GSAP's own: a paused timeline handed back from draw would be waited for, for ever.
      then: () => new Promise(() => {}),
    };
    return film;
  } };`,
  "p5.min.js": `window.p5 = class {
    constructor(sketch) { sketch(this); setTimeout(() => this.setup(), 20); }
    pixelDensity() {} noLoop() {} noStroke() {}
    createCanvas(w, h) { const c = document.body.appendChild(document.createElement("canvas")); [c.width, c.height] = [w, h]; this.x = c.getContext("2d"); }
    background(c) { this.x.fillStyle = c; this.x.fillRect(0, 0, 1e4, 1e4); }
    fill(c) { this.x.fillStyle = c; }
    circle(x, y, d) { this.x.beginPath(); this.x.arc(x, y, d / 2, 0, 7); this.x.fill(); }
    redraw() { this.draw(); }
  };`,
  "lottie.min.js": `window.lottie = { loadAnimation({ container, animationData }) {
    const box = container.appendChild(document.createElement("div"));
    let loaded = () => {};
    setTimeout(() => loaded(), 20);
    return {
      isLoaded: false,
      addEventListener: (_, done) => (loaded = done),
      getDuration: () => animationData.seconds,
      goToAndStop: (ms) => (box.style.cssText = "width: 20%; height: 30%; background: #d22; margin-left: " + (ms / 1000 / animationData.seconds) * 80 + "%"),
    };
  } };`,
  "animation.json": JSON.stringify({ seconds: 0.9 }),
  "model.glb": "a cube, blue",
  // As three's own loader: it imports "three" by that name, and a file beside its folder.
  "lib/loaders/GLTFLoader.js": `import { Group } from "three"; import { cube } from "../utils/cube.js";
    export class GLTFLoader { async loadAsync(url) { const text = await (await fetch(url)).text(); return { scene: new Group().add(cube(text.split(", ")[1])) }; } }`,
  "lib/utils/cube.js": `import { BoxGeometry, Mesh, MeshStandardMaterial } from "three";
    export const cube = (color) => new Mesh(new BoxGeometry(), new MeshStandardMaterial({ color }));`,
};

/** What each recipe has to show, from its ten frames. */
const SHOWS: Record<string, (f: Frame[]) => void> = {
  "plain.html": (f) => {
    // The line is drawn on after the words.
    expect(f[2]?.count(red)).toBe(0);
    expect(f[9]?.count(red)).toBeGreaterThan(40);
  },
  "particles.html": (f) => {
    // Only a page that remembers its sparks has more of them later.
    const lit = f.map((x) => x.count(([r]) => r > 120));
    expect(lit[0]).toBeGreaterThan(0);
    expect(lit[8]).toBeGreaterThan(3 * (lit[1] as number));
  },
  "sound.html": (f) => {
    // The tone starts at 0.5 s. The first bar is what's heard now.
    const high = (x?: Frame) => (x?.at(0.02, 0.4)[1] ?? 0) > 150;
    expect([f[3], f[7]].map(high)).toEqual([false, true]);
  },
  "second-video.html": (f) => {
    // Red for five frames, then blue.
    expect([f[0], f[4]].map((x) => red(x?.at(0.5, 0.5) as Rgb))).toEqual([true, true]);
    expect([f[5], f[9]].map((x) => blue(x?.at(0.5, 0.5) as Rgb))).toEqual([true, true]);
  },
  "behind.html": (f) => {
    // The type is there beside the matte's white, and cut out where it is.
    const type = ([r, g, b]: Rgb) => r > 200 && g < 130 && b < 100;
    const beside = f[5]?.count(type) as number;
    expect(beside).toBeGreaterThan(300);
    // White is the middle third for five frames, then nowhere: all the type is seen.
    expect(f[2]?.count(type)).toBeLessThan(0.8 * beside);
    const middle = (x?: Frame) =>
      Array.from({ length: 200 }, (_, i) =>
        x?.at(0.36 + 0.28 * ((i % 20) / 20), 0.35 + 0.02 * Math.floor(i / 20)),
      ).filter((p) => type(p as Rgb)).length;
    expect(middle(f[2])).toBe(0);
    expect(middle(f[7])).toBeGreaterThan(20);
  },
  "gsap.html": (f) => {
    const there = (x?: Frame) => (x?.at(0.5, 0.5)[0] ?? 0) > 200;
    expect([f[0], f[9]].map(there)).toEqual([false, true]);
  },
  "p5.html": (f) => {
    expect(f[0]?.count(([r, g]) => r > 200 && g < 120)).toBeGreaterThan(300);
  },
  "lottie.html": (f) => {
    expect([f[0], f[9]].map((x) => red(x?.at(0.1, 0.1) as Rgb))).toEqual([true, false]);
    expect(red(f[9]?.at(0.9, 0.1) as Rgb)).toBe(true);
  },
  "model.html": (f) => {
    expect(f[0]?.count(blue)).toBeGreaterThan(500);
  },
  "samples.html": (f) => {
    // A shadow averaged over a lamp's width has many greys at its edge; a single render has one.
    const greys = new Set<number>();
    f[5]?.count(([r, g, b]) => {
      if (r < 235 && r > 150 && r - b < 45 && r - g < 25) greys.add(r);
      return false;
    });
    expect(greys.size).toBeGreaterThan(20);
  },
};

test("every recipe is drawn below, and linked from the playbook (#967)", async () => {
  expect(readdirSync(RECIPES).sort()).toEqual(Object.keys(SHOWS).sort());
  const page = await Bun.file(join(RECIPES, "..", "SKILL.md")).text();
  for (const name of Object.keys(SHOWS)) expect(page).toContain(`](./recipes/${name})`);
});

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("the motion playbook's recipes", () => {
  beforeAll(() => {
    mkdirSync(join(dir, "lib/loaders"), { recursive: true });
    mkdirSync(join(dir, "lib/utils"));
    for (const [name, text] of Object.entries(BESIDE)) writeFileSync(join(dir, name), text);
    for (const name of readdirSync(RECIPES)) copyFileSync(join(RECIPES, name), join(dir, name));
    const tone = "sine=f=300:d=1,volume='if(gte(t,0.5),4,0)':eval=frame";
    ff(["-f", "lavfi", "-i", tone, join(dir, "sound.wav")]);
    const half = (color: string) => ["-f", "lavfi", "-i", `color=${color}:s=160x90:r=${FPS}:d=0.5`];
    const joined = ["-filter_complex", "concat=n=2", "-pix_fmt", "yuv420p"];
    ff([...half("red"), ...half("blue"), ...joined, join(dir, "clip.mp4")]);
    const person = `color=black:s=${W}x${H}:r=${FPS}:d=1,drawbox=x=iw/3:w=iw/3:h=ih:c=white:t=fill:enable='lt(n,5)'`;
    const tv = "scale=out_range=tv:out_color_matrix=bt709,format=yuv420p";
    ff(["-f", "lavfi", "-i", person, "-vf", tv, "-g", "1", join(dir, "talk-matte.mp4")]);
  });

  test("second-video.html draws each frame of its video, not an earlier one (#1436)", async () => {
    const own = join(dir, "own-clip");
    mkdirSync(own);
    copyFileSync(join(RECIPES, "second-video.html"), join(own, "second-video.html"));
    // White from the left, a twelfth wider each frame.
    const wider = `color=black:s=160x90:r=${FPS}:d=1,format=gray,geq=lum='if(lt(X,W*(N+1)/12),255,0)'`;
    ff(["-f", "lavfi", "-i", wider, "-pix_fmt", "yuv420p", join(own, "clip.mp4")]);
    const motion = mcpTools(
      async () => ({}),
      () => {},
    ).find((t) => t.name === "motion");
    // An old picture is one draw in ten or so.
    for (let go = 0; go < 3; go++) {
      const out = join(own, `${go}.mp4`);
      // Twice as long as the video, so the last seeks are to the same place.
      const options = { size: `${W}x${H}`, duration: 2, fps: FPS, out };
      await motion?.run({ script: join(own, "second-video.html"), ...options });
      // Across the middle row, how much is still black: less each frame, up to the video's last.
      const dark = framesOf(out).map(
        (f) => Array.from({ length: W }, (_, x) => f.at(x / W, 0.5)).filter(([r]) => r < 80).length,
      );
      const growing = dark.slice(0, 10);
      expect(growing).toEqual([...new Set(growing)].sort((a, b) => b - a));
      expect(new Set(dark.slice(9)).size).toBe(1);
    }
  }, 60_000);

  test.each(Object.keys(SHOWS))(
    "%s draws, and the same each time",
    async (name) => {
      const motion = mcpTools(
        async () => ({}),
        () => {},
      ).find((t) => t.name === "motion");
      const drawn: string[] = [];
      for (const go of [1, 2]) {
        const out = join(dir, `${name}-${go}.mp4`);
        const options = { size: `${W}x${H}`, duration: 1, fps: FPS, out };
        await motion?.run({ script: join(dir, name), ...options });
        drawn.push(ff(["-i", out, "-map", "0:v", "-f", "md5", "-"]).toString());
      }
      expect(drawn[1]).toBe(drawn[0] as string);
      SHOWS[name]?.(framesOf(join(dir, `${name}-1.mp4`)));
    },
    60_000,
  );

  test("behind.html cuts each frame with its own matte, not the one before (#1388)", async () => {
    const own = join(dir, "own-matte");
    mkdirSync(own);
    copyFileSync(join(RECIPES, "behind.html"), join(own, "behind.html"));
    // White from the left, a twelfth wider each frame.
    const edge = (n: number) => (W * (n + 1)) / 12;
    const wider = `color=black:s=${W}x${H}:r=${FPS}:d=1,format=gray,geq=lum='if(lt(X,W*(N+1)/12),255,0)'`;
    const tv = "scale=out_range=tv:out_color_matrix=bt709,format=yuv420p";
    ff(["-f", "lavfi", "-i", wider, "-vf", tv, "-g", "1", join(own, "talk-matte.mp4")]);
    const motion = mcpTools(
      async () => ({}),
      () => {},
    ).find((t) => t.name === "motion");
    // A frame cut too early is one draw in twenty or so.
    for (let go = 0; go < 5; go++) {
      const out = join(own, `${go}.mp4`);
      // Twice as long as the matte, so the last seeks are to the same place.
      const options = { size: `${W}x${H}`, duration: 2, fps: FPS, out };
      await motion?.run({ script: join(own, "behind.html"), ...options });
      const stale = framesOf(out).flatMap((frame, n) => {
        // Every fourth row and column, clear of the edge's own blur.
        for (let y = 0; y < H; y += 4)
          for (let x = 0; x < edge(Math.min(n, 9)) - 3; x += 4)
            if (red(frame.at(x / W, y / H))) return [n];
        return [];
      });
      expect(stale).toEqual([]);
    }
  }, 60_000);
});
