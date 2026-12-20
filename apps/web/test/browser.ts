import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";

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
  key(name: "Tab" | "Enter" | "Escape" | "ArrowLeft" | "ArrowRight"): Promise<void>;
  /** The left mouse button going down or up at a point, or the mouse moving there with it held. */
  mouse(kind: "down" | "move" | "up", x: number, y: number): Promise<void>;
  /** Width, height and whether the system is dark, as the page sees it. */
  view(o: { width: number; height: number; dark?: boolean }): Promise<void>;
  goto(url: string): Promise<void>;
  /** Closes the page, so nothing it has pending runs after the next test starts. */
  close(): Promise<void>;
  shot(path: string): Promise<void>;
};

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
  output.on("data", (chunk: Buffer) => {
    let at = 0;
    for (let end = chunk.indexOf(0, at); end !== -1; end = chunk.indexOf(0, at)) {
      parts.push(chunk.subarray(at, end));
      const m = JSON.parse(Buffer.concat(parts).toString());
      parts = [];
      at = end + 1;
      waiting.get(m.id)?.(m);
      waiting.delete(m.id);
    }
    if (at < chunk.length) parts.push(chunk.subarray(at));
  });
  const send = <T>(method: string, params: object = {}, sessionId?: string) =>
    new Promise<T>((resolve, reject) => {
      if (gone) return reject(new Error(`${method}: ${gone.message}`));
      const n = ++id;
      waiting.set(n, (m) =>
        m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result as T),
      );
      input.write(`${JSON.stringify({ id: n, method, params, sessionId })}\0`);
    });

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
    const media = (dark: boolean) =>
      send(
        "Emulation.setEmulatedMedia",
        {
          features: [
            { name: "prefers-color-scheme", value: dark ? "dark" : "light" },
            { name: "prefers-reduced-motion", value: "no-preference" },
          ],
        },
        s,
      );
    await media(false);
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
        for (const end = Date.now() + timeout; ; await Bun.sleep(20)) {
          if (await page.eval(`!!(${expression})`).catch(() => false)) return;
          if (Date.now() > end) throw new Error(`timed out waiting for ${expression}`);
        }
      },
      click: async (text, selector = "button") => {
        await page.until(
          `[...document.querySelectorAll(${JSON.stringify(selector)})].some((e) => e.textContent.includes(${JSON.stringify(text)}))`,
        );
        await page.eval(
          `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)})).click()`,
        );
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
        }[name];
        for (const type of ["rawKeyDown", "keyUp"]) {
          await send(
            "Input.dispatchKeyEvent",
            { type, key: name, code: name, windowsVirtualKeyCode },
            s,
          );
        }
      },
      mouse: async (kind, x, y) => {
        const type = { down: "mousePressed", move: "mouseMoved", up: "mouseReleased" }[kind];
        const held = { button: "left", buttons: kind === "up" ? 0 : 1, clickCount: 1 };
        await send("Input.dispatchMouseEvent", { type, x, y, ...held }, s);
      },
      view: async ({ width, height, dark = false }) => {
        await send(
          "Emulation.setDeviceMetricsOverride",
          { width, height, deviceScaleFactor: 2, mobile: width < 600 },
          s,
        );
        await media(dark);
      },
      goto: async (to) => {
        await send("Page.navigate", { url: to }, s);
      },
      close: async () => {
        await send("Target.closeTarget", { targetId }).catch(() => {});
      },
      shot: async (path) => {
        await Bun.sleep(150); // let a transition finish
        const { data } = await send<{ data: string }>("Page.captureScreenshot", {}, s);
        writeFileSync(path, Buffer.from(data, "base64"));
      },
    };
    await page.goto(url);
    return page;
  };

  const close = async () => {
    // A Chrome that has already exited, or never started, has no exit left to wait for.
    if (!gone && proc.exitCode === null && proc.signalCode === null) {
      const exited = new Promise((r) => proc.once("exit", r));
      // Asked to quit, Chrome ends its own GPU and renderer processes. Killed, on Windows they
      // live on a moment and keep the profile locked (EBUSY, #466).
      await Promise.race([send("Browser.close").catch(() => {}), Bun.sleep(5000)]);
      const quit = await Promise.race([exited.then(() => true), Bun.sleep(5000).then(() => false)]);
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
 * Removes a folder made for a test. On Windows a file stays locked for a moment after the process
 * holding it exits (EBUSY), so it's tried again for up to five seconds.
 */
export async function removeDir(dir: string) {
  for (let i = 0; ; i++) {
    try {
      return rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      if (!["EBUSY", "EPERM"].includes((error as { code?: string }).code ?? "")) throw error;
      if (i >= 50) throw new Error(`${(error as Error).message}\n${holders(dir)}`);
      await Bun.sleep(100);
    }
  }
}

/** On Windows, the processes whose command line names `dir`: who may still hold it. */
function holders(dir: string): string {
  if (process.platform !== "win32") return "";
  const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${dir}*' } | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`;
  const out = Bun.spawnSync(["powershell", "-NoProfile", "-Command", ps]).stdout.toString().trim();
  return `Still running there: ${out || "nothing with it on its command line"}`;
}

/** Text a user could read that names a git idea. */
export const GIT_WORDS = /\b(commit|branch|merge|sha|worktree|repository)\b/i;

/** Presses the Colour tab's Save grade (#661), when there is one. */
export const saveGrade = (page: Page) =>
  page.eval(
    `[...document.querySelectorAll("#dock button")].find((b) => b.textContent.includes("Save grade"))?.click()`,
  );

/** A page expression, true when the Colour tab has nothing unsaved or saving and the agent isn't working. */
export const SETTLED = `!/Saving|Unsaved|agent is working/.test(document.querySelector("#dock [role=status]")?.textContent ?? "")`;

/** Opens the dock if it's shut (Cmd or Ctrl+J) and picks `name` from its menu (#663): Video, Colour, Review, Library, or a side chat by its name. */
export async function dockShows(page: Page, name: string) {
  await page.eval(
    `void (document.querySelector('#dock[data-open="true"]') || document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "j", ...(/Mac/.test(navigator.userAgent) ? { metaKey: true } : { ctrlKey: true }) })))`,
  );
  await page.until(`document.querySelector("#dock-menu")`);
  // The menu opens from the keyboard as from a press; a scripted click doesn't open it.
  await page.eval(
    `document.querySelector("#dock-menu").dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }))`,
  );
  const item = `[...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent.trim() === ${JSON.stringify(name)})`;
  await page.until(item);
  await page.eval(`${item}.click()`);
  await page.until(
    `document.querySelector("#dock-menu")?.textContent.trim() === ${JSON.stringify(name)}`,
  );
}

/** Picks the side panel's tab `name`, opening it from the picker if it isn't open. */
export async function sideShows(page: Page, name: string) {
  const tab = `[...document.querySelectorAll('#side-tabs [role="tab"]')].find((t) => t.textContent.trim() === ${JSON.stringify(name)})`;
  if (!(await page.eval<boolean>(`!!${tab}`))) {
    await page.eval(`document.querySelector('#review-panel [aria-label="Open a tab"]').click()`);
    await page.click(name, "#review-panel [data-picker] button");
  }
  await page.until(tab);
  await page.eval(`${tab}.click()`);
  await page.until(`${tab}.getAttribute("aria-selected") === "true"`);
}

/**
 * The innerText of what `el` (a page expression) finds, the side panel's
 * hidden tabs in it too: the versions are on the Review tab (#663), beside
 * the Video tab, where the tests before the tabs read them.
 */
export const allText = (el: string) =>
  `((el) => { const hid = [...document.querySelectorAll('[role="tabpanel"][hidden]')]; for (const p of hid) p.hidden = false; try { return el?.innerText ?? ""; } finally { for (const p of hid) p.hidden = true; } })(${el})`;

/** How many versions the Review tab under `root` lists (#666): its rows fold neighbours, so they aren't counted. */
export const versionsIn = (root: string) =>
  `Number(${root}.querySelector("[data-versions]")?.dataset.versions ?? 0)`;
