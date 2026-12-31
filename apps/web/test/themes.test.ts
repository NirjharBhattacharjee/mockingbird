import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resetPrefs, setPref } from "../src/lib/prefs.ts";
import { flavour, installed, lookOf, saveLook, stackOf } from "../src/lib/theme.ts";

/** The themes' colours (#537): Catppuccin's exact values, and text that can be read on every surface it sits on. */

const read = (p: string) => readFileSync(join(import.meta.dir, "..", p), "utf8");
const FLAVOURS = ["latte", "frappe", "macchiato", "mocha"] as const;
const css = read("src/themes/catppuccin.css");
const index = read("src/index.css");

/** catppuccin/palette 1.8.0: each name in Latte, Frappé, Macchiato and Mocha. */
const PALETTE = `
rosewater #dc8a78 #f2d5cf #f4dbd6 #f5e0dc
flamingo #dd7878 #eebebe #f0c6c6 #f2cdcd
pink #ea76cb #f4b8e4 #f5bde6 #f5c2e7
mauve #8839ef #ca9ee6 #c6a0f6 #cba6f7
red #d20f39 #e78284 #ed8796 #f38ba8
maroon #e64553 #ea999c #ee99a0 #eba0ac
peach #fe640b #ef9f76 #f5a97f #fab387
yellow #df8e1d #e5c890 #eed49f #f9e2af
green #40a02b #a6d189 #a6da95 #a6e3a1
teal #179299 #81c8be #8bd5ca #94e2d5
sky #04a5e5 #99d1db #91d7e3 #89dceb
sapphire #209fb5 #85c1dc #7dc4e4 #74c7ec
blue #1e66f5 #8caaee #8aadf4 #89b4fa
lavender #7287fd #babbf1 #b7bdf8 #b4befe
text #4c4f69 #c6d0f5 #cad3f5 #cdd6f4
subtext1 #5c5f77 #b5bfe2 #b8c0e0 #bac2de
subtext0 #6c6f85 #a5adce #a5adcb #a6adc8
overlay2 #7c7f93 #949cbb #939ab7 #9399b2
overlay1 #8c8fa1 #838ba7 #8087a2 #7f849c
overlay0 #9ca0b0 #737994 #6e738d #6c7086
surface2 #acb0be #626880 #5b6078 #585b70
surface1 #bcc0cc #51576d #494d64 #45475a
surface0 #ccd0da #414559 #363a4f #313244
base #eff1f5 #303446 #24273a #1e1e2e
mantle #e6e9ef #292c3c #1e2030 #181825
crust #dce0e8 #232634 #181926 #11111b
`;

/** The first block a selector opens, as name → value. */
function block(text: string, opens: string): Record<string, string> {
  const at = text.indexOf(opens);
  if (at < 0) throw new Error(`no block for ${opens}`);
  const body = text.slice(text.indexOf("{", at) + 1, text.indexOf("}", at));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
}

const palette = (f: string) => {
  const b = block(css, `[data-theme="${f}"] {`);
  return Object.fromEntries(Object.entries(b).map(([k, v]) => [k.replace(/^ctp-/, ""), v]));
};

test("all 104 Catppuccin values are the palette's", () => {
  const rows = PALETTE.trim()
    .split("\n")
    .map((row) => row.split(" "));
  expect(rows).toHaveLength(26);
  for (const [i, f] of FLAVOURS.entries()) {
    expect(palette(f)).toEqual(Object.fromEntries(rows.map((r) => [r[0], r[i + 1]])));
  }
  // The page before a theme is set is Latte by day and Mocha at night.
  expect(block(css, ":root,")).toEqual(block(css, '[data-theme="latte"] {'));
  expect(block(css, ":root:not([data-theme])")).toEqual(block(css, '[data-theme="mocha"] {'));
  expect(read("src/themes/CATPPUCCIN_LICENSE")).toContain("Copyright (c) 2021 Catppuccin");
});

function luminance(rgb: number[]): number {
  const [r = 0, g = 0, b = 0] = rgb.map((v) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** A colour as sRGB from 0 to 1: a hex or an oklch(). */
function rgb(colour: string): number[] {
  if (colour.startsWith("#"))
    return [1, 3, 5].map((i) => Number.parseInt(colour.slice(i, i + 2), 16) / 255);
  const [l = 0, c = 0, h = 0] = (colour.match(/[\d.]+/g) ?? []).map(Number);
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  return lin.map((v) => {
    const x = Math.min(1, Math.max(0, v));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  });
}

const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(rgb(a)), luminance(rgb(b))].sort((p, q) => q - p);
  return ((x ?? 0) + 0.05) / ((y ?? 0) + 0.05);
};

/** The pairs the page draws: body text on every surface, muted text on those it's used on, a button's words. */
const PAIRS: [string, string[]][] = [
  [
    "foreground",
    ["background", "card", "popover", "sidebar", "dock", "muted", "secondary", "accent"],
  ],
  // On accent too: a hovered or picked row, and the focused item's hint in a select (#554).
  ["muted-foreground", ["background", "card", "popover", "sidebar", "dock", "muted", "accent"]],
  // The threads that aren't open. In use, one is back to the text above.
  ["dim", ["sidebar"]],
  ["dim-muted", ["sidebar"]],
  ["accent-foreground", ["accent"]],
  ["primary-foreground", ["primary"]],
];

/** `top` over `under` at `share`, as a hex colour (a ghost button's hover tints the text colour over its surface). */
function tint(top: string, under: string, share: number): string {
  const [t, u] = [rgb(top), rgb(under)];
  const hex = t.map((v, i) =>
    Math.round(255 * (v * share + (u[i] ?? 0) * (1 - share)))
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${hex.join("")}`;
}

function checkAll(name: string, tokens: Record<string, string>) {
  // A ghost button's hover (`hover:bg-foreground/8`) shows on the surfaces it sits on, including the
  // rail, which is the accent's own colour, and the words a hover turns to (accent-foreground) still read on it.
  for (const on of ["background", "sidebar", "dock", "muted"]) {
    const [fg, surface] = [tokens.foreground ?? "", tokens[on] ?? ""];
    const hover = tint(fg, surface, 0.08);
    if (hover === tint(surface, surface, 1)) throw new Error(`${name}: no hover on ${on}`);
    const ratio = contrast(tokens["accent-foreground"] ?? "", hover);
    if (ratio < 4.5)
      throw new Error(`${name}: accent-foreground on a hovered ${on} is ${ratio.toFixed(2)}:1`);
  }
  // A bar's name on its strip, over a quarter of the kind's colour, and its sound on the rest of it (tracks.css).
  for (const kind of ["main", "voice", "title", "overlay", "sound", "captions"]) {
    const [hue, page, words] = [`track-${kind}`, "background", "foreground"].map((t) => {
      if (!tokens[t]) throw new Error(`${name}: no ${t}`);
      return tokens[t];
    }) as [string, string, string];
    const read = contrast(words, tint(hue, page, 0.26));
    if (read < 4.5) throw new Error(`${name}: a ${kind}'s name is ${read.toFixed(2)}:1`);
    if (kind !== "voice" && kind !== "sound") continue;
    const seen = contrast(tint(hue, words, 0.75), tint(hue, page, 0.18));
    if (seen < 3) throw new Error(`${name}: a ${kind}'s sound is ${seen.toFixed(2)}:1`);
  }
  for (const [fg, on] of PAIRS) {
    for (const bg of on) {
      const ratio = contrast(tokens[fg] ?? "", tokens[bg] ?? "");
      if (ratio < 4.5) throw new Error(`${name}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
    }
  }
}

test("body and muted text reach 4.5:1 on every surface, in every flavour", () => {
  const base = block(index, ":where(:root, [data-theme])");
  const dark = block(index, '[data-theme="mocha"] {');
  for (const f of FLAVOURS) {
    const p = palette(f);
    const map = f === "latte" ? base : { ...base, ...dark };
    const tokens = Object.fromEntries(
      Object.entries(map).map(([k, v]) => [k, p[v.match(/--ctp-(\w+)/)?.[1] ?? ""] ?? v]),
    );
    expect(Object.keys(tokens)).toContain("dock");
    checkAll(f, tokens);
  }
  // The pair the plan's review found failing in Latte isn't used.
  expect(contrast(palette("latte").subtext0 ?? "", palette("latte").surface0 ?? "")).toBeLessThan(
    4.5,
  );
});

test("Classic keeps today's palette, and it reads in light and dark", () => {
  const classic = read("src/themes/classic.css");
  const light = block(classic, '[data-theme="classic"] {');
  const dark = block(classic.slice(classic.indexOf("@media")), '[data-theme="classic"] {');
  for (const [name, t] of [
    ["classic light", light],
    ["classic dark", dark],
  ] as const) {
    checkAll(name, { ...t, dock: t.sidebar ?? "" });
  }
});

test("a look falls back to System for anything it doesn't know", () => {
  const prefs: Record<string, unknown> = { theme: "neon", font: 3, fontName: 7 };
  expect(lookOf((n) => prefs[n])).toEqual({ theme: "system", font: "system", custom: "" });
  expect(flavour("system", true)).toBe("mocha");
  expect(flavour("system", false)).toBe("latte");
  expect(flavour("frappe", false)).toBe("frappe");
});

test("picking a theme saves only the theme, and a font only the font (#553)", () => {
  resetPrefs();
  const none = () => {};
  const base = { theme: "latte", font: "system", custom: "" } as const;
  setPref("font", "serif"); // another window's pick, already here
  saveLook({ ...base, theme: "mocha" }, base, none);
  expect(lookOf()).toEqual({ theme: "mocha", font: "serif", custom: "" });
  setPref("theme", "frappe"); // and another window's theme
  saveLook({ ...base, font: "mono" }, base, none);
  expect(lookOf()).toEqual({ theme: "frappe", font: "mono", custom: "" });
  resetPrefs();
});

test("a pick another window has since changed still saves when picked again (#556)", () => {
  resetPrefs();
  const none = () => {};
  setPref("font", "serif"); // this window picked serif
  saveLook({ theme: "system", font: "serif", custom: "" }, undefined, none);
  setPref("font", "mono"); // another window picked mono; this one reads it fresh
  saveLook({ theme: "system", font: "serif", custom: "" }, undefined, none);
  expect(lookOf().font).toBe("serif");
  resetPrefs();
});

test("a custom font is used only when this computer has it", () => {
  // A family that isn't there draws in the fallback, at the fallback's width.
  const widths = (has: string) => (family: string) =>
    family.startsWith(`"${has}"`) ? 99 : (family.split(", ").at(-1)?.length ?? 0);
  expect(installed("Avenir Next", widths("Avenir Next"))).toBe(true);
  expect(installed("Nope Sans", widths("Avenir Next"))).toBe(false);
  expect(installed("  ", widths(""))).toBe(false);
  const look = { theme: "latte", font: "custom", custom: 'Evil"; }' } as const;
  expect(stackOf(look, () => true)).toStartWith('"Evil "');
  expect(stackOf({ ...look, custom: "Evil\\" }, () => true)).toStartWith('"Evil"');
  expect(stackOf(look, () => false)).toStartWith("system-ui");
  expect(stackOf({ ...look, font: "mono" })).toStartWith("ui-monospace");
});
