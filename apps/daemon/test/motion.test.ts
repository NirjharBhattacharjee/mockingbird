import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mcpTools } from "../src/mcp/tools.ts";
import { KIT_URL, STYLES_URL, THREE_ADDONS_URL, THREE_URL, withKit } from "../src/motion/kit.ts";
import { buildLook, LOOK_BOARD } from "../src/motion/look.ts";
import { boardFrom } from "../src/motion/motion.schema.ts";

test("motion takes only an HTML page, and says where canvas scripts went", async () => {
  const motion = mcpTools(
    async () => ({}),
    () => {},
  ).find((t) => t.name === "motion");
  if (!motion) throw new Error("no motion tool");
  await expect(motion.run({ script: import.meta.path, duration: 1 })).rejects.toThrow(
    "motion renders an HTML page",
  );
});

test.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)(
  'a three.js page imports "THREE" and draws a lit 3D scene (#270)',
  async () => {
    const motion = mcpTools(
      async () => ({}),
      () => {},
    ).find((t) => t.name === "motion");
    if (!motion) throw new Error("no motion tool");
    const dir = mkdtempSync(join(tmpdir(), "mb-three-"));
    try {
      const template = join(
        import.meta.dir,
        "../../../plugin/skills/motion-graphics/templates/three.html",
      );
      const out = join(dir, "three.mp4");
      expect(await motion.run({ script: template, size: "320x180", duration: 1, out })).toContain(
        "(00:01, 320x180, 30 fps)",
      );
      // The floor and the plane are lit: the last frame isn't just the background colour.
      const frame = Bun.spawnSync(
        [
          "ffmpeg",
          "-nostdin",
          "-loglevel",
          "error",
          "-sseof",
          "-0.1",
          "-i",
          out,
          "-frames:v",
          "1",
          "-f",
          "rawvideo",
          "-pix_fmt",
          "gray",
          "-",
        ],
        { stdout: "pipe" },
      ).stdout;
      const levels = new Set(frame);
      expect(levels.size).toBeGreaterThan(8);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);

test("motion fills in a page's `from \"KIT\"` with the kit's file URL, beside the page (#213)", () => {
  expect(existsSync(fileURLToPath(KIT_URL))).toBe(true);
  const dir = mkdtempSync(join(tmpdir(), "mb-kit-"));
  try {
    const page = join(dir, "short.html");
    // The comment comes first, as in the templates: it stays as written.
    writeFileSync(
      page,
      '<script type="module">\n// replace "KIT"? no\nimport { kit } from "KIT";\n</script>',
    );
    const copy = withKit(page);
    expect(dirname(copy)).toBe(dir);
    expect(readFileSync(copy, "utf8")).toBe(
      `<script type="module">\n// replace "KIT"? no\nimport { kit } from ${JSON.stringify(KIT_URL)};\n</script>`,
    );
    const plain = join(dir, "plain.html");
    writeFileSync(plain, '<script type="module">import { kit } from "./kit.js";</script>');
    expect(withKit(plain)).toBe(plain);
    // The explainer styles come in the same way.
    expect(existsSync(fileURLToPath(STYLES_URL))).toBe(true);
    const styled = join(dir, "styled.html");
    writeFileSync(styled, '<script type="module">import { style } from "STYLES";</script>');
    expect(readFileSync(withKit(styled), "utf8")).toBe(
      `<script type="module">import { style } from ${JSON.stringify(STYLES_URL)};</script>`,
    );
    // And three.js, shipped with the plugin (#270).
    expect(existsSync(fileURLToPath(THREE_URL))).toBe(true);
    const three = join(dir, "three.html");
    writeFileSync(three, '<script type="module">import * as THREE from "THREE";</script>');
    expect(readFileSync(withKit(three), "utf8")).toBe(
      `<script type="module">import * as THREE from ${JSON.stringify(THREE_URL)};</script>`,
    );
    // Its add-ons beside it, importing the same copy of three.js (#275).
    const addons = readFileSync(fileURLToPath(THREE_ADDONS_URL), "utf8");
    expect(addons).toContain('from"./three.module.min.js"');
    expect(addons).not.toContain('from"three"');
    const lit = join(dir, "lit.html");
    writeFileSync(
      lit,
      '<script type="module">import * as THREE from "THREE"; import { OutputPass } from "THREE_ADDONS";</script>',
    );
    expect(readFileSync(withKit(lit), "utf8")).toBe(
      `<script type="module">import * as THREE from ${JSON.stringify(THREE_URL)}; import { OutputPass } from ${JSON.stringify(THREE_ADDONS_URL)};</script>`,
    );
    // A name in an import map is filled in too, and the same word elsewhere isn't (#967).
    const mapped = join(dir, "mapped.html");
    for (const tag of [
      '<script type="importmap">',
      "<script type='importmap'>",
      "<script id=a type=importmap nonce=b>",
    ]) {
      // A page's own "THREE" stays its own.
      const map = (three: string) =>
        `${tag}{ "imports": { "three": ${three}, "THREE": "./mine.js" } }</script><p title="THREE">`;
      writeFileSync(mapped, map('"THREE"'));
      expect(readFileSync(withKit(mapped), "utf8")).toBe(map(JSON.stringify(THREE_URL)));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("look (#262)", () => {
  test("a look builds into one module that imports STYLES and THREE by their files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-look-"));
    try {
      const file = join(dir, "warm.ts");
      writeFileSync(
        file,
        'import { frame } from "STYLES";\nimport * as THREE from "THREE";\nexport const v = new THREE.Vector3();\nexport default { id: "warm", name: "Warm", category: "Test", make: (ctx: any, t: number, m: any) => frame(m) };\n',
      );
      const built = await buildLook(file);
      expect(built).toBe(join(dir, "warm.look.js"));
      const code = readFileSync(built, "utf8");
      expect(code).not.toContain('from "STYLES"');
      // One copy of the styles: the page's, not one bundled into each look.
      expect(code).toContain(STYLES_URL);
      expect(code).not.toContain("function frame");
      expect(code).toContain(THREE_URL);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a look outside the plugin finds the kit's sounds in the plugin (#263)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-look-"));
    try {
      const file = join(dir, "loud.ts");
      writeFileSync(
        file,
        'import { sfx } from "KIT";\nimport { frame } from "STYLES";\nexport const whoosh = sfx("whoosh");\nexport default { id: "loud", name: "Loud", category: "Test", make: (ctx: any, t: number, m: any) => frame(m) };\n',
      );
      const code = readFileSync(await buildLook(file), "utf8");
      // The kit isn't bundled: the page imports the plugin's kit.js, whose sounds sit beside it.
      expect(code).toContain(KIT_URL);
      expect(code).not.toContain("assets/sfx/");
      expect(existsSync(join(dirname(fileURLToPath(KIT_URL)), "assets", "sfx", "whoosh.wav"))).toBe(
        true,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a mistake in a look comes back with where it is", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mb-look-"));
    try {
      const file = join(dir, "broken.ts");
      writeFileSync(file, "export default {\n  make(ctx) { return ctx.\n};\n");
      await expect(buildLook(file)).rejects.toThrow(/doesn't build[\s\S]*broken\.ts/);
      await expect(buildLook(join(dir, "look.css"))).rejects.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("board words are checked before anything renders", () => {
    expect(
      boardFrom({ title: "Sleep", points: ["a", "b"], stat: { value: 40, unit: "%" } }),
    ).toEqual({
      title: "Sleep",
      points: ["a", "b"],
      stat: { value: 40, unit: "%", label: undefined },
    });
    expect(boardFrom(undefined).title).toBe("Your video");
    // null is no stat; a label padded past the limit fits once trimmed.
    expect(boardFrom({ stat: null }).stat).toBeUndefined();
    expect(boardFrom({ points: [`  ${"x".repeat(24)}  `] }).points).toEqual(["x".repeat(24)]);
    expect(() => boardFrom({ stat: 5 })).toThrow("board.stat must be");
    // A drop is a stat too.
    expect(boardFrom({ stat: { value: -40, unit: "%" } }).stat?.value).toBe(-40);
    expect(() => boardFrom({ points: ["a", "b", "c", "d"] })).toThrow("up to three");
    expect(() => boardFrom({ title: "x".repeat(61) })).toThrow("keep it to 60");
  });

  test("the board page has the places look fills in", () => {
    const html = readFileSync(LOOK_BOARD, "utf8");
    expect(html).toContain('from "LOOK"');
    expect(html).toContain('const BOARD = "BOARD";');
    expect(html).toContain('from "KIT"');
  });
});

test("a look can be built to a path of its own (#262 review)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mb-look-"));
  try {
    const file = join(dir, "warm.ts");
    writeFileSync(
      file,
      'export default { id: "w", name: "W", category: "T", make: () => ({}) };\n',
    );
    const mine = join(dir, ".warm.ts.123.look.js");
    expect(await buildLook(file, mine)).toBe(mine);
    expect(existsSync(mine)).toBe(true);
    expect(existsSync(join(dir, "warm.look.js"))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
