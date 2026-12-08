import { writeFileSync } from "node:fs";
import { app, type BrowserWindow } from "electron";
import type { Engine } from "./engine.ts";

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
): Promise<never> {
  const web = win.webContents;
  const peek = (js: string) => web.executeJavaScript(js).catch((e: Error) => `error: ${e.message}`);
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    if ((await peek('document.documentElement.dataset.ready === "true"')) === true) {
      const bridge = await peek('Object.keys(window.mockingbirdDesktop ?? {}).sort().join(",")');
      if (bridge !== "pathOf,pickFiles,pickFolder") {
        process.stderr.write(`the desktop bridge is wrong: ${bridge}\n`);
        return finish(engine, 1);
      }
      console.log("READY");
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
