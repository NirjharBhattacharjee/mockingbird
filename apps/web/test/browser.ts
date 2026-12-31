import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { removeDir } from "../../../packages/versions/src/remove.ts";
import { askFirst, expectPageError, pageError, testNow } from "./page-errors.ts";

export { removeDir };

/**
 * Moves a file or a folder. Windows won't while something has it, or a file in it, open: the
 * ffmpeg making a still of a clip, or the server listing a project's versions. So it's tried
 * again for five seconds.
 */
export async function move(from: string, to: string): Promise<void> {
  for (let tries = 50; ; tries--) {
    try {
      return renameSync(from, to);
    } catch (error) {
      const { code = "" } = error as NodeJS.ErrnoException;
      if (!tries || !["EBUSY", "EPERM", "EACCES"].includes(code)) throw error;
      await Bun.sleep(100);
    }
  }
}

/**
 * The pinned headless Chrome, driven over its DevTools pipe, for the page's
 * browser tests. packages/motion's launchChrome isn't used: it shuts every
 * page off from the network, loopback included, and these pages need their
 * server on 127.0.0.1.
 */

/** MOCKINGBIRD_CHROME, or the one `mockingbird models pull chrome` put in ~/.mockingbird/bin. */
export function chromePath(): string {
  if (process.env.MOCKINGBIRD_CHROME) return process.env.MOCKINGBIRD_CHROME;
  const bin = join(process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird"), "bin");
  for (const version of existsSync(bin) ? readdirSync(bin) : []) {
    if (!version.startsWith("chrome-headless-shell-")) continue;
    for (const build of readdirSync(join(bin, version))) {
      const exe = process.platform === "win32" ? ".exe" : "";
      const program = join(bin, version, build, `chrome-headless-shell${exe}`);
      if (existsSync(program)) return program;
    }
  }
  throw new Error("No Chrome: run `mockingbird models pull chrome`, or set MOCKINGBIRD_CHROME.");
}

/**
 * A page expression, true once a draft asked for over the video whose src was `before` is the
 * one shown and loaded. Each part alone is true in a gap: while the draft is made the progress
 * bar takes the place of "from before the last change", and between the draft's end and the
 * page fetching it the bar is gone and the old video, stale, is back. A seek then lands on the
 * video about to be replaced.
 */
export const rendered = (before: string) => `(() => {
  const v = document.querySelector("video");
  return !!v && v.src !== ${JSON.stringify(before)} && v.readyState >= 1
    && !document.querySelector('[role="progressbar"]')
    && !document.body.innerText.includes("from before the last change");
})()`;

/** Builds the page into apps/web/dist. */
export function buildPage(): string {
  const built = Bun.spawnSync([process.execPath, join(import.meta.dir, "..", "build.ts")]);
  if (built.exitCode !== 0) throw new Error(`build failed: ${built.stderr.toString()}`);
  return join(import.meta.dir, "..", "dist");
}

export type Page = {
  /** A JavaScript expression's value in the page. */
  eval<T = unknown>(expression: string): Promise<T>;
  /** Waits until `expression` is truthy in the page. */
  until(expression: string, timeout?: number): Promise<void>;
  /** Clicks the first `selector` whose text includes `text`. */
  click(text: string, selector?: string): Promise<void>;
  /** Types into the element `selector` picks, as a person would. */
  type(selector: string, text: string): Promise<void>;
  /** Types into whatever has the keyboard's focus, without moving it. */
  text(text: string): Promise<void>;
  /** Presses and lets go of a key, wherever the keyboard's focus is. */
  key(name: "Tab" | "Enter" | "Escape" | "ArrowLeft" | "ArrowRight" | " "): Promise<void>;
  /** The left mouse button going down or up at a point, or the mouse moving there with it held. */
  mouse(kind: "down" | "move" | "up", x: number, y: number): Promise<void>;
  /** Files (by path) or text dragged in from outside the page, over a point, and let go there. */
  drag(x: number, y: number, data: { files?: string[]; text?: string }): Promise<void>;
  /** The mouse wheel turned at a point: up is negative. */
  wheel(x: number, y: number, by: number): Promise<void>;
  /** Width, height, and whether the system is dark or has forced colours, as the page sees it. */
  view(o: { width: number; height: number; dark?: boolean; forcedColors?: boolean }): Promise<void>;
  goto(url: string): Promise<void>;
  /** Fails the next request whose address has `part` in it, as a machine off the network does. Not a socket's. */
  cut(part: string): Promise<void>;
  /** Runs `script` in every page loaded from now on, before the page's own. */
  first(script: string): Promise<void>;
  /** Says this test makes the page log an error like `like`; one it never logs fails the test (page-errors.ts). */
  expectError(like: RegExp): void;
  /** Says the page may log an error like `like` in this test, for one that comes only if it's quick enough. */
  allowError(like: RegExp): void;
  /** Closes the page, so nothing it has pending runs after the next test starts. */
  close(): Promise<void>;
  shot(path: string): Promise<void>;
  /** The page as it is now, as a PNG; or a part of it, made for speed and not for size. */
  png(part?: { x: number; y: number; width: number; height: number }): Promise<Buffer>;
};

type Event = {
  requestId?: string;
  request?: { method: string; url: string };
  response?: { status: number; url: string };
  type?: string;
  errorText?: string;
  args?: { value?: unknown; description?: string }[];
  exceptionDetails?: { text: string; exception?: { description?: string } };
};

/** What a page has done since it was opened, for a wait that times out to say. */
type Heard = {
  /** Its last console errors. */
  errors: string[];
  /** The requests it's still waiting on, by their ids. */
  pending: Map<string, string>;
  /** Its last requests that got no answer, each with Chrome's reason. */
  failed: { what: string; type?: string; why: string }[];
  /** The test each request it's waiting on was asked in, by its id. */
  asked: Map<string, number>;
  /** The test that last drove it. */
  test: number;
};

/**
 * The machine lost its network for a moment, as a CI one does (#1068, #1276): what Chrome was
 * fetching then fails, from this machine too. Or it had no socket to give for a moment, as a
 * Windows one does. The page and its server had no part in it.
 */
const OFFLINE = /^net::ERR_(NETWORK_CHANGED|INTERNET_DISCONNECTED|NO_BUFFER_SPACE)$/;

/** How long Chrome has to answer a command, in ms: a crashed page never does. Less than a test has. */
const ANSWER = 30_000;

/** Keeps what `Heard` holds. */
function heed(method: string, e: Event, heard: Heard) {
  const { errors, pending, failed, asked } = heard;
  const id = e.requestId ?? "";
  const error = (text: string) => {
    pageError(text.slice(0, 500), asked.get(id) ?? heard.test);
    if (errors.push(text.slice(0, 500)) > 10) errors.shift();
  };
  if (method === "Network.requestWillBeSent") {
    pending.set(id, `${e.request?.method} ${e.request?.url.slice(0, 200)}`);
    asked.set(id, heard.test);
  }
  if (method === "Network.loadingFailed") {
    const what = pending.get(id) ?? "a request from before";
    if (failed.push({ what, type: e.type, why: e.errorText ?? "" }) > 10) failed.shift();
  }
  if (method === "Network.responseReceived" && (e.response?.status ?? 0) >= 400)
    error(`${e.response?.status} from ${e.response?.url}`);
  if (method === "Runtime.consoleAPICalled" && e.type === "error")
    error((e.args ?? []).map((a) => a.description ?? String(a.value)).join(" "));
  // Not on Windows, where a crashed page only stops answering.
  if (method === "Inspector.targetCrashed") error("the page crashed");
  if (method === "Runtime.exceptionThrown")
    error(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text ?? "");
  if (method === "Network.loadingFinished" || method === "Network.loadingFailed") {
    pending.delete(id);
    asked.delete(id);
  }
}

/** A page expression: the address, and the text of each panel and dialog on screen. */
const SEEN = `[location.href + " ready=" + document.documentElement.dataset.ready,
  ...[...document.querySelectorAll('[role="tabpanel"], [role="dialog"]')]
    .filter((e) => e.checkVisibility())
    .map((e) => (e.id || e.getAttribute("role")) + ": " + e.innerText.slice(0, 300)),
  "body: " + document.body.innerText.slice(0, 600)].join("\\n")`;

export async function launch(): Promise<{
  open(url: string): Promise<Page>;
  close(): Promise<void>;
}> {
  const profile = mkdtempSync(join(tmpdir(), "web-chrome-"));
  const proc = spawn(
    chromePath(),
    [
      "--remote-debugging-pipe",
      "--no-sandbox",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--hide-scrollbars",
      "--force-color-profile=srgb",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  const input = proc.stdio[3] as Writable;
  const output = proc.stdio[4] as Readable;
  let id = 0;
  const waiting = new Map<number, (m: { result?: unknown; error?: { message: string } }) => void>();
  // Set once Chrome is gone, so a command fails instead of waiting for an answer that can't come.
  let gone: Error | undefined;
  const fail = (error: Error) => {
    gone ??= error;
    for (const answer of waiting.values()) answer({ error: { message: gone.message } });
    waiting.clear();
  };
  proc.once("exit", () => fail(new Error("Chrome exited")));
  proc.once("error", fail);
  // A write to a Chrome that just died fails here; its exit, right behind, fails the command.
  input.on("error", () => {});
  let parts: Buffer[] = [];
  // Each page's events, for what a wait that times out says.
  const heard = new Map<string, (method: string, params: unknown) => void>();
  output.on("data", (chunk: Buffer) => {
    let at = 0;
    for (let end = chunk.indexOf(0, at); end !== -1; end = chunk.indexOf(0, at)) {
      parts.push(chunk.subarray(at, end));
      const m = JSON.parse(Buffer.concat(parts).toString());
      parts = [];
      at = end + 1;
      if (m.method) heard.get(m.sessionId)?.(m.method, m.params);
      waiting.get(m.id)?.(m);
      waiting.delete(m.id);
    }
    if (at < chunk.length) parts.push(chunk.subarray(at));
  });
  const send = <T>(method: string, params: object = {}, sessionId?: string) =>
    new Promise<T>((resolve, reject) => {
      if (gone) return reject(new Error(`${method}: ${gone.message}`));
      const n = ++id;
      const late = setTimeout(() => {
        waiting.delete(n);
        reject(new Error(`${method}: no answer from Chrome in ${ANSWER / 1000} s`));
      }, ANSWER);
      waiting.set(n, (m) => {
        clearTimeout(late);
        if (m.error) reject(new Error(`${method}: ${m.error.message}`));
        else resolve(m.result as T);
      });
      input.write(`${JSON.stringify({ id: n, method, params, sessionId })}\0`);
    });

  /** Each page's way out of the check after a test, for when Chrome closes. */
  const asks: (() => void)[] = [];
  const open = async (url: string): Promise<Page> => {
    const { targetId } = await send<{ targetId: string }>("Target.createTarget", {
      url: "about:blank",
    });
    const { sessionId: s } = await send<{ sessionId: string }>("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    // Motion on, whatever the machine says: GitHub's macOS image turns on Reduce motion, which
    // makes every transition 0 ms, so a test of one would pass on Linux and fail there.
    const media = (dark: boolean, forced = false) =>
      send(
        "Emulation.setEmulatedMedia",
        {
          features: [
            { name: "prefers-color-scheme", value: dark ? "dark" : "light" },
            { name: "prefers-reduced-motion", value: "no-preference" },
            { name: "forced-colors", value: forced ? "active" : "none" },
          ],
        },
        s,
      );
    await media(false);
    const state: Heard = {
      errors: [],
      pending: new Map(),
      failed: [],
      asked: new Map(),
      test: testNow(),
    };
    const { errors, pending, failed } = state;
    let cut: string | undefined;
    heard.set(s, (method, params) => {
      const e = params as Event;
      heed(method, e, state);
      if (method === "Inspector.targetCrashed") answered(); // it has no answer to wait for
      if (method !== "Fetch.requestPaused") return;
      const { requestId } = e;
      const fails = cut !== undefined && e.request?.url.includes(cut);
      if (fails) cut = undefined;
      const [what, how] = fails
        ? ["Fetch.failRequest", { requestId, errorReason: "InternetDisconnected" }]
        : ["Fetch.continueRequest", { requestId }];
      // A page closed or left meanwhile has no such request any more.
      send(what as string, how as object, s).catch(() => {});
    });
    await send("Runtime.enable", {}, s);
    await send("Network.enable", {}, s);
    const answered = askFirst(() => send("Runtime.evaluate", { expression: "0" }, s));
    asks.push(answered);
    const page: Page = {
      eval: async <T>(expression: string) => {
        const r = await send<{ result: { value: T }; exceptionDetails?: { text: string } }>(
          "Runtime.evaluate",
          { expression, awaitPromise: true, returnByValue: true },
          s,
        );
        if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.text}`);
        return r.result.value;
      },
      until: async (expression, timeout = 10_000) => {
        // A page that crashed never answers, and mustn't hold the wait past its time (#1276).
        const late = Bun.sleep(timeout + 2000).then(() => false);
        for (const end = Date.now() + timeout; ; await Bun.sleep(20)) {
          const met = page.eval(`!!(${expression})`).catch(() => false);
          if (await Promise.race([met, late])) return;
          if (Date.now() <= end) continue;
          // A page too stuck to answer must not hang the failure that says so.
          const seen = await Promise.race([
            page.eval<string>(SEEN).catch((e) => `the page can't be read: ${e.message}`),
            Bun.sleep(2000).then(() => "the page doesn't answer"),
          ]);
          throw new Error(
            [
              `timed out waiting for ${expression}`,
              seen,
              `console errors: ${errors.join("\n  ") || "none"}`,
              `requests failed: ${failed.map((f) => `${f.what}: ${f.why}`).join("\n  ") || "none"}`,
              `requests not finished: ${[...pending.values()].join("\n  ") || "none"}`,
            ].join("\n"),
          );
        }
      },
      click: async (text, selector = "button") => {
        const found = `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)}))`;
        // A dialog's button can wait for what the dialog says (#1070): a press before that does nothing.
        await page.until(`(${found} ?? { disabled: true }).disabled !== true`);
        await page.eval(`${found}.click()`);
      },
      type: async (selector, text) => {
        await page.until(`document.querySelector(${JSON.stringify(selector)})`);
        await page.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`);
        await send("Input.insertText", { text }, s);
      },
      text: async (text) => {
        await send("Input.insertText", { text }, s);
      },
      key: async (name) => {
        const windowsVirtualKeyCode = {
          Tab: 9,
          Enter: 13,
          Escape: 27,
          ArrowLeft: 37,
          ArrowRight: 39,
          " ": 32,
        }[name];
        const code = name === " " ? "Space" : name;
        for (const type of ["rawKeyDown", "keyUp"]) {
          await send("Input.dispatchKeyEvent", { type, key: name, code, windowsVirtualKeyCode }, s);
        }
      },
      mouse: async (kind, x, y) => {
        const type = { down: "mousePressed", move: "mouseMoved", up: "mouseReleased" }[kind];
        const held = { button: "left", buttons: kind === "up" ? 0 : 1, clickCount: 1 };
        await send("Input.dispatchMouseEvent", { type, x, y, ...held }, s);
      },
      drag: async (x, y, { files, text }) => {
        const items = text === undefined ? [] : [{ mimeType: "text/plain", data: text }];
        const data = { items, ...(files && { files }), dragOperationsMask: 1 };
        for (const type of ["dragEnter", "dragOver", "drop"]) {
          await send("Input.dispatchDragEvent", { type, x, y, data }, s);
        }
      },
      wheel: async (x, y, by) => {
        const turn = { type: "mouseWheel", x, y, deltaX: 0, deltaY: by };
        await send("Input.dispatchMouseEvent", turn, s);
      },
      view: async ({ width, height, dark = false, forcedColors }) => {
        await send(
          "Emulation.setDeviceMetricsOverride",
          { width, height, deviceScaleFactor: 2, mobile: width < 600 },
          s,
        );
        await media(dark, forcedColors);
      },
      goto: async (to) => {
        for (let tries = 1; ; tries++) {
          failed.length = 0;
          const { errorText } = await send<{ errorText?: string }>("Page.navigate", { url: to }, s);
          // Without its script a page stays blank, with no error (#1276). By this event it has run, or failed.
          if (!errorText)
            await page.until(
              `performance.getEntriesByType("navigation")[0]?.domContentLoadedEventEnd > 0`,
            );
          const script = failed.find((f) => f.type === "Script" && OFFLINE.test(f.why));
          const why = errorText ?? (script && `${script.what}: ${script.why}`);
          if (!why) return;
          // Any other error is the page's own.
          if (!OFFLINE.test(errorText ?? script?.why ?? "") || tries === 5)
            throw new Error(`${to.replace(/[?#].*/, "")} didn't load: ${why}`);
          await Bun.sleep(200);
        }
      },
      cut: async (part) => {
        cut = part;
        await send("Fetch.enable", {}, s);
      },
      first: async (source) => {
        // Without it Chrome takes the script and never runs it.
        await send("Page.enable", {}, s);
        await send("Page.addScriptToEvaluateOnNewDocument", { source }, s);
      },
      expectError: (like) => expectPageError(like, true),
      allowError: (like) => expectPageError(like, false),
      close: async () => {
        answered();
        await send("Target.closeTarget", { targetId }).catch(() => {});
      },
      shot: async (path) => {
        await Bun.sleep(150); // let a transition finish
        writeFileSync(path, await page.png());
      },
      png: async (part) => {
        const how = part ? { clip: { ...part, scale: 1 }, optimizeForSpeed: true } : {};
        const { data } = await send<{ data: string }>("Page.captureScreenshot", how, s);
        return Buffer.from(data, "base64");
      },
    };
    await page.goto(url);
    // Whatever a test does with the page makes what it logs next that test's.
    const driven = Object.entries(page).map(([name, act]) => [
      name,
      (...args: unknown[]) => {
        state.test = testNow();
        return (act as (...args: unknown[]) => unknown)(...args);
      },
    ]);
    return Object.fromEntries(driven) as Page;
  };

  const close = async () => {
    for (const answered of asks.splice(0)) answered();
    // A Chrome that has already exited, or never started, has no exit left to wait for.
    if (!gone && proc.exitCode === null && proc.signalCode === null) {
      const exited = new Promise((r) => proc.once("exit", r));
      // Asked to quit, Chrome ends its own GPU and renderer processes. Killed, on Windows they
      // live on a moment and keep the profile locked (EBUSY, #466).
      // The hook calling this also removes the profile after: the web tests run with 20 s, not 5 (#929).
      send("Browser.close").catch(() => {});
      const quit = await Promise.race([exited.then(() => true), Bun.sleep(3000).then(() => false)]);
      if (!quit && process.platform === "win32" && proc.pid !== undefined) {
        await Bun.spawn(["taskkill", "/pid", String(proc.pid), "/T", "/F"]).exited;
      } else if (!quit) proc.kill("SIGKILL");
      await exited;
    }
    await removeDir(profile);
  };
  try {
    await send("Browser.getVersion");
  } catch (error) {
    await close();
    throw error;
  }
  return { open, close };
}

/**
 * Opens the menu behind the button `button` picks and picks the item whose name or words include
 * `item`, as the keyboard does: a scripted click opens no menu.
 */
export async function pickIn(page: Page, button: string, item: string) {
  const on = `document.querySelector(${JSON.stringify(button)})`;
  await page.until(`${on} && !${on}.disabled`);
  await page.eval(
    `${on}.focus(), ${on}.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }))`,
  );
  const found = `[...document.querySelectorAll('[role^="menuitem"]')].find((m) => (m.ariaLabel ?? m.textContent).includes(${JSON.stringify(item)}))`;
  await page.until(found);
  await page.eval(`${found}.click()`);
  await page.until(`!document.querySelector('[role="menu"]')`);
}

/** Starts a thread in the project called `name`: at once when it's the one showing, else from the menu that asks which. */
export async function newThreadIn(page: Page, name: string) {
  const label = JSON.stringify(`New thread in ${name}`);
  const one = `#sidebar button[aria-label=${label}]`;
  if (await page.eval<boolean>(`!!document.querySelector(${JSON.stringify(one)})`))
    return page.click("", one);
  await pickIn(page, "#sidebar [data-new-thread]", `New thread in ${name}`);
}

/** Shows one project alone, or every one with "All projects". */
export const showOnly = (page: Page, name: string) =>
  pickIn(page, '#sidebar button[aria-label^="Showing "]', name);

/** The open thread's row in the list, when it's in the project called `name`. */
export const openIn = (name: string) =>
  `document.querySelector("#sidebar [aria-current=page]")?.innerText.includes(${JSON.stringify(name)})`;

/** Text a user could read that names a git idea. */
export const GIT_WORDS = /\b(commit|branch|merge|sha|worktree|repository)\b/i;

/** Presses the Colour tab's Save grade (#661), when there is one. */
export const saveGrade = (page: Page) =>
  page.eval(
    `[...document.querySelectorAll("#dock button")].find((b) => b.textContent.includes("Save grade"))?.click()`,
  );

/** A page expression, true when the Colour tab has nothing unsaved or saving and the agent isn't working. */
export const SETTLED = `!/Saving|Unsaved|agent is working/.test(document.querySelector("#dock [role=status]")?.textContent ?? "")`;

/**
 * Opens the dock if it's shut (Cmd or Ctrl+J) and picks a tab in it: "Timeline", "Colour" for the
 * grading page used last, or a page by its name.
 */
export async function dockShows(page: Page, name: string) {
  const tab =
    name === "Colour"
      ? `document.querySelector('#dock [data-view="' + (sessionStorage.getItem("mockingbird:colour-view") ?? "basic") + '"]')`
      : `[...document.querySelectorAll('#dock [data-view]')].find((t) => t.firstChild.textContent === ${JSON.stringify(name)})`;
  await page.until(`document.querySelector("#dock")`);
  await page.eval(
    `void (document.querySelector('#dock[data-open="true"]') || document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "j", ...(/Mac/.test(navigator.userAgent) ? { metaKey: true } : { ctrlKey: true }) })))`,
  );
  await page.until(tab);
  await page.eval(`${tab}.click()`);
  await page.until(`${tab}.getAttribute("aria-selected") === "true"`);
}

/** A side panel tab by the name it shows, whatever count or mark is beside it. */
export const sideTab = (name: string) =>
  `[...document.querySelectorAll('#side-tabs [role="tab"]')].find((t) => t.firstChild.textContent === ${JSON.stringify(name)})`;

/** Picks the side panel's tab `name`: Video, Files, Side chat, Changes, or below 1024 px Colour. */
export async function sideShows(page: Page, name: string) {
  const tab = sideTab(name);
  await page.until(tab);
  await page.eval(`${tab}.click()`);
  await page.until(`${tab}.getAttribute("aria-selected") === "true"`);
}

/**
 * Starts the Changes tab, which isn't on the page until it's first picked, and goes back to the
 * tab that was: from then on a test can read the versions there with another tab in sight.
 */
export async function startChanges(page: Page) {
  const there = `document.querySelector("#side-review [data-versions]")`;
  if (await page.eval<boolean>(`!!${there}`)) return;
  const picked = `document.querySelector('#side-tabs [aria-selected="true"]')`;
  await page.until(picked);
  const was = await page.eval<string>(`${picked}.id`);
  await sideShows(page, "Changes");
  await page.until(there);
  await page.eval(`document.getElementById("${was}").click()`);
  await page.until(`${picked}.id === "${was}"`);
}

/**
 * The innerText of what `el` (a page expression) finds, the side panel's
 * hidden tabs in it too: the versions are on the Changes tab (#663), beside
 * the Video tab, once `startChanges` or a pick has put them on the page.
 */
export const allText = (el: string) =>
  `((el) => { const hid = [...document.querySelectorAll('[role="tabpanel"][hidden]')]; for (const p of hid) p.hidden = false; try { return el?.innerText ?? ""; } finally { for (const p of hid) p.hidden = true; } })(${el})`;

/** How many versions the Changes tab under `root` lists (#666): its rows fold neighbours, so they aren't counted. */
export const versionsIn = (root: string) =>
  `Number(${root}.querySelector("[data-versions]")?.dataset.versions ?? 0)`;
