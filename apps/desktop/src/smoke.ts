import { writeFileSync } from "node:fs";
import { app, type BrowserWindow } from "electron";
import type { Engine } from "./engine.ts";
import { checkFiles, checkFrame } from "./files.ts";
import type { Picks } from "./picks.ts";

const WAIT_MS = 60_000;
/** How soon a page that crashed by itself is to be back (#1368): without the fix, over a minute. */
const CRASH_MS = 15_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Whether the process still exists. Signal 0 only checks. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

let killed: number | undefined;
/** Whether the smoke run ended this engine itself, to see it started again. */
export const stoppedBySmoke = (engine: Engine) => killed !== undefined && engine.pid === killed;

/**
 * The page comes back after its process is ended, and after the engine is (#1358), signed in to
 * the engine that runs then. Throws with what went wrong.
 */
async function checkRecovery(win: BrowserWindow, engine: () => Engine) {
  const web = win.webContents;
  const READY = 'document.documentElement.dataset.ready === "true" && !window.__before';
  let heard = "nothing";
  web.on("render-process-gone", (_e, { reason }) => {
    heard = reason;
  });
  /** Does `end` to the page there now, and waits for the next one to be ready. */
  const another = async (what: string, end: () => void, within = WAIT_MS) => {
    await web.executeJavaScript("window.__before = true");
    // Asked of a page that has gone, a script may never answer: wait for the next page first.
    const loaded = new Promise((r) => web.once("did-finish-load", () => r(true)));
    end();
    if (!(await Promise.race([loaded, sleep(within)]))) {
      const state = `heard ${heard}, crashed ${web.isCrashed()}, loading ${web.isLoading()}`;
      throw new Error(`no page after ${what} (${state})`);
    }
    const deadline = Date.now() + WAIT_MS;
    while (!(await web.executeJavaScript(READY).catch(() => false))) {
      if (Date.now() > deadline) throw new Error(`the page isn't ready after ${what}`);
      await sleep(100);
    }
  };
  // Crashed by itself, as a fault in Chromium would (#1368). Only Linux's crash reporter held one.
  if (process.platform === "linux") {
    web.debugger.attach();
    const start = Date.now();
    const crash = () => void web.debugger.sendCommand("Page.crash").catch(() => {});
    await another("it crashed by itself", crash, CRASH_MS);
    web.debugger.detach();
    console.log(`CRASHED PAGE CAME BACK ${Date.now() - start}ms`);
  }
  // Killed, as the system does when memory runs out.
  await another("its process ended", () => process.kill(web.getOSProcessId(), "SIGKILL"));
  console.log("PAGE CAME BACK");
  const { pid } = engine();
  if (pid === undefined) throw new Error("the engine has no pid");
  await another("the engine stopped", () => {
    killed = pid;
    process.kill(pid, "SIGKILL");
  });
  if (engine().pid === pid || new URL(web.getURL()).origin !== new URL(engine().url).origin) {
    throw new Error("the page isn't the new engine's");
  }
  console.log("ENGINE STARTED AGAIN");
}

async function finish(engine: Engine, code: number): Promise<never> {
  await engine.stop();
  if (engine.pid !== undefined && alive(engine.pid)) {
    process.stderr.write(`the engine (pid ${engine.pid}) is still running\n`);
    code = 1;
  } else {
    console.log("ENGINE GONE");
  }
  app.exit(code);
  return new Promise(() => {});
}

/**
 * Asks for full screen as a click would, then leaves it, within 10 s: "ok", or why not. A step
 * with no answer is named, with what the page saw (#1069: Linux under xvfb, once). A request the
 * app refuses gets no answer too, so a failure also says whether the window entered full screen.
 */
const FULL_SCREEN = `(async () => {
  const start = performance.now();
  const seen = [];
  const note = (what) => seen.push(what + " " + Math.round(performance.now() - start) + "ms " + innerWidth + "x" + innerHeight);
  const types = ["fullscreenchange", "fullscreenerror", "visibilitychange", "resize"];
  for (const type of types) addEventListener(type, () => note(type));
  note("asked while " + document.visibilityState);
  let step = "requestFullscreen";
  const both = document.documentElement.requestFullscreen().then(() => {
    step = "exitFullscreen";
    return document.exitFullscreen();
  }).then(() => "ok", (e) => step + " refused: " + e.message);
  const late = new Promise((done) => setTimeout(() => done("no answer to " + step), 10000));
  const said = await Promise.race([both, late]);
  return said === "ok" ? said : said + " (" + seen.join(", ") + ")";
})()`;

/** Waits for the page's ready signal, checks the desktop bridge, saves a screenshot, and exits. */
export async function smoke(
  win: BrowserWindow,
  now: () => Engine,
  screenshot?: string,
  picks?: Picks,
): Promise<never> {
  const web = win.webContents;
  const engine = now();
  const peek = (js: string) => web.executeJavaScript(js).catch((e: Error) => `error: ${e.message}`);
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    if ((await peek('document.documentElement.dataset.ready === "true"')) === true) {
      const bridge = await peek('Object.keys(window.mockingbirdDesktop ?? {}).sort().join(",")');
      if (bridge !== "pathOf,pickFiles,pickFolder,showInFolder") {
        process.stderr.write(`the desktop bridge is wrong: ${bridge}\n`);
        return finish(engine, 1);
      }
      // A folder that isn't one of the engine's projects never opens (#427).
      const opened = await peek(
        `Promise.all(["/", "relative", ${JSON.stringify(engine.url)}].map((d) => window.mockingbirdDesktop.showInFolder(d)))`,
      );
      if (JSON.stringify(opened) !== "[false,false,false]") {
        process.stderr.write(`showInFolder opened a folder that isn't a project's: ${opened}\n`);
        return finish(engine, 1);
      }
      console.log("SHOW IN FOLDER REFUSED");
      // The player's full-screen button works (#873), and camera, microphone and location don't.
      const did: string[] = [];
      web.on("enter-html-full-screen", () => did.push("entered"));
      web.on("leave-html-full-screen", () => did.push("left"));
      const full = await web.executeJavaScript(FULL_SCREEN, true); // true: as a click would
      const asked = await peek(
        `Promise.all(["camera", "microphone", "geolocation"].map((name) => navigator.permissions.query({ name }).then((p) => p.state))).then(String)`,
      );
      if (full !== "ok" || asked !== "denied,denied,denied") {
        process.stderr.write(`permissions are wrong: full screen ${full}, the rest ${asked}\n`);
        const now = `full screen ${win.isFullScreen()}, visible ${win.isVisible()}, focused ${win.isFocused()}`;
        const bounds = JSON.stringify(win.getBounds());
        process.stderr.write(`the window: did [${did}], ${now}, ${bounds}\n`);
        return finish(engine, 1);
      }
      console.log("FULL SCREEN ALLOWED");
      try {
        await checkFrame(web);
        // The stub engine has no projects to open; the test gives picks only with the real one.
        if (picks) await checkFiles(web, picks);
      } catch (e) {
        process.stderr.write(`files: ${(e as Error).message}\nengine stderr:\n${engine.tail()}\n`);
        return finish(engine, 1);
      }
      console.log("READY");
      console.log(app.commandLine.hasSwitch("no-sandbox") ? "SANDBOX OFF" : "SANDBOX ON");
      console.log(`BRIDGE ${bridge}`);
      if (screenshot) {
        // A picture is evidence, not the check: Linux under xvfb can't always take one.
        try {
          writeFileSync(screenshot, (await web.capturePage()).toPNG());
          console.log(`SCREENSHOT ${screenshot}`);
        } catch (e) {
          console.log(`NO SCREENSHOT ${(e as Error).message}`);
        }
      }
      try {
        await checkRecovery(win, now);
      } catch (e) {
        process.stderr.write(`recovery: ${(e as Error).message}\n${now().tail()}\n`);
        return finish(now(), 1);
      }
      return finish(now(), 0);
    }
    await sleep(250);
  }
  const text = await peek("document.body?.innerText.slice(0, 300)");
  process.stderr.write(
    `not ready after ${WAIT_MS / 1000}s\nurl: ${web.getURL()}\ntitle: ${web.getTitle()}\nloading: ${web.isLoading()}\n` +
      `page text: ${JSON.stringify(text)}\nengine stderr:\n${engine.tail()}\n`,
  );
  return finish(engine, 1);
}
