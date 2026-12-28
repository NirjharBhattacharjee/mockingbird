import { writeFileSync } from "node:fs";
import { app, type BrowserWindow } from "electron";
import type { Engine } from "./engine.ts";
import { checkFiles, checkFrame } from "./files.ts";
import type { Picks } from "./picks.ts";

const WAIT_MS = 60_000;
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

/** Waits for the page's ready signal, checks the desktop bridge, saves a screenshot, and exits. */
export async function smoke(
  win: BrowserWindow,
  engine: Engine,
  screenshot?: string,
  picks?: Picks,
): Promise<never> {
  const web = win.webContents;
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
      // Full screen is answered with a frame, and on a cold machine the process that draws can start
      // seconds after the page is ready (#1069). So the first frame comes first, on this start's own
      // time, or 10 s if the page took nearly all of it.
      const step = `const step = (what, ms, done) => Promise.race([
          done,
          new Promise((_, no) => setTimeout(no, ms, new Error("no answer in " + ms / 1000 + " s"))),
        ]).catch((e) => { throw new Error(what + ": " + e.message); });`;
      const left = Math.max(deadline - Date.now(), 10_000);
      let full = await peek(`(async () => { ${step}
        await step("the window's first frame", ${left}, new Promise(requestAnimationFrame));
        return "ok";
      })()`);
      // The player's full-screen button works (#873), and camera, microphone and location don't.
      if (full === "ok") {
        full = await web.executeJavaScript(
          `(async () => { ${step}
            await step("going full screen", 10000, document.documentElement.requestFullscreen());
            await step("leaving full screen", 10000, document.exitFullscreen());
            return "ok";
          })().catch((e) => e.message)`,
          true, // as a click would
        );
      }
      const asked = await peek(
        `Promise.all(["camera", "microphone", "geolocation"].map((name) => navigator.permissions.query({ name }).then((p) => p.state))).then(String)`,
      );
      if (full !== "ok" || asked !== "denied,denied,denied") {
        process.stderr.write(
          `permissions are wrong: full screen is ${full}; the rest are ${asked}\n`,
        );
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
      return finish(engine, 0);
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
