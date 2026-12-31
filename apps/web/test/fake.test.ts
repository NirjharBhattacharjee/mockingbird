import { expect, test } from "bun:test";
import { apply, type Item, type ServerMessage, type State } from "@mockingbird/wire";
import { fake } from "../src/dev/fake.ts";

/** Follows one thread through the fake the way the page does: `state` kept, items through `apply`. */
function follow(thread: string, hold?: () => boolean) {
  const t = fake({ delay: 1, hold });
  const seen: { state?: State; items: Item[] } = { items: [] };
  t.subscribe((m: ServerMessage) => {
    if (m.type === "state") seen.state = m.state;
    else seen.items = apply(seen.items, thread, m);
  });
  t.watch(thread);
  return { t, seen };
}

const until = async (ok: () => boolean) => {
  for (const end = Date.now() + 2000; !ok(); await Bun.sleep(5)) {
    if (Date.now() > end) throw new Error("timed out");
  }
};

test("the canned conversation has every kind of item", async () => {
  const { seen } = follow("t1");
  await until(() => seen.items.length > 0);
  const kinds = new Set(seen.items.map((i) => (i.kind === "tool" ? `tool ${i.state}` : i.kind)));
  for (const k of ["user", "text", "tool running", "tool done", "tool failed", "question", "end"]) {
    expect(kinds.has(k)).toBe(true);
  }
  const ends = seen.items.flatMap((i) => (i.kind === "end" ? [i.reason] : []));
  expect(ends).toEqual(["finished", "stopped", "failed"]);
});

test("a send streams a reply and ends the turn", async () => {
  const { t, seen } = follow("t4");
  await t.send("t4", { text: "Cut the pauses" });
  await until(() => seen.items.at(-1)?.kind === "end");
  const [user, reply, end] = seen.items;
  expect(user).toMatchObject({ kind: "user", text: "Cut the pauses" });
  expect(reply?.kind === "text" && reply.text).toContain("**Cut the pauses**");
  expect(end).toMatchObject({ kind: "end", reason: "finished" });
  await until(() => seen.state?.projects[1]?.threads[0]?.running === false);
});

test("answering the waiting question records the answer and lets the thread go on", async () => {
  const { t, seen } = follow("t1");
  await until(() => seen.items.length > 0);
  const question = seen.items.findLast((i) => i.kind === "question");
  if (question?.kind !== "question") throw new Error("no question");
  expect(question.answer).toBeUndefined();
  const answer = { allow: true as const, input: { answers: { "Which look?": "Warm film" } } };
  await t.answer("t1", { question: question.id, answer });
  await until(() => seen.items.at(-1)?.kind === "end");
  expect(seen.items.find((i) => i.id === question.id)).toMatchObject({ answer });
  expect(seen.state?.projects[0]?.threads.find((x) => x.id === "t1")?.waiting).toBe(false);
  await expect(t.answer("t1", { question: "nope", answer })).rejects.toThrow();
});

test("new projects and threads show up in the state, newest thread first", async () => {
  const { t, seen } = follow("none");
  const { project } = await t.newProject({ folder: "/Users/me/Movies/Edit two" });
  const { thread } = await t.newThread(project, { model: "opus", effort: "high" });
  await t.changeThread(thread, { title: "Captions" });
  await until(() => seen.state?.projects[0]?.threads[0]?.title === "Captions");
  expect(seen.state?.projects[0]?.name).toBe("Edit two");
  // Renaming left the model and the effort alone; null puts one back to the default.
  expect(seen.state?.projects[0]?.threads[0]).toMatchObject({ model: "opus", effort: "high" });
  await t.changeThread(thread, { model: null });
  await until(() => seen.state?.projects[0]?.threads[0]?.model === undefined);
  expect(seen.state?.projects[0]?.threads[0]?.effort).toBe("high");
  // A new one never takes the id of one that was already there.
  const ids = seen.state?.projects.flatMap((p) => [p.id, ...p.threads.map((x) => x.id)]) ?? [];
  expect(new Set(ids).size).toBe(ids.length);
});

test("stop ends a reply for good: no word and no second ending comes after it", async () => {
  const { t, seen } = follow("t4", () => true);
  await t.send("t4", { text: "Cut the pauses" });
  // Held before its last word, so the stop always lands while it's still being said.
  const said = () => seen.items.find((i) => i.kind === "text")?.text ?? "";
  await until(() => said().endsWith("the "));
  await t.stop("t4");
  await until(() => seen.items.at(-1)?.kind === "end");
  await Bun.sleep(30);
  expect(said()).not.toContain("result");
  expect(seen.items.flatMap((i) => (i.kind === "end" ? [i.reason] : []))).toEqual(["stopped"]);
  expect(seen.state?.projects[1]?.threads[0]?.running).toBe(false);
});

test("a new conversation starts as the latest one used, in its project and else anywhere (#413)", async () => {
  const t = fake({ delay: 1 });
  const agentOf = async (id: string) =>
    (await t.state()).projects.flatMap((p) => p.threads).find((x) => x.id === id)?.agent;
  // t2 is newer than t3, though t3 comes last in the list.
  await t.changeThread("t2", { agent: "scripted" });
  expect(await agentOf((await t.newThread("p1", {})).thread)).toBe("scripted");
  // A project with no conversation of its own takes the latest anywhere.
  const { project } = await t.newProject({ name: "New" });
  expect(await agentOf((await t.newThread(project, {})).thread)).toBe("scripted");
});

test("a fixed caption word is checked, made alone, and undone by going back, as on the server (#408)", async () => {
  const t = fake({ delay: 1 });
  const words = async () => (await t.captions("t2", "Interview")).words.map((w) => w.word);
  const heard = await words();
  const jemini = (await t.captions("t2", "Interview")).words[1];
  if (!jemini) throw new Error("no word");
  const fix = { op: "fix_word" as const, clip: jemini.clip, at: jemini.at, word: "Gemini" };
  const versions = async () => (await t.video("t2")).versions.length;
  const before = await versions();
  // Refused whole: nothing saved, no word changed.
  await expect(
    t.edit("t2", { video: "Interview", ops: [fix, { op: "captions", y: 0.5 }] }),
  ).rejects.toThrow("Fix one word at a time.");
  await expect(t.edit("t2", { video: "Interview", ops: [{ ...fix, at: 99 }] })).rejects.toThrow(
    "No word is said there",
  );
  expect(await versions()).toBe(before);
  expect(await words()).toEqual(heard);
  const was = (await t.video("t2")).versions[0]?.id ?? "";
  await t.edit("t2", { video: "Interview", ops: [fix] });
  expect((await words())[1]).toBe("Gemini");
  await t.back("t2", { version: was });
  expect(await words()).toEqual(heard);
});

test("a side chat is a new one each time, unnumbered, named by its first message (#664)", async () => {
  const t = fake({ delay: 1 });
  const a = (await t.newThread("p1", { side: true })).thread;
  const b = (await t.newThread("p1", { side: true })).thread;
  expect(a).not.toBe(b);
  await t.send(a, { text: "What changed?" });
  const titles = async () =>
    (await t.state()).projects
      .find((p) => p.id === "p1")
      ?.threads.filter((x) => x.side)
      .map((x) => x.title);
  expect((await titles())?.sort()).toEqual(["New thread", "What changed?"]);
});

test("a thread the agent works in isn't settled, nor its project archived, as on the server (#913)", async () => {
  const { t } = follow("t1");
  const settle = () => t.changeThread("t1", { archived: true });
  const archive = () => t.changeProject("p1", { archived: true });
  await expect(settle()).rejects.toThrow("Stop the agent before settling this thread.");
  await expect(archive()).rejects.toThrow("Stop the agent before archiving this project.");
  await t.stop("t1");
  await settle();
  await archive();
  const p = (await t.state()).projects.find((x) => x.id === "p1");
  expect([p?.archived, p?.threads.find((x) => x.id === "t1")?.archived]).toEqual([true, true]);
});

test("a clip heard before it's seen stays so when the clip before it is trimmed, and not once it's first", async () => {
  const t = fake({ delay: 1 });
  const heard = async () => {
    const clips = (await t.video("t2")).timelines[0]?.clips ?? [];
    return clips.flatMap((c) => (c.heard ? [[c.id, c.heard]] : []));
  };
  await t.edit("t2", { video: "Interview", ops: [{ op: "trim", id: "c2", to: 51 }] });
  expect(await heard()).toEqual([
    ["c2", { start: 12, length: 19.5, from: 30 }],
    ["c3", { start: 31.5, length: 9.5, from: 78.5 }],
  ]);
  await t.edit("t2", { video: "Interview", ops: [{ op: "move", id: "c3", index: 0 }] });
  expect(await heard()).toEqual([]);
});
