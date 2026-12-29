import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FACTS, openStore } from "../src/index.ts";

const dbPath = () => join(mkdtempSync(join(tmpdir(), "mockingbird-notes-")), "data.db");
const fact = (said: string, confirmed = false) => ({ said, confirmed });

test("the same words again renew a note, and never take the user's yes back", () => {
  const store = openStore(dbPath());
  expect(store.keepColourNote(fact("My phone goes blue"))?.id).toBe(1);
  expect(store.keepColourNote(fact("my  phone goes BLUE", true))).toMatchObject({
    ...{ id: 1, said: "My phone goes blue", confirmed: true },
  });
  expect(store.keepColourNote(fact("My phone goes blue. "))).toMatchObject({
    ...{ id: 1, said: "My phone goes blue", confirmed: true },
  });
  // As a liked grade they're another note, one for each video.
  const liked = (video: string, grade = "film warm at strength 1") =>
    store.keepColourNote({ ...fact("My phone goes blue"), liked: { video, grade } });
  expect([liked("a")?.id, liked("b")?.id, liked("a", "film moody at strength 1")?.id]).toEqual([
    2, 3, 2,
  ]);
  expect(store.colourNotes().map((n) => [n.id, n.confirmed, n.liked?.grade])).toEqual([
    [1, true, undefined],
    [2, false, "film moody at strength 1"],
    [3, false, "film warm at strength 1"],
  ]);
  store.close();
});

test("a grade the user said yes to stays as it is on an agent's word, date too", () => {
  const store = openStore(dbPath());
  const liked = (grade: string, confirmed: boolean) =>
    store.keepColourNote({ said: "nice", liked: { video: "a", grade }, confirmed });
  liked("film warm at strength 1", true);
  const before = store.colourNotes();
  expect(liked("film moody at strength 1", false)).toEqual(before[0]);
  expect(store.colourNotes()).toEqual(before);
  expect(liked("film moody at strength 1", true)?.liked?.grade).toBe("film moody at strength 1");
  store.close();
});

test("a full stop at the end doesn't make a second note, and another word does", () => {
  const store = openStore(dbPath());
  const ids = ["cream walls", "Cream walls.", "cream walls !", "cream walls…", "cream walls?!"];
  expect(ids.map((said) => store.keepColourNote(fact(said))?.id)).toEqual([1, 1, 1, 1, 1]);
  expect(store.keepColourNote(fact("ঘরটা নীল"))?.id).toBe(2);
  // Nor in another script, nor a joiner that changes nothing to see.
  expect(store.keepColourNote(fact("ঘরটা নীল।"))?.id).toBe(2);
  expect(store.keepColourNote(fact("ঘরটা নীল\u200D"))?.id).toBe(2);
  expect(store.keepColourNote(fact("cream walls, not white"))?.id).toBe(3);
  expect(
    ["دیوار سفید", "دیوار سفید۔", "壁は白", "壁は白。"].map(
      (s) => store.keepColourNote(fact(s))?.id,
    ),
  ).toEqual([4, 4, 5, 5]);
  store.close();
});

test("one fact too many is refused and nothing goes, but not a renewal or a liked grade", () => {
  const store = openStore(dbPath());
  for (let i = 1; i <= FACTS; i++) store.keepColourNote(fact(`fact ${i}`));
  const before = store.colourNotes();
  expect(store.keepColourNote(fact("one more"))).toBeUndefined();
  expect(store.colourNotes()).toEqual(before);
  expect(store.keepColourNote(fact("Fact 3", true))?.id).toBe(3);
  const liked = { video: "a", grade: "by hand" };
  expect(store.keepColourNote({ ...fact("nice"), liked })?.id).toBe(FACTS + 1);
  store.close();
});

test("a forgotten note's number isn't given out again, in a file opened again too", () => {
  const path = dbPath();
  const store = openStore(path);
  store.keepColourNote(fact("one"));
  store.keepColourNote(fact("two"));
  expect(store.removeColourNote(2)?.said).toBe("two");
  expect(store.removeColourNote(2)).toBeUndefined();
  store.close();
  const again = openStore(path);
  expect(again.keepColourNote(fact("three"))?.id).toBe(3);
  again.close();
});

test("a data.db an older mockingbird set back to version 4 keeps its notes", () => {
  const path = dbPath();
  const store = openStore(path);
  store.keepColourNote(fact("kept", true));
  const before = store.colourNotes();
  store.close();
  const old = new Database(path);
  old.run("PRAGMA user_version = 4");
  old.close();
  const again = openStore(path);
  expect(again.colourNotes()).toEqual(before);
  again.close();
});
