/**
 * What a page that has loaded is still doing (#985). `load` doesn't wait for a module's own `await`,
 * for a loader's callback or for a timer, and nothing says when a page's setup is over. So one that
 * hasn't set `mockingbird.draw` is waited for while it works, and starts once it has been quiet.
 */

/** Looks in a row, `every` ms apart, that find nothing going on; and the longest wait, in ms. */
const QUIET = { looks: 12, every: 25 };
const SETUP = 10_000;

/** A DevTools event, as far as it says that a request began or ended. */
type Event = {
  method?: string;
  sessionId?: string;
  params?: { requestId: string; type?: string };
};

/** The requests each tab has in flight, from the events `Network.enable` makes Chrome send. */
export function requests() {
  const open = new Map<string, Set<string>>();
  return {
    hear({ method, sessionId = "", params }: Event) {
      if (!method?.startsWith("Network.") || !params) return;
      const mine = open.get(sessionId) ?? new Set();
      open.set(sessionId, mine);
      if (method === "Network.requestWillBeSent") mine.add(params.requestId);
      // Chrome reads a video only as far ahead as it needs, so its request may never end.
      else if (method === "Network.responseReceived" && params.type !== "Media") return;
      else if (/\.(loadingFinished|loadingFailed|responseReceived)$/.test(method))
        mine.delete(params.requestId);
    },
    busy: (session: string) => !!open.get(session)?.size,
  };
}

/**
 * Page script defining `working()`: whether a timer is due, a worker owes an answer, or something slow
 * that Chrome does beside the page's own script is under way. What's not counted here (a request is,
 * by `requests`) still gets the quiet time.
 */
export const pageWork = `
  const real = performance.now.bind(performance);
  const later = setTimeout;
  const dues = new Map();
  const owing = new Set();
  let under = 0;
  let until;
  // An interval counts until it first fires: from then on it's a loop, or looks for work counted elsewhere.
  for (const set of ["setTimeout", "setInterval"]) {
    const native = window[set];
    window[set] = (cb, ms, ...args) => {
      const id = native(() => {
        dues.delete(id);
        return typeof cb === "function" ? cb.apply(window, args) : (0, eval)(String(cb));
      }, ms);
      dues.set(id, real() + (Number(ms) || 0));
      return id;
    };
  }
  for (const clear of ["clearTimeout", "clearInterval"]) {
    const native = window[clear];
    window[clear] = (id) => (dues.delete(Number(id)), native(id));
  }
  const slow = [
    [window, "fetch", "createImageBitmap"],
    [WebAssembly, "compile", "instantiate", "compileStreaming", "instantiateStreaming"],
    [Response.prototype, "arrayBuffer", "blob", "json", "text"],
    [HTMLImageElement.prototype, "decode"],
    [FontFace.prototype, "load"],
    [window.FontFaceSet?.prototype, "load"],
    [window.BaseAudioContext?.prototype, "decodeAudioData"],
    [window.OfflineAudioContext?.prototype, "startRendering"],
    [window.ImageDecoder?.prototype, "decode"],
    [window.GPU?.prototype, "requestAdapter"],
    [window.GPUAdapter?.prototype, "requestDevice"],
    [window.GPUDevice?.prototype, "createRenderPipelineAsync", "createComputePipelineAsync", "popErrorScope"],
    [window.GPUBuffer?.prototype, "mapAsync"],
    [window.GPUQueue?.prototype, "onSubmittedWorkDone"],
  ];
  for (const [on, ...names] of slow)
    for (const name of names) {
      const native = on?.[name];
      if (!native) continue;
      on[name] = function (...args) {
        under++;
        // The page gets this promise and not Chrome's, so a failure nobody handles is still one.
        return native.apply(this, args).finally(() => under--);
      };
    }
  const post = Worker.prototype.postMessage;
  const heard = new WeakSet();
  Worker.prototype.postMessage = function (...args) {
    if (!heard.has(this))
      for (const type of ["message", "messageerror", "error"]) this.addEventListener(type, () => owing.delete(this));
    heard.add(this);
    owing.add(this);
    return post.apply(this, args);
  };
  const end = Worker.prototype.terminate;
  Worker.prototype.terminate = function () {
    owing.delete(this);
    return end.call(this);
  };
  const working = () => {
    // A timer due after the wait's end isn't worth waiting for.
    until ??= real() + ${SETUP};
    return under > 0 || owing.size > 0 || [...dues.values()].some((due) => due < until);
  };
`;

/**
 * Waits for a page to be done setting itself up. `look` asks the page: "ready" when there's nothing
 * to wait for, or whether it's "busy" or "quiet"; `loading` is whether it has a request in flight.
 * Looks are counted, not time, so a page too busy to answer isn't taken for a quiet one.
 */
export async function settled(look: () => Promise<unknown>, loading: () => boolean): Promise<void> {
  let said = await look(); // answers once the page has loaded
  const end = performance.now() + SETUP;
  for (let quiet = 0; said !== "ready" && performance.now() < end; said = await look()) {
    quiet = said === "busy" || loading() ? 0 : quiet + 1;
    if (quiet > QUIET.looks) return;
    await Bun.sleep(QUIET.every);
  }
}
