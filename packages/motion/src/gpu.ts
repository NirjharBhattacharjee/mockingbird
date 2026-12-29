/** What a page's error starts with when its WebGPU canvas needs Chrome started for it. */
const FOR_WEBGPU = "mockingbird: start again for WebGPU";
export const wantsWebGpu = (error: unknown) =>
  error instanceof Error && error.message.includes(FOR_WEBGPU);

/**
 * Page script that watches the GPU (#984), for `gpuCheck()` to be called after
 * each frame. A context the GPU lost draws nothing from then on, and Chrome
 * says so only to a page that listens, so a clip would go on blank. With
 * `webgpu` false, a WebGPU canvas is an error too, one `wantsWebGpu` knows:
 * this Chrome would leave it blank.
 */
export const gpuWatch = (webgpu: boolean) => `
  const LOST = "the GPU gave up on this page while it drew, so its picture is gone. A frame that asks for too much at once does that: draw less in each frame (fewer passes, samples or particles, or smaller textures), or try again if something else was using the GPU";
  // Weak, so a canvas the page is done with can go.
  const contexts = new Map();
  const watched = new WeakSet();
  let made = 0;
  let gpuFailed = "";
  // A page in an iframe has a watch of its own, which nobody asks: it tells the top page's.
  const gpuGone = (why) => {
    gpuFailed ||= why;
    if (window !== top) try { top.__mockingbird.gpuGone(why); } catch {}
  };
  const transfer = HTMLCanvasElement.prototype.transferControlToOffscreen;
  HTMLCanvasElement.prototype.transferControlToOffscreen = function () {
    warnings.add("the page handed a canvas to a worker. What a worker draws reaches the page late, so frames can come out wrong or blank: draw on the page instead.");
    return transfer.call(this);
  };
  for (const C of [HTMLCanvasElement, OffscreenCanvas]) {
    const get = C.prototype.getContext;
    C.prototype.getContext = function (type, ...rest) {
      const c = get.call(this, type, ...rest);
      // Told to the top page, from a frame too, for how many tabs draw it (#1357).
      if (c && /webg/.test(type)) try { top.__mockingbirdGpu = true; } catch {}
      if (c && type === "webgpu" && !${webgpu}) gpuGone(${JSON.stringify(FOR_WEBGPU)});
      if (c && /webgl/.test(type) && !watched.has(c)) {
        watched.add(c);
        contexts.set(++made, new WeakRef(c));
      }
      return c;
    };
  }
  // A page that lets a context go itself has lost nothing.
  for (const P of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
    const get = P.getExtension;
    P.getExtension = function (name) {
      const got = get.call(this, name);
      if (got && String(name).toLowerCase() === "webgl_lose_context" && !Object.hasOwn(got, "loseContext")) {
        const lose = got.loseContext;
        got.loseContext = () => {
          for (const [n, c] of contexts) if (c.deref() === this) contexts.delete(n);
          lose.call(got);
        };
      }
      return got;
    };
    // Chrome says only that the program isn't valid; the shader's own message has the line. It goes to
    // the console, with what three.js says there itself.
    const use = P.useProgram;
    P.useProgram = function (program) {
      if (program && !watched.has(program)) {
        watched.add(program);
        if (!this.getProgramParameter(program, this.LINK_STATUS) && !this.isContextLost()) {
          const said = (this.getAttachedShaders(program) ?? []).map((s) => this.getShaderInfoLog(s)).join("");
          console.error((said || this.getProgramInfoLog(program) || "").replaceAll("\\0", "").trim());
        }
      }
      return use.call(this, program);
    };
  }
  if (globalThis.GPUAdapter) {
    const ask = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...a) {
      const device = await ask.apply(this, a);
      device.lost.then(({ reason, message }) => {
        if (reason !== "destroyed") gpuGone(LOST + (message ? " (" + message + ")" : ""));
      });
      return device;
    };
  }
  const gpuCheck = () => {
    for (const [n, weak] of contexts) {
      const c = weak.deref();
      if (!c) contexts.delete(n);
      // Past 16, Chrome drops the one used longest ago, which a page making one a frame is done with. It
      // never drops the newest, so that one lost, or one on show, is the GPU's doing.
      else if (c.isContextLost() && (made <= 16 || n === made || c.canvas.isConnected)) gpuFailed ||= LOST;
    }
    if (gpuFailed) throw new Error(gpuFailed);
  };
`;
