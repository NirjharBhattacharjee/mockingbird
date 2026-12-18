import { expect, test } from "bun:test";
import { GRADE_DEFAULTS, type Grade } from "@mockingbird/wire";
import { changed } from "../src/lib/grade.ts";
import {
  anyDraft,
  type Draft,
  draftsOf,
  full,
  gone,
  moved,
  setDraft,
  settle,
  unsend,
} from "../src/lib/grade-draft.ts";

const g = (p: Partial<Grade>): Grade => ({ ...GRADE_DEFAULTS, ...p });
const look = g({ look: "warm-film" });
const both = g({ look: "warm-film", input: "slog3" });

test("a move back to what's saved is no draft; any other keeps the saved grade it came from", () => {
  expect(moved(undefined, look, look)).toBeUndefined();
  const d = moved(undefined, look, both);
  expect(d).toEqual({ g: { look: "warm-film", input: "slog3" }, base: { look: "warm-film" } });
  // A second move keeps the first one's base.
  expect(moved(d, look, g({ input: "slog3" }))?.base).toEqual({ look: "warm-film" });
});

test("a landing save clears a draft only if nothing moved since (#661)", () => {
  // Saved Warm film, then S-Log3 picked while that save was out.
  const d = { g: { look: "warm-film", input: "slog3" }, base: {}, sent: { look: "warm-film" } };
  // The server has the save, not the move since: the draft stays, moved on from what it saved.
  expect(settle(d, look)).toBe("rebase");
  // Nothing has landed yet.
  expect(settle(d, GRADE_DEFAULTS)).toBe("keep");
  // The server has all of it.
  expect(settle(d, both)).toBe("clear");
  // Something else changed the clip: the agent.
  expect(settle(d, g({ exposure: 1 }))).toBe("conflict");
  // A draft read back from storage is the same grade as the server's.
  const stored = JSON.parse(JSON.stringify({ g: { curve: "0/0 0.5/0.6 1/1" }, base: {} }));
  expect(settle(stored, full({ curve: "0/0 0.5/0.6 1/1" }))).toBe("clear");
});

test("drafts are kept per thread in storage, and an emptied thread leaves none", () => {
  const m = new Map<string, string>();
  const s = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
  setDraft("gd1", "Interview\nc1", { g: { look: "punchy" }, base: {} }, s);
  expect(JSON.parse(m.get("mockingbird:grade:gd1") ?? "{}")).toEqual({
    "Interview\nc1": { g: { look: "punchy" }, base: {} },
  });
  const before = draftsOf("gd1", s);
  expect(draftsOf("gd1", s)).toBe(before);
  setDraft("gd1", "Interview\nc1", undefined, s);
  expect(m.has("mockingbird:grade:gd1")).toBe(false);
  expect(draftsOf("gd1", s)).toEqual({});
});

test("a move back to what's saved while a save is out keeps the draft, and it lands on top (#671)", () => {
  // Saved: Warm film. Both picked and saved; moved back to Warm film before that save landed.
  const out = { g: changed(both), base: changed(look), sent: changed(both) };
  const d = moved(out, look, look);
  expect(d).toEqual({ g: { look: "warm-film" }, base: { look: "warm-film" }, sent: changed(both) });
  // The save lands as both: the move back stays, moved on from what landed.
  expect(settle(d as Draft, both)).toBe("rebase");
});

test("drafts of clips the video no longer has are gone; other videos' are left (#671)", () => {
  const drafts = {
    "Interview\nc1": { g: {}, base: {} },
    "Interview\nc2": { g: {}, base: {} },
    "Interview 2\nc9": { g: {}, base: {} },
  };
  expect(gone(drafts, "Interview", ["c1"])).toEqual(["Interview\nc2"]);
  expect(gone(drafts, "Interview", ["c1", "c2"])).toEqual([]);
});

test("a refused save leaves its drafts waiting on nothing, so the agent's change is a conflict (#671)", () => {
  const m = new Map<string, string>();
  const s = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
  // Saved nothing, sent Warm film, moved on to both; the save is refused.
  setDraft("gd2", "Interview\nc1", { g: changed(both), base: {}, sent: changed(look), by: 1 }, s);
  unsend("gd2", 1, s);
  const d = draftsOf("gd2", s)["Interview\nc1"] as Draft;
  expect(d).toEqual({ g: changed(both), base: {} });
  // The agent then sets Warm film: not the refused save landing.
  expect(settle(d, look)).toBe("conflict");
  setDraft("gd2", "Interview\nc1", undefined, s);
});

test("a refused older save leaves a newer save's marker alone (#693)", () => {
  const m = new Map<string, string>();
  const s = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
  const key = "Interview\nc1";
  // Save 1 is out, the clip moves on and save 2 goes; then save 1 is refused.
  setDraft("gd4", key, { g: changed(both), base: {}, sent: changed(both), by: 2 }, s);
  unsend("gd4", 1, s);
  expect(draftsOf("gd4", s)[key]?.sent).toEqual(changed(both));
  // Save 2's own refusal does clear it.
  unsend("gd4", 2, s);
  expect(draftsOf("gd4", s)[key]).toEqual({ g: changed(both), base: {} });
  setDraft("gd4", key, undefined, s);
});

test("closing asks about drafts kept from before a reload, before their thread is read (#671)", () => {
  const keys = ["mockingbird:colour-view"];
  const s = {
    get length() {
      return keys.length;
    },
    key: (i: number) => keys[i] ?? null,
  };
  expect(anyDraft(s)).toBe(false);
  keys.push("mockingbird:grade:gd3");
  expect(anyDraft(s)).toBe(true);
});
