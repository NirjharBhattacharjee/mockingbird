import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { requests } from "./busy.ts";
import { onCancel } from "./children.ts";

/** A headless Chrome, driven over the DevTools protocol. */
export type Chrome = {
  /**
   * One DevTools command; `session` sends it to a tab. `T` is the reply's
   * shape. `timeout` (ms) is how long to wait for the answer, for a command
   * whose work grows with its input, like generating minutes of music.
   */
  send: <T = Record<string, unknown>>(
    method: string,
    params?: object,
    session?: string,
    timeout?: number,
  ) => Promise<T>;
  close: () => Promise<void>;
  /**
   * `error`, naming the first file the gate refused and the folders a page may read, if it refused one (#312),
   * and ending with the last lines the page wrote to its console (#358).
   */
  explain: (error: unknown) => unknown;
  /** Each file URL the gate refused, in order: Chrome sometimes fires no `error` for a refused image (#289). */
  refused: readonly string[];
  /** Each file the gate let a page read, symlinks followed (#974). */
  read: ReadonlySet<string>;
  /**
   * Each error the pages wrote to their console, and each thing WebGL or WebGPU couldn't do for them,
   * once (#985), and each file they asked for in a script and didn't get: a page goes on without what
   * failed, so nothing else says so.
   */
  problems: readonly string[];
  loading: (session: string) => boolean; // with Network.enable on: is a request in flight?
};

/** How Chrome starts for a page. */
export type Launch = {
  /**
   * Draw a page's WebGL on the GPU (macOS). "webgpu" also joins the page's layers
   * there, which a WebGPU canvas needs and which can change the pixels of the rest.
   */
  gpu?: boolean | "webgpu";
  /** The only folders a page may read files from (#312); without it, any file on this computer. */
  folders?: string[];
};

/** Why Chrome or one of its tabs most likely stopped by itself. It doesn't say, and memory is nearly always why (#1357). */
export const NO_ROOM =
  "stopped working, most likely because the computer ran short of memory. Close other apps and try again";

/** A paused request, as Fetch.requestPaused gives it. */
type Paused = { requestId: string; request: { url: string } };

/** One argument of a console call, as Runtime.consoleAPICalled gives it. */
type Logged = { type: string; value?: unknown; unserializableValue?: string; description?: string };

/** How much of a page's console an error carries: its last lines, each this long at most. */
const CONSOLE_LINES = 20;
const CONSOLE_CHARS = 300;

/** How much of one of a page's problems is kept: a shader's message with its line. */
const PROBLEM_CHARS = 700;
/** What Chrome's log says of a WebGL or WebGPU call that failed, and not its hints on speed or on 2D canvases. */
const GPU_ERROR = /^(\[\.)?WebGL(?!.*\bPerformance\b)|WGSL|\n - While /;

/** Long enough for a heavy page to load, short of a page that never answers. */
const COMMAND_TIMEOUT_MS = 60_000;

/**
 * Starts the Chrome at `path` and talks to it over a pipe
 * (`--remote-debugging-pipe`: fd 3 in, fd 4 out, each message ending in a
 * NUL), so it opens no port. Chrome's own sandbox is off, since it can't
 * start inside another one: run this under an OS sandbox, as
 * `apps/daemon/src/motion-run.ts` does with `sandbox-exec`, or start Chrome
 * in one with `wrap`, a command Chrome's own is appended to. `flags` are
 * more switches for Chrome.
 *
 * It can't reach the network on any OS (#157), whatever page or script any
 * tab runs: no host name resolves; everything else, an IP address or
 * loopback included, goes to a proxy on the discard port, where nothing
 * answers; WebRTC may send UDP only through that proxy; and every request
 * any tab makes stops at the browser for `gate`, which lets through only a
 * file on this computer, and with `folders`, only one inside them (#312).
 */
export async function launchChrome(
  path: string,
  {
    wrap = [],
    gpu = false,
    flags = [],
    folders,
  }: { wrap?: string[]; flags?: string[] } & Launch = {},
): Promise<Chrome> {
  const profile = mkdtempSync(join(tmpdir(), "mockingbird-chrome-"));
  const [program = path, ...before] = [...wrap, path];
  const proc = spawn(
    program,
    [
      ...before,
      "--remote-debugging-pipe",
      "--no-sandbox",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--hide-scrollbars",
      "--mute-audio",
      // Colours as the page wrote them, not as this Mac's display would show them.
      "--force-color-profile=srgb",
      // On Linux it fitted each letter to whole pixels, so a line drawn in parts was wider or narrower
      // than the line drawn whole, and moved from where the page measured it (#1305). A Mac never does.
      "--font-render-hinting=none",
      // WebGL on the Mac's GPU through Metal (#270): headless Chrome otherwise
      // draws it in software (SwiftShader), far slower. If the GPU can't start,
      // Chrome gives a page no WebGL at all unless SwiftShader is allowed, so it
      // is: the page draws in software instead of blank. Pages are local and
      // offline, which is what "unsafe" there warns about. CSS, 2D canvases and
      // joining the layers stay in software, so a 2D page keeps its exact pixels
      // and nobody has to say which kind a page is (#984).
      ...(gpu && process.platform === "darwin"
        ? [
            "--use-angle=metal",
            "--enable-gpu",
            "--ignore-gpu-blocklist",
            "--enable-unsafe-swiftshader",
            "--disable-gpu-rasterization",
            "--disable-accelerated-2d-canvas",
            // With this, a WebGPU canvas comes out blank.
            ...(gpu === "webgpu" ? [] : ["--disable-gpu-compositing"]),
          ]
        : []),
      "--allow-file-access-from-files",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--proxy-server=127.0.0.1:9",
      // Loopback goes through the proxy too, rather than straight out.
      "--proxy-bypass-list=<-loopback>",
      // WebRTC's UDP doesn't go through a proxy, so without this a page could
      // reach a STUN server by its IP address.
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      ...flags,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] },
  );
  // A program that can't start (no file, no permission) has no pipes: say which one.
  if (!proc.stdio[4]) {
    proc.on("error", () => {}); // spawn reports the same failure later, with nobody left to hear it
    rmSync(profile, { recursive: true, force: true });
    throw new Error(
      `Can't start Chrome at ${program}: it isn't there or can't run. Run \`mockingbird setup\` to download it, or point MOCKINGBIRD_CHROME at a Chrome that runs.`,
    );
  }
  let killed = false;
  const kill = () => {
    killed = true;
    proc.kill("SIGKILL");
  };
  // A cancelled call (#729) kills its Chrome; the draw then fails and closes it as on any error.
  proc.once("exit", onCancel(kill));
  const input = proc.stdio[3] as Writable;
  const output = proc.stdio[4] as Readable;
  let said = "";
  proc.stderr?.on("data", (chunk: Buffer) => {
    said = (said + chunk.toString()).slice(-2000);
  });

  let id = 0;
  const waiting = new Map<number, { resolve: (r: unknown) => void; reject: (e: Error) => void }>();
  let gone: Error | undefined;
  const fail = (error: Error) => {
    gone ??= error;
    for (const w of waiting.values()) w.reject(gone);
    waiting.clear();
  };
  proc.on("error", fail);
  proc.on("exit", (code, signal) => {
    const why =
      signal === "SIGKILL" && !killed
        ? `Chrome ${NO_ROOM}`
        : `Chrome stopped (${signal ?? `exit ${code}`}): ${said.trim().slice(-500)}`;
    fail(new Error(why));
  });

  // Each distinct line once: every tab of a render loads the page and logs the same.
  const logged: string[] = [];
  const log = (args: Logged[]) => {
    const text = args
      .map((a) => a.value ?? a.unserializableValue ?? a.description ?? a.type)
      .join(" ");
    for (const line of text.split("\n").slice(-CONSOLE_LINES)) {
      const kept = line.slice(0, CONSOLE_CHARS);
      if (!logged.includes(kept)) logged.push(kept);
    }
    logged.splice(0, logged.length - CONSOLE_LINES);
    return text;
  };

  const inFlight = requests();
  const problems: string[] = [];
  const problem = (text: string) => {
    const kept = text.trim().slice(0, PROBLEM_CHARS);
    if (kept && problems.length < 20 && !problems.some((p) => p.includes(kept)))
      problems.push(kept);
  };

  // A screenshot is one message of a megabyte or more: keep the pieces and join them once.
  let parts: Buffer[] = [];
  output.on("data", (chunk: Buffer) => {
    let at = 0;
    for (let end = chunk.indexOf(0, at); end !== -1; end = chunk.indexOf(0, at)) {
      parts.push(chunk.subarray(at, end));
      const message = JSON.parse(Buffer.concat(parts).toString());
      parts = [];
      at = end + 1;
      if (message.method === "Fetch.requestPaused") {
        gate(message.params as Paused);
        continue;
      }
      // A tab just attached: hear its console. This comes before the attach's own
      // answer, so it's on before the page loads.
      if (message.method === "Target.attachedToTarget") {
        for (const domain of ["Runtime.enable", "Log.enable"])
          send(domain, {}, message.params.sessionId).catch(() => {});
        continue;
      }
      // A crashed tab never answers, and what it was drawing can't be finished without it. So nothing
      // waits on, not for the other tabs either: frames are taken in order, and one may be slow (#1357).
      if (message.method === "Inspector.targetCrashed") {
        fail(new Error(`one of Chrome's tabs ${NO_ROOM}`));
        continue;
      }
      if (message.method === "Runtime.consoleAPICalled") {
        const said = log(message.params.args);
        if (message.params.type === "error") problem(said);
        continue;
      }
      if (message.method === "Log.entryAdded") {
        const { source, level, text, url } = message.params.entry;
        if (source === "rendering" && GPU_ERROR.test(text)) problem(text);
        // A picture made in a script, or a fetch: an element's own fails the page.
        if (source === "network" && level === "error") problem(`couldn't load ${url}`);
        continue;
      }
      inFlight.hear(message);
      const w = waiting.get(message.id);
      if (!w) continue; // another event: nothing here listens for it
      waiting.delete(message.id);
      if (message.error) w.reject(new Error(message.error.message));
      else w.resolve(message.result);
    }
    if (at < chunk.length) parts.push(chunk.subarray(at));
  });
  // Writing to a Chrome that has just died is reported by `exit`.
  input.on("error", () => {});

  const send: Chrome["send"] = <T>(
    method: string,
    params = {},
    session?: string,
    timeout = COMMAND_TIMEOUT_MS,
  ) => {
    if (gone) return Promise.reject(gone);
    const n = ++id;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(n);
        reject(new Error(`Chrome didn't answer ${method} in ${Math.round(timeout / 1000)} s`));
      }, timeout);
      waiting.set(n, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      input.write(`${JSON.stringify({ id: n, method, params, sessionId: session })}\0`);
    });
  };

  const refused: string[] = [];
  const read = new Set<string>();
  const gate = ({ requestId, request }: Paused) => {
    const ok = readable(request.url, folders);
    if (ok) read.add(real(fileURLToPath(request.url)));
    if (!ok && request.url.startsWith("file:")) refused.push(request.url);
    const [method, params] = ok
      ? ["Fetch.continueRequest", { requestId }]
      : ["Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }];
    send(method as string, params).catch(() => {});
  };

  const explain = (error: unknown) => {
    let added = "";
    if (folders && refused[0]) {
      const more = refused.length > 1 ? ` and ${refused.length - 1} more` : "";
      added = ` (Chrome refused ${refused[0]}${more}: a page may read files only in ${folders.join(", ")}, so move what it loads into one of them)`;
    }
    if (logged.length) added += `\nThe page's console, last lines:\n${logged.join("\n")}`;
    if (!added) return error;
    const message = error instanceof Error ? error.message : String(error);
    return new Error(`${message}${added}`);
  };

  const close = async () => {
    if (proc.exitCode === null && proc.signalCode === null) {
      const exited = new Promise((r) => proc.once("exit", r));
      kill();
      await exited;
    }
    // On Windows, Chrome's child processes hold the profile for a moment
    // after it's killed. Retried here: `rm`'s `maxRetries` does nothing in Bun.
    // A temp folder left behind mustn't fail the render.
    for (let tries = 1; tries <= 20; tries++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        break;
      } catch {
        await Bun.sleep(100); // and after the last, the OS clears temp folders
      }
    }
  };

  try {
    await send("Browser.getVersion");
    // On the browser, not a tab: every tab and worker it opens is covered.
    await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  } catch (error) {
    await close();
    throw error;
  }
  return { send, close, explain, refused, read, problems, loading: inFlight.busy };
}

/** A path with its symlinks followed; for one that isn't there, its nearest folder that is. */
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(real(up), basename(path));
  }
}

/**
 * Whether the gate lets a page load `url`: a file on this computer and, with
 * `folders`, one inside them once symlinks are followed, so a link inside a
 * folder can't lead out of it (#312). A file URL with a host is another
 * machine's share on Windows (UNC, read over SMB), so it fails like http.
 */
export function readable(url: string, folders?: string[]): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "file:" || parsed.host !== "") return false;
    if (!folders) return true;
    const path = real(fileURLToPath(parsed));
    return folders.some((folder) => {
      const r = relative(real(folder), path);
      return r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r);
    });
  } catch {
    return false; // unparseable, or a path with an encoded slash
  }
}
