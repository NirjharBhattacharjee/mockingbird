import { expect, test } from "bun:test";
import { storeDraft, storedDraft } from "../src/lib/drafts.ts";

const store = () => {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};

test("a draft's text is kept by conversation, and an emptied one goes (#422)", () => {
  const s = store();
  storeDraft("t1", "Trim the intro", s);
  storeDraft("t2", "Other words", s);
  expect(storedDraft("t1", s)).toBe("Trim the intro");
  storeDraft("t1", "", s);
  expect(storedDraft("t1", s)).toBe("");
  expect([...s.m.keys()]).toEqual(["mockingbird:draft:t2"]);
});

test("storage that's missing or refuses loses the draft, never the page", () => {
  const refusing = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("full");
    },
    removeItem: () => {},
  };
  expect(() => storeDraft("t1", "x", refusing)).not.toThrow();
  expect(storedDraft("t1", refusing)).toBe("");
  expect(storedDraft("t1", undefined)).toBe("");
});
