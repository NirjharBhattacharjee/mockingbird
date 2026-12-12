import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cameraAt, screenOptions, screenPage } from "@mockingbird/motion";
import { normalizeScreen } from "@mockingbird/video";
import { mcpTools } from "../../src/mcp/tools.ts";
import { SCREEN_DEFAULTS } from "../../src/screen/look.ts";

test("MCP exposes the screen renderer", () => {
  expect(
    mcpTools(
      async () => ({}),
      () => {},
    ).map((t) => t.name),
  ).toContain("screen_render");
});

test("source camera interpolates position and logarithmic zoom, then holds endpoints", () => {
  const keys = [
    { at: 1, x: 100, y: 50, zoom: 1 },
    { at: 3, x: 200, y: 150, zoom: 4 },
  ];
  expect(cameraAt(keys, 2, "linear")).toEqual({ at: 2, x: 150, y: 100, zoom: 2 });
  expect(cameraAt(keys, 0, "smooth")).toEqual(keys[0]);
  expect(cameraAt(keys, 4, "smooth")).toEqual(keys[1]);
});
test("invalid camera, overlay intervals and code-like text are handled safely", () => {
  expect(() =>
    screenOptions({ camera: [{ at: 0, x: 1, y: 2, zoom: 0 }] }, SCREEN_DEFAULTS),
  ).toThrow("camera zoom");
  expect(() =>
    screenOptions({ overlays: [{ kind: "mask", from: 2, to: 1 }] }, SCREEN_DEFAULTS),
  ).toThrow("follow");
  const page = screenPage(
    screenOptions(
      {
        overlays: [
          { kind: "text", from: 0, to: 1, x: 0, y: 0, text: "</script><script>bad()</script>" },
        ],
      },
      SCREEN_DEFAULTS,
    ),
  );
  expect(page).not.toContain("<script>bad()");
});

test("the page paints with the caller's look, and a request's look goes over it (#348)", () => {
  const text = { kind: "text", from: 0, to: 1, x: 0, y: 0, text: "hi" };
  const plain = screenOptions({ overlays: [text] }, SCREEN_DEFAULTS);
  expect(plain.look).toEqual(SCREEN_DEFAULTS.look);
  expect(plain.easing).toBe("smooth");
  expect(plain.overlays[0]).toMatchObject({ size: 32, radius: 18 });
  const look = {
    background: "#0a1f44",
    accent: "#ffd400",
    mask: "#2b2b2b",
    text: "#0a1f44",
    pill: "#ffffffcc",
    shade: "#0a1f44b3",
    font: "Space Grotesk",
  };
  const custom = screenOptions({ overlays: [text], look }, SCREEN_DEFAULTS);
  expect(custom.look).toEqual({ ...SCREEN_DEFAULTS.look, ...look });
  const page = screenPage(custom);
  for (const hard of ["#111111", "#ff397f", "Inter", "rgba("]) expect(page).not.toContain(hard);
  expect(() => screenOptions({ look: { accent: "red" } }, SCREEN_DEFAULTS)).toThrow("#RRGGBB");
  expect(() => screenOptions({ look: { font: "a;b" } }, SCREEN_DEFAULTS)).toThrow("font");
  expect(() => screenOptions({ look: { glow: "#ffffff" } }, SCREEN_DEFAULTS)).toThrow("no glow");
  // Inherited keys are not look keys.
  expect(() => screenOptions({ look: { constructor: "#ffffff" } }, SCREEN_DEFAULTS)).toThrow(
    "look has no constructor",
  );
});

test("a blank font is refused, and a generic family is not quoted", () => {
  expect(() => screenOptions({ look: { font: "   " } }, SCREEN_DEFAULTS)).toThrow("font");
  const page = (font?: string) =>
    screenPage(screenOptions(font ? { look: { font } } : {}, SCREEN_DEFAULTS));
  expect(page()).toContain(`ctx.font=o.size+'px '+"\\"Inter\\"";`);
  expect(page(" Space Grotesk ")).toContain(`+"\\"Space Grotesk\\"";`);
  expect(page("monospace")).toContain(`ctx.font=o.size+'px '+"monospace";`);
  expect(page("System-UI")).toContain(`+"System-UI";`);
});

test("normalization refuses an output longer than the renderer limit before encoding", async () => {
  const dir = mkdtempSync(join(tmpdir(), "screen-normalize-limit-"));
  try {
    await expect(
      normalizeScreen(
        { path: join(dir, "source.mp4"), duration: 7200, audio: false },
        { out: join(dir, "out.mp4"), speed: 0.25 },
      ),
    ).rejects.toThrow("Normalized output must be at most 7200 seconds");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
