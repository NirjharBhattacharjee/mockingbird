import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHtml } from "@mockingbird/motion";
import { findChrome } from "../src/install/chrome.ts";
import { KIT_URL } from "../src/motion/kit.ts";
import { pinnedFonts } from "./pinned-fonts.ts";

/** What the kit draws, read back from rendered pages, where only the picture shows a bug (#939). */
describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("kit pixels (integration)", () => {
  const [W, H] = [640, 360];
  const dir = mkdtempSync(join(tmpdir(), "kit-pixels-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** Renders `draws`, one a frame at 10 fps over a black page, and returns each frame's green, row by row. `after` runs last in the page's script. */
  async function frames(name: string, draws: string[], options = "{}", after = "") {
    const page = join(dir, `${name}.html`);
    const out = join(dir, `${name}.mp4`);
    writeFileSync(
      page,
      `<!doctype html><body style="margin:0;background:#000"><script type="module">
import { kit, page, THEMES } from ${JSON.stringify(KIT_URL)};
const draws = [${draws.map((d) => `(k, ctx, t) => { ${d} }`).join(",\n")}];
page((ctx, t, m) => draws[m.frame](kit(ctx, t, m, THEMES.night), ctx, t), ${options});
${after}
</script></body>`,
    );
    await renderHtml(page, {
      chrome: findChrome() as string,
      out,
      width: W,
      height: H,
      fps: 10,
      duration: draws.length / 10,
      fonts: pinnedFonts(),
    });
    const args = ["-v", "error", "-i", out, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"];
    const raw = Bun.spawnSync(["ffmpeg", ...args]).stdout;
    const size = W * H * 3;
    return draws.map((_, i) => {
      const frame = raw.subarray(i * size, (i + 1) * size);
      return Uint8Array.from({ length: W * H }, (_, p) => frame[p * 3 + 1] as number);
    });
  }

  /** Whether two brightnesses match but for the encoder's rounding. */
  const near = (a: number, b: number) => Math.abs(a - b) <= 4;

  test("a blurred camera layer in a fade leaves the rest of the frame alone", async () => {
    const draw = (aperture: number) => `
      ctx.fillStyle = "#c8c8c8"; ctx.fillRect(0, 0, k.W, k.H);
      const cam = k.view({ aperture: ${aperture} });
      k.layer(() => { k.fade(0.3); cam.layer(1, () => { ctx.fillStyle = "#000"; ctx.fillRect(0, 0, k.W / 2, k.H); }); });`;
    const [sharp, soft] = (await frames("defocus", [draw(0), draw(8)])) as [Uint8Array, Uint8Array];
    const row = (H / 2) * W;
    // Clear of the edge between them: the layer on the left, the background on the right.
    for (const x of [150, 500])
      expect({
        x,
        soft: soft[row + x],
        same: near(soft[row + x] ?? 0, sharp[row + x] ?? 0),
      }).toEqual({ x, soft: soft[row + x], same: true });
    expect(near(soft[row + 500] ?? 0, 200)).toBe(true);
  }, 60_000);

  test("motion blur averages a see-through page as it does a painted one", async () => {
    // The box moves 40 px between samples and is 160 wide: a ramp up, whole, and a ramp down.
    const box = 'ctx.fillStyle = "#fff"; ctx.fillRect(240 + (t - 0.1) * 2400, 100, 160, 160);';
    for (const [name, under] of [
      ["clear", ""],
      ["painted", 'ctx.fillStyle = "#000"; ctx.fillRect(0, 0, k.W, k.H);'],
    ] as const) {
      const [, frame] = await frames(name, ["", under + box], "{ blur: true }");
      const ramp = Array.from({ length: 9 }, (_, i) => frame?.[180 * W + 100 + i * 40] ?? -1);
      const want = [0, 64, 128, 191, 255, 191, 128, 64, 0];
      expect({ name, ramp, ok: ramp.every((v, i) => near(v, want[i] as number)) }).toEqual({
        name,
        ramp,
        ok: true,
      });
    }
  }, 60_000);

  test("motion blur keeps a dark gradient's shades", async () => {
    const draw = `const g = ctx.createLinearGradient(0, 0, k.W, 0);
      g.addColorStop(0, "#000"); g.addColorStop(1, "rgb(0,0,30)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, k.W, k.H);`;
    // Counted on the page's canvas, since the encoder rounds shades too: the frame is painted
    // that bright, 8 a shade.
    const count = `const { draw } = mockingbird;
mockingbird.draw = async (t) => {
  await draw(t);
  const c = [...document.querySelectorAll("canvas")].at(-1).getContext("2d");
  const { data } = c.getImageData(0, 180, ${W}, 1);
  const shades = new Set(data.filter((_, i) => i % 4 === 2)).size;
  c.fillStyle = "rgb(0," + shades * 8 + ",0)";
  c.fillRect(0, 0, ${W}, ${H});
};`;
    const shades = async (name: string, options: string) =>
      Math.round(((await frames(name, [draw], options, count))[0]?.[180 * W + 320] ?? 0) / 8);
    expect(await shades("shades", "{}")).toBe(31);
    expect(await shades("shades-blurred", "{ blur: true }")).toBe(31);
  }, 60_000);

  test("a turned, stretched or half-hidden counter isn't cut off", async () => {
    // Laid down whole, as it was before only the number's part was, it's the same picture. The two
    // are compared on the page: the frame comes out white where they match and has ink, or black.
    const draws = [
      "ctx.translate(320, 180); ctx.rotate(0.6); ctx.translate(-320, -180);",
      "ctx.translate(320, 180); ctx.rotate(Math.PI / 2); ctx.scale(1.2, 0.7); ctx.translate(-320, -180);",
      "ctx.translate(-150, 120);",
      "",
    ].map(
      (turn) => `const shot = () => {
        ctx.clearRect(0, 0, k.W, k.H);
        k.layer(() => { ${turn} k.counter({ at: -9, to: 8642, prefix: "Åj", suffix: "g%", size: 330 }); });
        return ctx.getImageData(0, 0, k.W, k.H).data;
      };
      const part = shot();
      const lay = ctx.drawImage;
      ctx.drawImage = (c) => lay.call(ctx, c, 0, 0);
      const whole = shot();
      delete ctx.drawImage;
      const same = whole.every((v, i) => Math.abs(v - part[i]) <= 2);
      ctx.fillStyle = same && whole.filter((v) => v > 200).length > 2000 ? "#fff" : "#000";
      ctx.fillRect(0, 0, k.W, k.H);`,
    );
    const all = await frames("counter", draws);
    expect(all.map((f) => (f[0] ?? 0) > 200)).toEqual([true, true, true, true]);
  }, 60_000);

  test("kinetic type draws Bangla, Hindi and joined emoji as the browser does", async () => {
    for (const [name, text] of [
      ["bangla", "বাংলা গান"],
      ["hindi", "हिन्दी गीत"],
      ["emoji", "👍🏽 👩‍👩‍👧"],
    ]) {
      const plain = `ctx.font = k.font(150, 900); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#fff"; ctx.fillText("${text}", k.W / 2, k.H / 2);`;
      const [whole, typed] = (await frames(name as string, [
        plain,
        `k.kinetic({ text: "${text}", at: -9, size: 150, color: "#fff", mode: "glitch" });`,
      ])) as [Uint8Array, Uint8Array];
      const ink = whole.filter((v) => v > 128).length;
      const off = whole.filter((v, i) => Math.abs(v - (typed[i] as number)) > 128).length;
      expect(ink).toBeGreaterThan(500);
      // Letters land on fractions of a pixel, so a few edges differ.
      expect({ name, off: off / ink < 0.05 ? "a little" : off / ink }).toEqual({
        name,
        off: "a little",
      });
    }
  }, 60_000);

  // A theme's faces name a shipped font for these, so no machine draws them in its own (#1319).
  test("a theme draws other scripts in the shipped fonts", async () => {
    const texts = [
      ["Arabic", "جميل"],
      ["Hebrew", "שלום"],
      ["Bengali", "বাংলা"],
      ["Devanagari", "हिन्दी"],
      ["Tamil", "தமிழ்"],
      ["Thai", "ภาษาไทย"],
      ["SC", "你好世界"],
      ["JP", "ひらがなカタカナ"],
      ["KR", "안녕하세요"],
    ];
    // One word on the alphabetic baseline: a line's middle and its spaces are the first face's.
    const draw = (font: string, text: string) =>
      `ctx.font = ${font}; ctx.textAlign = "center"; ctx.fillStyle = "#fff"; ctx.fillText("${text}", k.W / 2, k.H / 2);`;
    const all = await frames(
      "scripts",
      texts.flatMap(([script, text]) =>
        ["display", "serif", "mono"].flatMap((face) => [
          draw(`"500 90px 'Noto Sans ${script}'"`, text as string),
          draw(`k.font(90 / k.u, 500, k.theme.${face})`, text as string),
        ]),
      ),
    );
    const differ = all.flatMap((own, i) =>
      i % 2 === 0 && own.some((v, p) => Math.abs(v - (all[i + 1]?.[p] as number)) > 128)
        ? [`${texts[Math.floor(i / 6)]?.[0]} ${["display", "serif", "mono"][(i % 6) / 2]}`]
        : [],
    );
    expect(differ).toEqual([]);
    expect(all.every((f) => f.filter((v) => v > 128).length > 500)).toBe(true);
  }, 90_000);

  // Drawn letter by letter, Arabic's don't join, and the words come out back to front (#1061).
  test.each([
    ["Arabic", "قمر جميل فوق النهر"],
    ["Persian", "پرنده‌ای کنار گل"],
    ["Urdu", "ٹھنڈی ہوا چلتی ہے"],
    ["Hebrew", "ירח, מעל הנהר!"],
    ["Arabic with Latin and digits", "قمر Luna 7 و 2026 نجمة!"],
    ["Latin with Arabic", "Luna قمر 2026 جميل ok"],
  ])(
    "%s has the letters and order of one fillText in every kind of type",
    async (name, text) => {
      const line = JSON.stringify(text);
      // Which way the line runs is its first letter's, as with dir="auto".
      const way = name.startsWith("Latin") ? "ltr" : "rtl";
      const plain = (font: string) =>
        `ctx.font = ${font}; ctx.direction = "${way}"; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillStyle = "#fff"; ctx.fillText(${line}, (k.W - ctx.measureText(${line}).width) / 2, k.H / 2);`;
      const mono = "k.font(150, 500, k.theme.mono)";
      const [big, ...kinetic] = await frames(`${name}-kinetic`, [
        plain("k.font(150, 900)"),
        ...["scatter", "type", "glitch"].map(
          (mode) =>
            `k.kinetic({ text: ${line}, at: -30.05, size: 150, color: "#fff", mode: "${mode}" });`,
        ),
      ]);
      const [small, kicker] = await frames(`${name}-kicker`, [
        plain("k.font(150, 600, k.theme.mono)").replaceAll(line, `${line}.toUpperCase()`),
        `k.kicker({ text: ${line}, at: -9, y: k.H / 2, size: 150, color: "#fff" });`,
      ]);
      const [typed, typewriter] = await frames(`${name}-typed`, [
        plain(mono),
        // Its cursor is off at this moment.
        `ctx.font = ${mono}; const x = (k.W - ctx.measureText(${line}).width) / 2;
       kit(ctx, 9.6, k.m, THEMES.night).typewriter({ text: ${line}, at: 0, x, y: k.H / 2, size: 150, color: "#fff" });`,
      ]);
      for (const [kind, whole, got] of [
        ["scatter", big, kinetic[0]],
        ["type", big, kinetic[1]],
        ["glitch", big, kinetic[2]],
        ["kicker", small, kicker],
        ["typewriter", typed, typewriter],
      ] as [string, Uint8Array, Uint8Array][]) {
        const ink = whole.filter((v) => v > 128).length;
        const off = whole.filter((v, i) => Math.abs(v - (got[i] as number)) > 128).length;
        expect(ink).toBeGreaterThan(500);
        expect({ kind, off: off / ink < 0.02 ? "a little" : off / ink }).toEqual({
          kind,
          off: "a little",
        });
      }
    },
    60_000,
  );

  /** How much of `whole`'s ink `got` has wrong, or "a little" for the edges that land on part of a pixel. */
  const wrong = (whole: Uint8Array, got: Uint8Array) => {
    const ink = whole.filter((v) => v > 128).length;
    const off = whole.filter((v, i) => Math.abs(v - (got[i] as number)) > 128).length;
    expect(ink).toBeGreaterThan(500);
    return off / ink < 0.02 ? "a little" : off / ink;
  };
  /** A page's drawing in plain white on black: no shadow to see, and a pill that can't be. */
  const bare = `kit(ctx, t, k.m, { ...THEMES.night, ink: "#fff", accent: "#000", onAccent: "#fff" })`;
  /** `text` as one fillText from (x, y), its spaces wider by `gap`, running `way`. */
  const one = (text: string, way: string, x: string, y = "k.H / 2", gap = 0) =>
    `ctx.save(); ctx.direction = "${way}"; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillStyle = "#fff"; ctx.wordSpacing = "${gap}px"; { const w = ctx.measureText(${JSON.stringify(text)}).width; ctx.fillText(${JSON.stringify(text)}, ${x}, ${y}); } ctx.restore();`;

  // Their words were put from left to right, so the line read back to front (#1128).
  test.each([
    ["Arabic", "قمر جميل فوق النهر!", "rtl"],
    ["Persian", "پرنده‌ای کنار گل، آرام", "rtl"],
    ["Urdu", "ٹھنڈی ہوا چلتی ہے۔", "rtl"],
    ["Hebrew", "ירח, מעל (הנהר)!", "rtl"],
    ["Arabic with Latin and digits", "قمر Luna Nova 7 و 2026 نجمة!", "rtl"],
    ["Latin with Arabic", "Luna قمر 2026 جميل, ok!", "ltr"],
  ])(
    "%s has the order of one fillText in a title and a caption",
    async (_, text, way) => {
      const line = JSON.stringify(text);
      const size = 130;
      const gap = (size * 360 * 0.3) / 1080;
      const [plain, rise, slam, runs, spaced, caption] = (await frames("lines", [
        `ctx.font = k.font(${size}, 800); ${one(text, way, "(k.W - w) / 2")}`,
        `${bare}.title({ lines: [${line}], at: -9, size: ${size}, maxWidth: 9e9 });`,
        `${bare.replace('accent: "#000"', 'accent: "#fff"')}.title({ lines: [${line}], at: -9, size: ${size}, maxWidth: 9e9, style: "slam", gradient: true });`,
        // The same line in runs of one face, cut after its first word and in the middle of a space.
        `const cut = ${line}.indexOf(" "); ${bare}.title({ lines: [[{ text: ${line}.slice(0, cut) }, { text: ${line}.slice(cut), color: "#fefefe" }]], at: -9, size: ${size}, maxWidth: 9e9 });`,
        `ctx.font = k.font(${size}, 800); ${one(text, way, "(k.W - w) / 2", "k.H / 2 + 2 * k.u", gap)}`,
        `k.m.cues = [{ start: 0, end: 9, text: ${line} }]; kit(ctx, 5, k.m, { ...THEMES.night, ink: "#fff", accent: "#000", onAccent: "#fff" }).captions({ y: k.H / 2, size: ${size}, upper: false, maxWidth: 9e9 });`,
      ])) as Uint8Array[];
      expect({
        rise: wrong(plain as Uint8Array, rise as Uint8Array),
        slam: wrong(plain as Uint8Array, slam as Uint8Array),
        runs: wrong(plain as Uint8Array, runs as Uint8Array),
        caption: wrong(spaced as Uint8Array, caption as Uint8Array),
      }).toEqual({ rise: "a little", slam: "a little", runs: "a little", caption: "a little" });
    },
    60_000,
  );

  test("a right-to-left line in two weights has each word in its own, in order", async () => {
    const [plain, got] = (await frames("weights", [
      `ctx.save(); ctx.direction = "rtl"; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillStyle = "#fff";
       const [bold, thin] = [k.font(130, 800), k.font(130, 400)];
       ctx.font = bold; const a = ctx.measureText("قمر").width;
       ctx.font = thin; const b = ctx.measureText(" جميل 2026").width;
       const x = (k.W - a - b) / 2;
       ctx.fillText(" جميل 2026", x, k.H / 2); ctx.font = bold; ctx.fillText("قمر", x + b, k.H / 2); ctx.restore();`,
      `${bare}.title({ lines: [[{ text: "قمر" }, { text: " جميل 2026", weight: 400 }]], at: -9, size: 130, maxWidth: 9e9 });`,
    ])) as [Uint8Array, Uint8Array];
    expect(wrong(plain, got)).toBe("a little");
  }, 60_000);

  /** Where a frame is brighter than `over`: each such pixel's column. */
  const columns = (f: Uint8Array, over: number) =>
    [...f.keys()].filter((i) => (f[i] as number) > over).map((i) => i % W);
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  /** The night theme at 5 s, when everything is in, with the text and the accent as said. */
  const at5 = (ink: string, accent: string) =>
    `kit(ctx, 5, k.m, { ...THEMES.night, ink: "${ink}", accent: "${accent}", onAccent: "#000" })`;

  // Both were laid out from the left, whatever the script (#1134).
  test.each([
    ["قمر جميل فوق النهر الهادئ ونجمة بعيدة", "right"],
    ["על גדת הנהר השקט השארנו את כל הפנסים", "right"],
    ["The quiet river kept every lantern", "left"],
  ])(
    "the quote mark stands where the line starts: %s",
    async (text, side) => {
      const quote = `.quote({ text: ${JSON.stringify(text)}, at: -9, out: 99 });`;
      const [mark, words] = (await frames("quote-mark", [
        at5("#000", "#fff") + quote,
        at5("#fff", "#000") + quote,
      ])) as [Uint8Array, Uint8Array];
      const xs = columns(mark, 160);
      expect(xs.length).toBeGreaterThan(200);
      expect(xs.every((x) => (side === "right" ? x > W / 2 : x < W / 2))).toBe(true);
      // Latin's first letters reach up into the mark, as they always have.
      if (side === "right")
        expect(mark.filter((v, i) => v > 160 && (words[i] as number) > 160).length).toBe(0);
    },
    60_000,
  );

  test.each([
    ["قمر", "نجمة", "right"],
    ["Tent", "Flask", "left"],
  ])(
    "a checklist runs the way its labels do: %s",
    async (first, second, side) => {
      const list = (items: object[]) => `.checklist({ items: ${JSON.stringify(items)}, at: -9 });`;
      const [chip, boxed, order] = (await frames("checklist", [
        at5("#fff", "#000") + list([{ label: first }]),
        at5("#000", "#000") + list([{ label: first }]),
        at5("#000", "#fff") + list([{ label: first, done: 1 }, { label: second }]),
      ])) as [Uint8Array, Uint8Array, Uint8Array];
      // The box is what's lit with the text black; the label is what white text adds.
      const box = mean(columns(boxed, 140));
      const label = mean(
        columns(
          chip.map((v, i) => Math.max(0, v - (boxed[i] as number))),
          100,
        ),
      );
      expect(label > box ? "left" : "right").toBe(side);
      // The first item, done and filled, is where the row starts.
      expect(mean(columns(order, 200)) < W / 2 ? "left" : "right").toBe(side);
    },
    60_000,
  );

  test("Arabic wrapped in a quote runs from the right on every line, a Latin one too", async () => {
    const lines = ["قمر جميل فوق النهر", "Luna Nova 7!", "نجمة بعيدة"];
    const face = "k.font(90, 500, k.theme.serif, true)";
    const right = "k.W * 0.1 + widest - w";
    const [plain, got] = (await frames("wrapped", [
      `ctx.font = ${face}; const widest = Math.max(...${JSON.stringify(lines)}.map((l) => ctx.measureText(l).width));
       ${lines.map((l, i) => one(l, "rtl", right, `k.H / 2 + ${i - 1} * 90 * k.u * 1.25`)).join(" ")}`,
      `${bare}.title({ lines: ${JSON.stringify(lines)}.map((text) => [{ text, italic: true, weight: 500, family: k.theme.serif }]), at: -9, x: k.W * 0.1, align: "left", size: 90, leading: 1.25, way: "rtl" });`,
    ])) as [Uint8Array, Uint8Array];
    expect(wrong(plain, got)).toBe("a little");
  }, 60_000);

  test("the page's own CSS doesn't move a right-to-left line's words", async () => {
    const line = JSON.stringify("قمر Luna جميل 2026");
    const css = `const s = document.createElement("style");
      s.textContent = "html{zoom:2} body{transform:scale(.5)} span,div,*{letter-spacing:20px!important;word-spacing:9px!important}"; document.head.append(s);`;
    const [plain, got] = (await frames("css", [
      `ctx.font = k.font(130, 800); ${one(JSON.parse(line), "rtl", "(k.W - w) / 2")}`,
      `${css} try { ${bare}.title({ lines: [${line}], at: -9, size: 130, maxWidth: 9e9 }); } finally { s.remove(); }`,
    ])) as [Uint8Array, Uint8Array];
    expect(wrong(plain, got)).toBe("a little");
  }, 60_000);

  test.each([
    // How far each word's middle is from the left, as a rank: the line as it's read.
    ["قمر Luna جميل 2026", [3, 2, 1, 0]],
    // The comma stands to the right of the Arabic, away from the word it follows.
    ["Luna قمر 2026 جميل, ok", [0, 3, 2, 1, 4]],
  ])(
    "the caption's pill sits on the spoken word: %s",
    async (line, rank) => {
      const words = line.split(" ");
      // Only the pill is lit, for each word said in turn.
      const draws = words.map((_, n) => {
        const text = words.map((w, i) => (i === n ? `*${w}*` : w)).join(" ");
        return `k.m.cues = [{ start: 0, end: 9, text: ${JSON.stringify(text)} }]; kit(ctx, 5, k.m, { ...THEMES.night, ink: "#000", accent: "#fff", onAccent: "#fff" }).captions({ y: k.H / 2, size: 110, maxWidth: 9e9 });`;
      });
      const pills = (await frames("pill", draws)).map((f) => {
        const row = f.subarray((H / 2) * W, (H / 2 + 1) * W);
        const lit = [...row.keys()].filter((x) => (row[x] as number) > 250);
        return [lit[0] ?? 0, lit.at(-1) ?? 0] as [number, number];
      });
      const sorted = [...pills].sort((a, b) => a[0] - b[0]);
      expect(pills.map((p) => sorted.indexOf(p))).toEqual(rank);
      // Each is on its own word: past the padding, it leaves the next one's alone.
      for (const [i, p] of sorted.entries()) {
        const after = sorted[i + 1];
        if (after) expect(p[1] - after[0]).toBeLessThan(20);
      }
    },
    60_000,
  );

  /**
   * A caption's spoken word against the same word drawn alone, so a cut in the wrong place between two
   * words shows, which the whole line can't: the pieces add up to it. `seen` is the line's pieces from
   * left to right, each with the word it's from (\u061C, unseen, says it follows an Arabic letter, which
   * puts a sign on the other side of its number); `css` is the page's own.
   */
  async function spoken(text: string, way: string, seen: [string, number][], css = "") {
    const size = 100;
    const words = text.split(" ");
    const sheet = `const s = document.createElement("style"); s.textContent = ${JSON.stringify(css)}; document.head.append(s);`;
    const caption = (n: number, look: string) => {
      const cue = words.map((w, i) => (i === n ? `*${w}*` : w)).join(" ");
      return `${sheet} try { k.m.cues = [{ start: 0, end: 9, text: ${JSON.stringify(cue)} }]; kit(ctx, 5, k.m, { ...THEMES.night, ${look} }).captions({ y: k.H / 2, size: ${size}, upper: false, maxWidth: 9e9 }); } finally { s.remove(); }`;
    };
    /** The pieces `keep` says, each where it stands in the line. A piece joined to the one before has no space. */
    const alone = (keep: (n: number, piece: string) => boolean) =>
      `ctx.save(); ctx.font = k.font(${size}, 800); ctx.direction = "${way}"; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillStyle = "#fff";
       const parts = ${JSON.stringify(seen.map(([p, n]) => [p, keep(n, p.trim())]))};
       const wide = (p) => ctx.measureText(p.trim()).width + (p.endsWith(" ") ? ctx.measureText(" ").width + ${size * 0.3} * k.u : 0);
       let x = (k.W - parts.reduce((sum, [p]) => sum + wide(p), 0)) / 2;
       for (const [p, on] of parts) { if (on) ctx.fillText(p.trim(), x, k.H / 2 + 2 * k.u); x += wide(p); } ctx.restore();`;
    const mark = (p: string) => /^[()]$/.test(p);
    const all = await frames(
      "spoken",
      words.flatMap((_, n) => [
        alone((i, p) => i === n && !mark(p)),
        caption(n, 'ink: "#000", accent: "#000", onAccent: "#fff"'),
        alone((i, p) => i !== n || mark(p)),
        caption(n, 'ink: "#fff", accent: "#000", onAccent: "#000"'),
        caption(n, 'ink: "#000", accent: "#fff", onAccent: "#fff"'),
      ]),
    );
    const span = (f: Uint8Array, over: number) => {
      const xs = [...f.keys()].filter((i) => (f[i] as number) > over).map((i) => i % W);
      return [Math.min(...xs), Math.max(...xs)] as [number, number];
    };
    return words.map((word, n) => {
      const [want, lit, others, rest, pill] = all.slice(n * 5, n * 5 + 5) as Uint8Array[];
      const [ink, under] = [span(want as Uint8Array, 128), span(pill as Uint8Array, 250)];
      const off = (a: Uint8Array, b: Uint8Array) => {
        const inked = a.filter((v) => v > 128).length;
        return a.filter((v, i) => Math.abs(v - (b[i] as number)) > 128).length / inked;
      };
      return {
        word,
        lit: off(want as Uint8Array, lit as Uint8Array) < 0.02,
        others: off(others as Uint8Array, rest as Uint8Array) < 0.02,
        // The pill covers it, and little more than its padding of 0.22 of the size.
        pill: under[0] < ink[0] && under[1] > ink[1] && under[1] - under[0] < ink[1] - ink[0] + 24,
      };
    });
  }
  const right = (text: string) =>
    text.split(" ").map((word) => ({ word, lit: true, others: true, pill: true }));

  // The browser gives one word in several boxes where a sign, a digit or a joiner is in it.
  test.each([
    [
      "خصم 50% اليوم",
      "rtl",
      [
        ["اليوم ", 2],
        ["\u061C50% ", 1],
        ["خصم", 0],
      ],
    ],
    [
      "اتصل 1712-345678 الآن",
      "rtl",
      [
        ["الآن ", 2],
        ["\u061C1712-345678 ", 1],
        ["اتصل", 0],
      ],
    ],
    [
      "ירח ב-2026 מים",
      "rtl",
      [
        ["מים ", 2],
        ["ב-2026 ", 1],
        ["ירח", 0],
      ],
    ],
    [
      "قمر و2026 الـAPI",
      "rtl",
      [
        ["الـAPI ", 2],
        ["و2026 ", 1],
        ["قمر", 0],
      ],
    ],
    [
      "پرنده‌ای کنار گل،",
      "rtl",
      [
        ["گل، ", 2],
        ["کنار ", 1],
        ["پرنده‌ای", 0],
      ],
    ],
    // Luna's bracket is past Nova, and Nova's past Luna: each stays as the words around it.
    [
      "قمر (Luna Nova) جميل",
      "rtl",
      [
        ["جميل ", 3],
        [")", 2],
        ["Luna ", 1],
        ["Nova", 2],
        ["( ", 1],
        ["قمر", 0],
      ],
    ],
  ] as [string, string, [string, number][]][])(
    "the pill covers the whole spoken word, and only that is in its colour: %s",
    async (text, way, seen) => {
      expect(await spoken(text, way, seen)).toEqual(right(text));
    },
    60_000,
  );

  test("the page's own CSS doesn't move where the spoken word is cut out", async () => {
    const css =
      "html{zoom:2} body{transform:scale(.5)} span,div,*{letter-spacing:20px!important;word-spacing:9px!important}";
    const text = "قمر Luna جميل 50%";
    const seen: [string, number][] = [
      ["\u061C50% ", 3],
      ["جميل ", 2],
      ["Luna ", 1],
      ["قمر", 0],
    ];
    expect(await spoken(text, "rtl", seen, css)).toEqual(right(text));
  }, 60_000);

  test.each([
    // Which side of its word the cursor is on after each word: the next one's, then the line's end.
    ["Luna قمر 2026", ["right", "left", "right"]],
    ["Luna قمر ok", ["right", "right", "right"]],
    ["قمر Luna Nova جميل", ["left", "right", "left", "left"]],
    ["قمر Luna 2026", ["left", "right", "left"]],
  ])(
    "kinetic's cursor goes on the side the next word comes to: %s",
    async (text, want) => {
      // The cursor is on in the first quarter second and off in the next.
      const at = (n: number, t: number) =>
        `kit(ctx, ${t}, k.m, { ...THEMES.night, ink: "#000" }).kinetic({ text: ${JSON.stringify(text)}, at: ${t} - ${n} * 0.035 - 0.01, size: 80, color: "#fff", mode: "type" });`;
      const seen = await frames(
        "cursor",
        want.flatMap((_, n) => [at(n, 1.1), at(n, 1.35)]),
      );
      const middle = (on: Uint8Array, off?: Uint8Array) => {
        const xs = [...on.keys()].filter((i) => (on[i] as number) - (off?.[i] ?? 0) > 128);
        return xs.reduce((sum, i) => sum + (i % W), 0) / xs.length;
      };
      const sides = want.map((_, n) => {
        const [on, off] = [seen[n * 2] as Uint8Array, seen[n * 2 + 1] as Uint8Array];
        return middle(on, off) < middle(off, n ? seen[n * 2 - 1] : undefined) ? "left" : "right";
      });
      expect<string[]>(sides).toEqual(want);
    },
    60_000,
  );

  test("Arabic comes on a word at a time, from the right", async () => {
    const at = (t: number) =>
      `kit(ctx, ${t}, k.m, THEMES.night).kicker({ text: "قمر جميل فوق النهر", at: 0, y: k.H / 2, size: 90, color: "#fff" });`;
    // The line at 0.05, 0.14, 0.22 and 5 s: one more of its four words each time.
    const seen = (await frames("words", [0.05, 0.14, 0.22, 5].map(at))) as Uint8Array[];
    const left = seen.map((f) =>
      f.reduce((min, v, i) => (v > 100 ? Math.min(min, i % W) : min), W),
    );
    expect(left).toEqual([...left].sort((a, b) => b - a));
    expect(new Set(left).size).toBe(4);
  }, 60_000);
});
