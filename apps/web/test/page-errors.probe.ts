// Run by page-errors.integration.test.ts, never by `bun test` itself (the name has no .test):
// the tests named "fails" are meant to.
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { launch } from "./browser.ts";
import { serve } from "./serve.ts";

let chrome: Awaited<ReturnType<typeof launch>>;
let close: (() => Promise<void>) | undefined;
let url = "";
beforeAll(async () => {
  const served = await serve(async (req) => {
    const { pathname } = new URL(req.url);
    if (pathname === "/slow") await Bun.sleep(300);
    return pathname === "/broken" || pathname === "/slow"
      ? new Response("no", { status: 500 })
      : new Response("<!doctype html><link rel=icon href=data:,>", {
          headers: { "content-type": "text/html" },
        });
  });
  ({ chrome, close } = served);
  url = `http://127.0.0.1:${served.server.port}/`;
});
afterAll(() => close?.());

const THROW = `void setTimeout(() => { throw new Error("thrown late"); })`;

test("fails: console.error", async () => {
  await (await chrome.open(url)).eval(`console.error("said out loud")`);
});
test("fails: an uncaught exception, on a page the test closed", async () => {
  const page = await chrome.open(url);
  await page.eval(THROW);
  await page.eval("new Promise((r) => setTimeout(r, 50))");
  await page.close();
});
test("fails: an answer of 500", async () => {
  await (await chrome.open(url)).eval(`fetch("/broken").then(() => {})`);
});
test("fails: an expected error that never comes", async () => {
  (await chrome.open(url)).expectError(/never said/);
});
test("passes: an error expected, and one allowed that doesn't come", async () => {
  const page = await chrome.open(url);
  page.expectError(/^500 from .*\/broken$/);
  page.allowError(/never said/);
  await page.eval(`fetch("/broken").then(() => {})`);
});
test("passes: nothing carries over from the tests before", async () => {
  const page = await chrome.open(url);
  expect(await page.eval<number>("1 + 1")).toBe(2);
});

let shared: Awaited<ReturnType<typeof chrome.open>>;
test("passes: a page left open, with a request and a timer that fail once it's over", async () => {
  shared = await chrome.open(url);
  await shared.eval(`void fetch("/slow")`);
  await shared.eval(`void setTimeout(() => console.error("too late"), 300)`);
});
test("passes: the test after, which those errors aren't charged to", async () => {
  const page = await chrome.open(url);
  await page.eval("new Promise((r) => setTimeout(r, 600))");
});
test("fails: an error on a page an earlier test opened", async () => {
  await shared.eval(`console.error("said by the shared page")`);
});
