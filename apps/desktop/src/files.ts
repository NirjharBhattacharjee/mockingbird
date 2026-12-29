import { basename } from "node:path";
import type { WebContents } from "electron";
import type { Picks } from "./picks.ts";

/**
 * The smoke run's checks of the paths the window hands the page (#464),
 * driven through the page as a person would, against the real engine: open a
 * folder, Add files, and drop files on the library and on the message box.
 * Each step throws with what went wrong.
 */

const WAIT_MS = 20_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Page helpers: a button by its label or text, and a GET of the engine's API with the page's cookie. */
const HELPERS = `
  window.__smoke = {
    button: (label) => [...document.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === label || b.textContent.trim() === label),
    api: (path) => fetch(path, { credentials: "same-origin" }).then((r) => r.json()),
    drop: (on, files) => {
      const dt = new DataTransfer();
      for (const f of files) dt.items.add(f);
      for (const type of ["dragover", "drop"]) {
        on.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
      }
    },
    picked: () => [...document.getElementById("smoke-files").files],
    pathless: (name) => new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], name, { type: "image/png" }),
  };
  true;`;

export async function checkFiles(web: WebContents, picks: Picks): Promise<void> {
  const run = <T>(js: string): Promise<T> => web.executeJavaScript(js, true);
  const until = async (what: string, js: string) => {
    const deadline = Date.now() + WAIT_MS;
    while (Date.now() < deadline) {
      if (await run(js).catch(() => false)) return;
      await sleep(200);
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  const click = async (label: string) => {
    await until(`the "${label}" button`, `!!__smoke.button(${JSON.stringify(label)})`);
    await run(`__smoke.button(${JSON.stringify(label)}).click()`);
  };
  await run(HELPERS);

  // Every request the page makes to upload a file, so a drop that didn't upload can be told.
  const dbg = web.debugger;
  dbg.attach("1.3");
  let uploads = 0;
  dbg.on("message", (_e, method, params) => {
    if (method === "Network.requestWillBeSent" && params.request.url.includes("/api/uploads")) {
      uploads++;
    }
  });
  await dbg.sendCommand("Network.enable");
  const uploaded = (want: number, where: string) => {
    if (uploads !== want) throw new Error(`${where}: ${uploads} uploads, expected ${want}`);
  };

  // Open a folder: the dialog answers with the test's folder, and the engine opens it as a project.
  await click("Open a folder");
  await click("Choose a folder");
  const folder = JSON.stringify(picks.folder);
  await until(
    "the folder to open as a project",
    `__smoke.api("/api/state").then((s) => s.projects.some((p) => p.dir === ${folder}))`,
  );
  const project = await run<{ id: string; name: string }>(
    `__smoke.api("/api/state").then((s) => s.projects.find((p) => p.dir === ${folder}))`,
  );
  console.log(`OPENED ${project.name}`);

  const inLibrary = (names: string[]) =>
    until(
      `${names.join(", ")} in the library`,
      `__smoke.api("/api/projects/${encodeURIComponent(project.id)}/library").then((l) =>
        ${JSON.stringify(names)}.every((n) => l.items.some((i) => i.name === n)))`,
    );
  const idle = () => until("Add files to be ready", `!__smoke.button("Add files").disabled`);

  // Add files: the dialog answers with the test's two files.
  // The project has no thread open yet, so its files show in the dialog, not in the Files tab.
  await click(`Files of ${project.name}`);
  await click("Add files");
  await inLibrary(picks.files.map((f) => basename(f)));
  await idle();
  uploaded(0, "Add files");
  console.log(`ADDED ${picks.files.length} FILES`);

  // Files backed by real paths, as a drop from the file manager gives the page.
  await run(`document.body.append(Object.assign(document.createElement("input"),
    { type: "file", multiple: true, id: "smoke-files", hidden: true }))`);
  const { root } = await dbg.sendCommand("DOM.getDocument");
  const { nodeId } = await dbg.sendCommand("DOM.querySelector", {
    nodeId: root.nodeId,
    selector: "#smoke-files",
  });
  await dbg.sendCommand("DOM.setFileInputFiles", { nodeId, files: picks.drop });
  const seen = await run<(string | null)[]>(
    `[...__smoke.picked(), __smoke.pathless("x.png")].map((f) => window.mockingbirdDesktop.pathOf(f) ?? null)`,
  );
  if (JSON.stringify(seen) !== JSON.stringify([...picks.drop, null])) {
    throw new Error(`pathOf gave ${JSON.stringify(seen)}`);
  }

  // Dropped on the library: the paths go in, nothing is uploaded. One with no path is uploaded.
  const dialog = `document.querySelector('[role="dialog"]')`;
  // The library's drop area, inside the dialog: a drop on the dialog itself wouldn't reach it.
  const area = `${dialog}.querySelector("[data-drop]")`;
  await run(`__smoke.drop(${area}, __smoke.picked())`);
  await inLibrary(picks.drop.map((f) => basename(f)));
  await idle();
  uploaded(0, "a drop of real files on the library");
  await run(`__smoke.drop(${area}, [__smoke.pathless("pathless-library.png")])`);
  await inLibrary(["pathless-library.png"]);
  await idle();
  uploaded(1, "a drop of a file with no path on the library");
  console.log("LIBRARY DROP");

  // Dropped on the message box of a new thread: the same.
  await run(
    `${dialog}.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
  );
  await until("the library to close", `!${dialog}`);
  await click(`New thread in ${project.name}`);
  await until("the message box", `!!document.querySelector("form textarea")`);
  // Attached, and no upload still on its way, so the count of uploads is final.
  const attached = (names: string[]) =>
    until(
      `${names.join(", ")} attached`,
      `(() => { const l = document.querySelector('[aria-label="Attached files"]')?.textContent ?? "";
        return !l.includes("Adding files") && ${JSON.stringify(names)}.every((n) => l.includes(n)); })()`,
    );
  await run(`__smoke.drop(document.querySelector("form"), __smoke.picked())`);
  await attached(picks.drop.map((f) => basename(f)));
  uploaded(1, "a drop of real files on the message box");
  await run(
    `__smoke.drop(document.querySelector("form"), [__smoke.pathless("pathless-message.png")])`,
  );
  await attached(["pathless-message.png"]);
  uploaded(2, "a drop of a file with no path on the message box");
  console.log("MESSAGE DROP");
  dbg.detach();
}

/**
 * A frame inside the page has no desktop bridge. That is all this checks: no
 * call comes from a frame, so `own()`'s refusal in main.ts isn't tested.
 */
export async function checkFrame(web: WebContents): Promise<void> {
  // No src: the engine's pages refuse to be framed, and a blank frame shares the page's origin.
  const has = await web.executeJavaScript(`(() => {
    const f = document.body.appendChild(document.createElement("iframe"));
    const has = "mockingbirdDesktop" in f.contentWindow;
    f.remove();
    return has;
  })()`);
  if (has !== false) throw new Error("a frame inside the page has the desktop bridge");
  console.log("FRAME HAS NO BRIDGE (own()'s frame refusal not tested)");
}
