import { pathToFileURL } from "node:url";
import { settled } from "./busy.ts";
import { type Chrome, NO_ROOM } from "./chrome.ts";

export type Tab = {
  session: string;
  targetId: string;
  audio: unknown;
  /** "given" from the kit, which draws the video if there is one but doesn't ask for it (#978). */
  drawVideo: boolean | "given";
  /** What the page set (#975): true for one tab that draws every frame, false to draw only those captured. */
  everyFrame?: unknown;
  /** It made a WebGL or WebGPU canvas as it loaded. */
  gpu?: boolean;
};

/** A tab the size of the video, transparent, with the clock in and `page` loaded. */
export async function openTab(
  chrome: Chrome,
  page: string,
  scene: { width: number; height: number },
  clock: string,
): Promise<Tab> {
  const { targetId } = await chrome.send<{ targetId: string }>("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId: session } = await chrome.send<{ sessionId: string }>("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  await chrome.send(
    "Emulation.setDeviceMetricsOverride",
    { width: scene.width, height: scene.height, deviceScaleFactor: 1, mobile: false },
    session,
  );
  await chrome.send(
    "Emulation.setDefaultBackgroundColorOverride",
    { color: { r: 0, g: 0, b: 0, a: 0 } },
    session,
  );
  // Without Page.enable, Chrome keeps the script but doesn't run it.
  await chrome.send("Page.enable", {}, session);
  // Animations stand still in real time, so one can't play out, end and vanish
  // while a slow page loads; each frame seeks them instead.
  await chrome.send("Animation.enable", {}, session);
  await chrome.send("Animation.setPlaybackRate", { playbackRate: 0 }, session);
  await chrome.send("Page.addScriptToEvaluateOnNewDocument", { source: clock }, session);
  // Not waited for: Chrome takes commands in order, and a page whose `draw` is there needs neither.
  const hear = (on: "enable" | "disable") => {
    chrome.send(`Network.${on}`, {}, session).catch(() => {});
  };
  hear("enable");
  const { errorText } = await chrome.send<{ errorText?: string }>(
    "Page.navigate",
    { url: pathToFileURL(page).href },
    session,
  );
  if (errorText) throw new Error(`Chrome couldn't open ${page}: ${errorText}`);
  await settled(
    () => evaluate(chrome, session, "__mockingbird.look()"),
    () => chrome.loading(session),
  );
  hear("disable");
  const ready = await evaluate(chrome, session, "__mockingbird.ready()");
  const { errors, audio, drawVideo, everyFrame } = ready as Tab & { errors: string[] };
  const failed = errors[0] ?? (chrome.refused[0] && `couldn't load ${chrome.refused[0]}`);
  if (failed) throw new Error(`${page} failed while loading: ${failed}`);
  const gpu = (await evaluate(chrome, session, "window.__mockingbirdGpu === true")) as boolean;
  return { session, targetId, audio, drawVideo, everyFrame, gpu };
}

/** Runs `call` on the page's clock in `tab`, naming `frame` if the page fails. */
export const onClock = (chrome: Chrome, tab: Tab, call: string, frame: number, fps: number) =>
  naming(tab, frame, fps, () => evaluate(chrome, tab.session, `__mockingbird.${call}`));

/** `tab` as it is now, a PNG. Work a page left the GPU is waited for here, so a slow page can fail here too. */
export const capture = (chrome: Chrome, tab: Tab, frame: number, fps: number) =>
  naming(tab, frame, fps, async () => {
    const { data } = await chrome.send<{ data: string }>(
      "Page.captureScreenshot",
      { format: "png", optimizeForSpeed: true },
      tab.session,
    );
    return Buffer.from(data, "base64");
  });

/** Has `tab` drop what it's done with. If it can't, its next frame says why. */
export const cleanUp = (chrome: Chrome, tab: Tab): Promise<void> =>
  chrome.send("HeapProfiler.collectGarbage", {}, tab.session).then(
    () => {},
    () => {},
  );

async function naming<T>(tab: Tab, frame: number, fps: number, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Several tabs share the computer, and each draws the frames the others capture too.
    const way =
      typeof tab.everyFrame === "boolean"
        ? "Draw less in each frame, or render it smaller."
        : "If no frame needs the ones before it, set `mockingbird.everyFrame = false` as the page loads, so a frame is drawn once and not by every tab. If not, draw less in each frame.";
    const slow = message.startsWith("Chrome didn't answer") ? `: its frames are slow. ${way}` : "";
    const heavy = message.endsWith(NO_ROOM) ? ", or make the page smaller or lighter" : "";
    throw new Error(
      `the page failed by ${(frame / fps).toFixed(2)} s (frame ${frame}): ${message}${slow}${heavy}`,
    );
  }
}

async function evaluate(chrome: Chrome, session: string, expression: string): Promise<unknown> {
  const { result, exceptionDetails } = await chrome.send<{
    result?: { value?: unknown };
    exceptionDetails?: { text: string; exception?: { description?: string } };
  }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, session);
  if (exceptionDetails) {
    throw new Error(
      exceptionDetails.exception?.description?.split("\n")[0] ?? exceptionDetails.text,
    );
  }
  return result?.value;
}
