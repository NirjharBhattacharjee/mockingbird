import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { backTo, crashLimit, reloadCrashed } from "../src/recover.ts";

const URL_NOW = "http://127.0.0.1:4100/?token=new";
/** A page whose process can end, and what was done about it. */
function page(o: { shown?: string; answer?: boolean; running?: boolean; gone?: boolean } = {}) {
  const did: string[] = [];
  const web = Object.assign(new EventEmitter(), {
    isDestroyed: () => !!o.gone,
    getURL: () => o.shown ?? "http://127.0.0.1:4100/#t1",
    reload: () => void did.push("reload"),
    loadURL: async (url: string) => void did.push(url),
  });
  reloadCrashed(web as never, {
    url: () => URL_NOW,
    running: () => o.running ?? true,
    ask: async ({ message }) => {
      did.push(message);
      return o.answer ?? true;
    },
    quit: () => void did.push("quit"),
  });
  const crash = async (reason = "oom") => {
    web.emit("render-process-gone", {}, { reason });
    // The answer comes first, and the load once the event is over.
    for (let i = 0; i < 2; i++) await new Promise((r) => setImmediate(r));
  };
  return { did, crash };
}
const KEEPS = "mockingbird's page keeps stopping";

test("a page that crashes is loaded again three times, then only when the person says so", async () => {
  const { did, crash } = page();
  for (let i = 0; i < 3; i++) await crash();
  expect(did).toEqual(["reload", "reload", "reload"]);
  await crash();
  await crash();
  expect(did.slice(3)).toEqual([KEEPS, "reload", KEEPS, "reload"]);
});

test("Quit quits, and a page that ends as it should, or with its window, is left alone", async () => {
  const quits = page({ answer: false });
  for (let i = 0; i < 4; i++) await quits.crash("crashed");
  expect(quits.did.slice(3)).toEqual([KEEPS, "quit"]);
  const { did, crash } = page();
  await crash("clean-exit");
  expect(did).toEqual([]);
  const closed = page({ gone: true });
  await closed.crash();
  expect(closed.did).toEqual([]);
});

test("nothing is loaded while the engine is stopped, and a page that never came gets the link", async () => {
  const stopped = page({ running: false });
  for (let i = 0; i < 5; i++) await stopped.crash();
  expect(stopped.did).toEqual([]); // nor asked: the engine's own question is there
  const early = page({ shown: "" });
  await early.crash();
  expect(early.did).toEqual([URL_NOW]);
});

test("a crash a minute later counts from the start again", () => {
  let now = 0;
  const may = crashLimit(() => now);
  expect([may(), may(), may(), may()]).toEqual([true, true, true, false]);
  now = 60_000;
  expect(may()).toBe(true);
});

test("a new engine's page opens at the thread that was open, with its own token", () => {
  expect(backTo(URL_NOW, "http://127.0.0.1:4000/#thread%201")).toBe(`${URL_NOW}#thread%201`);
  expect(backTo(URL_NOW, "http://127.0.0.1:4000/")).toBe(URL_NOW);
  expect(backTo(URL_NOW, "")).toBe(URL_NOW);
});
