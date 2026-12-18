/**
 * The fake server's pictures: a made-up interview drawn on a canvas in the
 * page, as stills and as a recorded clip, so nothing comes from the network
 * or the engine. Outside a browser (the unit tests) there are none.
 */

/** The size of a still, and of a recorded clip unless the page's address asks for another shape. */
const W = 320;
const H = 180;
/** `?shape=9x16` or `1x1` records the clip in that shape, as a vertical or a square video; any other is 16:9. */
const SHAPES: Record<string, [number, number]> = { "9x16": [180, 320], "1x1": [240, 240] };

/** A frame of a made-up interview: a sky, a hill and a speaker, at a hue and brightness. */
function draw(
  c: CanvasRenderingContext2D,
  o: { hue: number; light?: number; caption?: string; title?: string },
  size: [number, number] = [W, H],
) {
  const [w, h] = size;
  const light = o.light ?? 1;
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, `hsl(${o.hue} 60% ${62 * light}%)`);
  sky.addColorStop(1, `hsl(${o.hue + 30} 55% ${82 * light}%)`);
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);
  c.fillStyle = `hsl(${o.hue + 120} 35% ${38 * light}%)`;
  c.beginPath();
  c.ellipse(w * 0.3, h * 1.05, w * 0.6, h * 0.4, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = `hsl(25 30% ${30 * light}%)`;
  c.beginPath();
  c.ellipse(w * 0.62, h * 0.95, 46, 52, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = `hsl(28 45% ${66 * light}%)`;
  c.beginPath();
  c.arc(w * 0.62, h * 0.42, 24, 0, Math.PI * 2);
  c.fill();
  if (o.title) {
    // Where the timeline's first text says it is: across the middle, a quarter of the way down.
    c.font = "600 15px system-ui, sans-serif";
    c.fillStyle = "#fff";
    c.textAlign = "center";
    c.fillText(o.title, w / 2, h * 0.25 + 5);
  }
  if (o.caption) {
    c.font = "600 15px system-ui, sans-serif";
    const box = c.measureText(o.caption).width + 16;
    c.fillStyle = "rgba(0,0,0,0.65)";
    c.fillRect((w - box) / 2, h - 36, box, 24);
    c.fillStyle = "#fff";
    c.textAlign = "center";
    c.fillText(o.caption, w / 2, h - 19);
  }
}

const browser = typeof document !== "undefined";

export function still(o: Parameters<typeof draw>[1]): string | undefined {
  if (!browser) return undefined;
  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const c = canvas.getContext("2d");
  if (!c) return undefined;
  draw(c, o);
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** Two seconds of the scene drifting through hues, recorded into a `blob:` address. */
export async function record(): Promise<string | undefined> {
  if (!browser || typeof MediaRecorder === "undefined") return undefined;
  const size = SHAPES[new URLSearchParams(location.search).get("shape") ?? ""] ?? [W, H];
  const canvas = Object.assign(document.createElement("canvas"), {
    width: size[0],
    height: size[1],
  });
  const c = canvas.getContext("2d");
  if (!c) return undefined;
  const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: "video/webm" });
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => parts.push(e.data);
  const done = new Promise((r) => {
    rec.onstop = r;
  });
  const start = performance.now();
  const frame = () => {
    const t = (performance.now() - start) / 2000;
    draw(
      c,
      {
        hue: 200 + t * 60,
        caption: t < 0.5 ? "So here's the thing" : "It changed everything",
        title: t < 0.5 ? undefined : "Ana Duarte, designer",
      },
      size,
    );
    if (rec.state === "recording") requestAnimationFrame(frame);
  };
  rec.start();
  frame();
  setTimeout(() => rec.stop(), 2000);
  await done;
  return URL.createObjectURL(new Blob(parts, { type: "video/webm" }));
}
