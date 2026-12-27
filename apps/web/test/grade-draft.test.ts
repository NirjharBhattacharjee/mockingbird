import { expect, test } from "bun:test";
import { GRADE_DEFAULTS, type Grade } from "@mockingbird/wire";
import { changed } from "../src/lib/grade.ts";
import {
  anyDraft,
  clipKey,
  type Draft,
  draftsOf,
  dropGrades,
  follow,
  full,
  land,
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

const storage = () => {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};
const clip = (id: string, label: string) => ({ id, label });

test("a draft is hidden, not dropped, while no clip of its id and file name is there (#952)", () => {
  const s = storage();
  const draft = { g: changed(look), base: {} };
  const key = clipKey("Interview", "c8", "take 1");
  setDraft("gd5", key, draft, s);
  setDraft("gd5", clipKey("Interview 2", "c9", "other"), draft, s);
  // Deleted: hidden. Another video's is left alone.
  follow("gd5", "Interview", [], s);
  expect(draftsOf("gd5", s)[key]).toEqual({ ...draft, away: true });
  expect(draftsOf("gd5", s)[clipKey("Interview 2", "c9", "other")]).toEqual(draft);
  // A new clip given the old id, from another file, doesn't get it.
  follow("gd5", "Interview", [clip("c8", "take 2")], s);
  expect(draftsOf("gd5", s)[clipKey("Interview", "c8", "take 2")]).toBeUndefined();
  expect(draftsOf("gd5", s)[key]?.away).toBe(true);
  // An undo brings it back.
  follow("gd5", "Interview", [clip("c8", "take 1")], s);
  expect(draftsOf("gd5", s)[key]).toEqual(draft);
  dropGrades("gd5", s);
});

test("a draft from before file names were kept takes its clip's (#952)", () => {
  const s = storage();
  const draft = { g: changed(look), base: {} };
  setDraft("gd6", "Interview\nc1", draft, s);
  follow("gd6", "Interview", [clip("c1", "take 1")], s);
  expect(draftsOf("gd6", s)).toEqual({ [clipKey("Interview", "c1", "take 1")]: draft });
  dropGrades("gd6", s);
});

test("closing doesn't ask about a grade that's saved, deleted or hidden (#952)", () => {
  // Other tests' drafts stay cached in this page, so each case is read from an emptied one.
  const s = storage();
  const key = clipKey("Interview", "c1", "take 1");
  const sent = { g: changed(look), base: {}, sent: changed(look), by: 7 };
  dropGrades("gd1", s);
  expect(anyDraft(s)).toBe(false);
  // Item 1: the save lands.
  setDraft("gd7", key, sent, s);
  expect(anyDraft(s)).toBe(true);
  land("gd7", 7, s);
  expect(anyDraft(s)).toBe(false);
  // Moved since: asked about again.
  setDraft("gd7", key, { ...draftsOf("gd7", s)[key], g: changed(both), base: {} }, s);
  expect(anyDraft(s)).toBe(true);
  // Item 2: the conversation is deleted.
  dropGrades("gd7", s);
  expect(anyDraft(s)).toBe(false);
  expect(s.length).toBe(0);
  // One kept from before a reload, in a thread not opened since.
  s.setItem("mockingbird:grade:gd8", JSON.stringify({ [key]: { ...sent, landed: true } }));
  expect(anyDraft(s)).toBe(false);
  s.setItem("mockingbird:grade:gd9", JSON.stringify({ [key]: sent }));
  expect(anyDraft(s)).toBe(true);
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
