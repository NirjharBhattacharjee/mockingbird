import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captionStyle } from "@mockingbird/captions";
import { wordCaptions } from "../src/captions/cues.ts";
import { defaultsNote } from "../src/render/defaults.ts";

/** What a render's last line says of the captions and texts (#977). Nothing is drawn. */
const dir = mkdtempSync(join(tmpdir(), "mb-defaults-"));
const saved = { home: process.env.MOCKINGBIRD_HOME, chrome: process.env.MOCKINGBIRD_CHROME };
const set = (home?: string, chrome?: string) => {
  for (const [k, v] of [
    ["MOCKINGBIRD_HOME", home],
    ["MOCKINGBIRD_CHROME", chrome],
  ] as const)
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
};
beforeAll(() => {
  mkdirSync(join(dir, "fonts"));
  writeFileSync(join(dir, "fonts", "Inter[opsz,wght].ttf"), "");
  // Any program that runs: a Chrome is only looked for.
  set(dir, process.execPath);
});
afterAll(() => {
  set(saved.home, saved.chrome);
  rmSync(dir, { recursive: true, force: true });
});

const LIT = "1\n00:00:00,000 --> 00:00:02,000\nhello <00:00:01,000>there";
type Edit = Parameters<typeof defaultsNote>[0];
const note = (asked: Edit["asked"] = {}, more: Partial<Edit> = {}) =>
  defaultsNote({
    ...{ clips: [], inserts: [], texts: [], captions: LIT, asked },
    style: captionStyle(asked.style),
    fields: { style: "captions.style", y: "captions.y" },
    ...more,
  });

test("captions nobody styled are named, with the fields that change them", async () => {
  expect(await note()).toBe(
    "\nDefaults used: captions in Inter with the spoken word yellow (`captions.style`), at 0.7 of the height (`captions.y`).",
  );
});

test("only what was left unset is said", async () => {
  expect(await note({ style: "creator", y: 0.6 })).toBe("");
  expect(await note({ style: { look: "art-deco" }, y: 0.6 })).toBe("");
  expect(await note({ style: "creator" })).toBe(
    "\nDefaults used: captions at 0.7 of the height (`captions.y`).",
  );
  expect(await note({ style: { active: "#ff0000" }, y: 0.6 })).toBe(
    "\nDefaults used: captions in Inter (`captions.style`).",
  );
  // No word is lit, so none is yellow.
  const plain = { captions: LIT.replace(/<.*>/, "") };
  expect(await note({ y: 0.6 }, plain)).not.toContain("yellow");
});

test("no captions, or no Chrome to draw them, says nothing of them", async () => {
  expect(await note({}, { captions: undefined })).toBe("");
  process.env.MOCKINGBIRD_CHROME = join(dir, "none");
  expect(await note()).toBe("");
  process.env.MOCKINGBIRD_CHROME = process.execPath;
});

test("a text with no y is named only while captions show at its height", async () => {
  const text = (more: object) => ({
    texts: [{ name: "text t1", from: 0, to: 1, ...more }],
  });
  const over = "text t1 drawn over the captions, at 0.7 too (its `y`)";
  expect(await note({}, text({}))).toContain(over);
  expect(await note({}, text({ y: 0.7 }))).not.toContain("text t1");
  expect(await note({}, text({ from: 3, to: 4 }))).not.toContain("text t1");
  expect(await note({ y: 0.4 }, text({}))).not.toContain("text t1");
});

test("punctuation taken off a word is told", () => {
  const word = (w: string) => ({ word: ` ${w}`, startMs: 0, endMs: 400 });
  const trims = (w: string) => {
    let told = false;
    const onTrim = () => {
      told = true;
    };
    wordCaptions([{ from: 0, to: 1 }], [[word(w)]], { onTrim });
    return told;
  };
  expect(trims("well,")).toBe(true);
  expect(trims("well?")).toBe(false);
});

test("a project's sound at the usual loudness is told, with the field that changes it", async () => {
  expect(await note({}, { captions: undefined, levelled: true })).toBe(
    "\nDefaults used: sound aimed at -14 LUFS (`loudness`).",
  );
});
