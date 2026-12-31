import { realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  type IpcMainInvokeEvent,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  session,
  shell,
} from "electron";
import type { Desktop } from "../../../packages/wire/src/index.ts";
import { type Engine, startEngine } from "./engine.ts";
import { keepOutOfDumps } from "./nodump.ts";
import { lockPermissions } from "./permissions.ts";
import { standIns } from "./picks.ts";
import { type Ask, backTo, reloadCrashed } from "./recover.ts";
import { findRoot } from "./root.ts";
import { smoke, stoppedBySmoke } from "./smoke.ts";

const args = process.argv.slice(1);
const isSmoke = args.includes("--smoke");
const shot = args[args.indexOf("--screenshot") + 1];
const screenshot = args.includes("--screenshot") ? shot : undefined;
/** A smoke run's dialogs answer with the test's paths; a normal start has none (#464). */
let picks: ReturnType<typeof standIns>;
try {
  picks = standIns(args, process.env);
} catch (e) {
  // Thrown while the app loads, Electron would show a dialog, and a smoke run would wait on it.
  process.stderr.write(`${(e as Error).message}\n`);
  process.exit(1);
}

/**
 * The checkout holding the engine. In development it's two folders above this app. Packed, that
 * is inside the app, so it's MOCKINGBIRD_ROOT or the nearest checkout above the executable, as
 * apps/cli finds it. MOCKINGBIRD_ENGINE replaces the command, so then no checkout is needed.
 */
const repo = app.isPackaged
  ? findRoot(process.env.MOCKINGBIRD_ROOT, process.execPath, process.env.APPIMAGE)
  : dirname(dirname(app.getAppPath()));
const PARTITION = "mockingbird"; // no "persist:" prefix, so cookies and storage stay in memory

let win: BrowserWindow | undefined;
let engine: Engine | undefined;
/** The engine has stopped by itself, and no other has started yet. */
let down = false;
/** A new engine is up, and the window is going to its page. */
let restarting = false;
let quitting = false;

function die(why: string) {
  const message = `mockingbird's engine couldn't start.\n\n${why}`;
  // A dialog would wait for a person; a smoke run has none.
  if (isSmoke) process.stderr.write(`${message}\n`);
  else dialog.showErrorBox("mockingbird", message);
  app.exit(1);
}

/** Asks in the window. A smoke run has nobody to ask, and goes on. */
const ask: Ask = async ({ message, detail, buttons }) => {
  if (isSmoke) {
    process.stderr.write(`${message}\n`);
    return true;
  }
  const box = { type: "error" as const, buttons, defaultId: 0, cancelId: 1, message, detail };
  const open = win && !win.isDestroyed();
  const { response } = await (open
    ? dialog.showMessageBox(win as BrowserWindow, box)
    : dialog.showMessageBox(box));
  return response === 0;
};

function buildMenu() {
  const mac = process.platform === "darwin";
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: "appMenu" as const }] : [{ role: "fileMenu" as const }]),
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** `at` is the engine's address now: one that's started again has another token, and may have another port. */
function openWindow(at: () => string): BrowserWindow {
  const origin = () => new URL(at()).origin;
  const w = new BrowserWindow({
    width: 1280,
    height: 820,
    title: "mockingbird",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      partition: PARTITION,
      // Not __dirname: bun build bakes in the source folder.
      preload: join(app.getAppPath(), "dist", "preload.cjs"),
    },
  });
  const external = (target: string) => {
    // Only web links leave the app, and never one back at the engine, which carries the token.
    const u = new URL(target);
    if ((u.protocol === "http:" || u.protocol === "https:") && u.origin !== origin()) {
      void shell.openExternal(target);
    }
  };
  w.webContents.setWindowOpenHandler(({ url: target }) => {
    external(target);
    return { action: "deny" };
  });
  // will-frame-navigate also covers frames inside the page, which will-navigate doesn't.
  w.webContents.on("will-frame-navigate", (e) => {
    if (new URL(e.url).origin === origin()) return;
    e.preventDefault();
    if (e.isMainFrame) external(e.url);
  });
  // The page holds back its unload while a grade is unsaved (#661). Electron would then keep
  // the window open without a word, so the person is asked; a smoke run has nobody to ask.
  w.webContents.on("will-prevent-unload", (e) => {
    // With the engine down nothing can save it, so there's nothing to stay for. A new engine's
    // page finds it again on the same port, as a reload does.
    const go =
      isSmoke || restarting || down
        ? 0
        : dialog.showMessageBoxSync(w, {
            type: "question",
            buttons: ["Leave anyway", "Stay"],
            defaultId: 1,
            cancelId: 1,
            message: "A grade isn't saved",
            detail:
              "Closing drops it; reloading keeps it unsaved. Stay and press Save grade to keep it.",
          });
    if (go === 0) e.preventDefault();
  });
  w.webContents.on("did-fail-load", (_e, code, why, target) => {
    if (isSmoke) process.stderr.write(`failed to load ${target.split("?")[0]}: ${why} (${code})\n`);
  });

  /** Dialogs open only for the window's own page, never for a frame inside it or another window. */
  const own = (e: IpcMainInvokeEvent) =>
    e.sender === w.webContents &&
    e.senderFrame === w.webContents.mainFrame &&
    new URL(e.senderFrame.url).origin === origin();
  const pick: Pick<Desktop, "pickFolder" | "pickFiles"> = {
    pickFolder: async () => {
      if (picks) return picks.folder;
      const r = await dialog.showOpenDialog(w, {
        properties: ["openDirectory", "createDirectory"],
      });
      return r.canceled ? undefined : r.filePaths[0];
    },
    pickFiles: async () => {
      if (picks) return picks.files;
      const r = await dialog.showOpenDialog(w, { properties: ["openFile", "multiSelections"] });
      return r.canceled ? [] : r.filePaths;
    },
  };
  ipcMain.handle("pickFolder", (e) => (own(e) ? pick.pickFolder() : undefined));
  ipcMain.handle("pickFiles", (e) => (own(e) ? pick.pickFiles() : []));
  ipcMain.handle("showInFolder", async (e, dir: unknown) =>
    own(e) && typeof dir === "string" ? showInFolder(at(), dir) : false,
  );

  keepOutOfDumps(w.webContents);
  reloadCrashed(w.webContents, {
    url: at,
    running: () => !down && !quitting,
    ask,
    quit: () => app.quit(),
  });
  void w.loadURL(at());
  return w;
}

/**
 * Opens a project's `renders/` folder in the file manager (#427). The page is
 * trusted with nothing here: `dir` must be a project the engine lists, and
 * only its own `renders/` folder opens, never one a link leads out of it to.
 */
export async function showInFolder(engineUrl: string, dir: string): Promise<boolean> {
  try {
    if (!isAbsolute(dir)) return false;
    const u = new URL(engineUrl);
    const res = await fetch(`${u.origin}/api/state`, {
      headers: { authorization: `Bearer ${u.searchParams.get("token")}` },
    });
    const state = (await res.json()) as { projects?: { dir?: unknown }[] };
    if (!state.projects?.some((p) => p.dir === dir)) return false;
    const renders = realpathSync.native(join(dir, "renders"));
    if (renders !== join(realpathSync.native(dir), "renders") || !statSync(renders).isDirectory()) {
      return false;
    }
    return (await shell.openPath(renders)) === "";
  } catch {
    return false; // not a project, or its folder is gone
  }
}

async function run() {
  if (repo === undefined && !process.env.MOCKINGBIRD_ENGINE) {
    return die(
      "It needs a mockingbird checkout to run, and found none. Set MOCKINGBIRD_ROOT to the mockingbird folder, for the whole desktop session, then open this again.",
    );
  }
  const started = await startEngine(repo ?? "").catch((e) => {
    die(e instanceof Error ? e.message : String(e));
  });
  if (!started) return;
  use(started);
  buildMenu();
  lockPermissions(session.fromPartition(PARTITION));
  win = openWindow(() => (engine ?? started).url);
  if (isSmoke) void smoke(win, () => engine ?? started, screenshot, picks);
}

/** Makes `started` the window's engine, and offers to start another if it stops by itself. */
function use(started: Engine) {
  engine = started;
  down = false;
  void started.exited.then(() => {
    if (quitting || started.stopping) return;
    down = true;
    if (isSmoke && !stoppedBySmoke(started)) die(`It stopped.\n\n${started.tail()}`);
    else void startAgain(started);
  });
}

/**
 * The engine stopped after it had started (#1358): the person starts it again or quits. The page
 * stays where it is meanwhile, and asks nothing of the port, which any program could take now.
 */
async function startAgain(old: Engine) {
  const requests = session.fromPartition(PARTITION).webRequest;
  requests.onBeforeRequest((_d, done) => done({ cancel: true }));
  let message = "mockingbird's engine stopped";
  let detail = `Anything it was rendering, and any agent that was working, stopped with it.\n\n${old.tail()}`;
  for (;;) {
    const go = await ask({
      message,
      detail: detail.trim(),
      buttons: ["Start it again", "Quit"],
    });
    if (quitting) return;
    if (!go) return app.exit(0);
    try {
      // On the same port the page keeps what it holds for this address, such as an unsaved grade.
      const started = await startEngine(repo ?? "", Number(new URL(old.url).port)).catch((e) => {
        if (quitting) throw e;
        return startEngine(repo ?? "");
      });
      if (quitting || !win || win.isDestroyed()) return void started.stop();
      use(started);
      // The page that's still there knows only the old address, which may be another program's now.
      const [was, now] = [old, started].map(({ url }) => new URL(url).host);
      requests.onBeforeRequest((d, done) =>
        done({ cancel: was !== now && new URL(d.url).host === was }),
      );
      restarting = true;
      const { webContents } = win;
      // The link carries the new engine's token, which its page trades for a cookie as at the start.
      await webContents.loadURL(backTo(started.url, webContents.getURL())).catch(() => {});
      restarting = false;
      return;
    } catch (e) {
      if (quitting) return;
      message = "mockingbird's engine couldn't start again";
      detail = e instanceof Error ? e.message : String(e);
    }
  }
}

// Stop the engine before the process ends, so none lingers, also on macOS. The window closes
// first: it can ask to keep an unsaved grade (#661), and Stay keeps the engine running. Once it's
// closed, window-all-closed quits again.
app.on("before-quit", (e) => {
  if (down) quitting = true; // nothing to stop, and nothing that could still save a grade
  if (quitting || !engine) return;
  e.preventDefault();
  if (win && !win.isDestroyed()) return win.close();
  quitting = true;
  void engine.stop().then(() => app.quit());
});
app.on("window-all-closed", () => app.quit());

// Hardware decode follows a file's range and matrix tags and the engine doesn't: frames were 8.15 and 3.79 in 255 off (#639).
app.commandLine.appendSwitch("disable-accelerated-video-decode");

// A second launch focuses the window. A smoke run is its own instance.
if (!isSmoke && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  void app.whenReady().then(run);
}
