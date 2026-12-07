import type { Bar, Changed, ThreadVideo, Timeline, VersionInfo } from "@mockingbird/wire";

/**
 * The fake server's video side: canned renders, versions and a timeline for
 * its threads. Pictures are drawn on a canvas in the page and the clip is
 * recorded from one, so nothing comes from the network or the engine. Outside
 * a browser (the unit tests) the pictures are left out.
 */

const W = 320;
const H = 180;

/** A frame of a made-up interview: a sky, a hill and a speaker, at a hue and brightness. */
function draw(c: CanvasRenderingContext2D, o: { hue: number; light?: number; caption?: string }) {
  const light = o.light ?? 1;
  const sky = c.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, `hsl(${o.hue} 60% ${62 * light}%)`);
  sky.addColorStop(1, `hsl(${o.hue + 30} 55% ${82 * light}%)`);
  c.fillStyle = sky;
  c.fillRect(0, 0, W, H);
  c.fillStyle = `hsl(${o.hue + 120} 35% ${38 * light}%)`;
  c.beginPath();
  c.ellipse(W * 0.3, H * 1.05, W * 0.6, H * 0.4, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = `hsl(25 30% ${30 * light}%)`;
  c.beginPath();
  c.ellipse(W * 0.62, H * 0.95, 46, 52, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = `hsl(28 45% ${66 * light}%)`;
  c.beginPath();
  c.arc(W * 0.62, H * 0.42, 24, 0, Math.PI * 2);
  c.fill();
  if (o.caption) {
    c.font = "600 15px system-ui, sans-serif";
    const w = c.measureText(o.caption).width + 16;
    c.fillStyle = "rgba(0,0,0,0.65)";
    c.fillRect((W - w) / 2, H - 36, w, 24);
    c.fillStyle = "#fff";
    c.textAlign = "center";
    c.fillText(o.caption, W / 2, H - 19);
  }
}

const browser = typeof document !== "undefined";

function still(o: Parameters<typeof draw>[1]): string | undefined {
  if (!browser) return undefined;
  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const c = canvas.getContext("2d");
  if (!c) return undefined;
  draw(c, o);
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** Two seconds of the scene drifting through hues, recorded into a `blob:` address. */
async function record(): Promise<string | undefined> {
  if (!browser || typeof MediaRecorder === "undefined") return undefined;
  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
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
    draw(c, {
      hue: 200 + t * 60,
      caption: t < 0.5 ? "So here's the thing" : "It changed everything",
    });
    if (rec.state === "recording") requestAnimationFrame(frame);
  };
  rec.start();
  frame();
  setTimeout(() => rec.stop(), 2000);
  await done;
  return URL.createObjectURL(new Blob(parts, { type: "video/webm" }));
}

const bar = (id: string, start: number, length: number, label: string, hue?: number): Bar => {
  const s = hue === undefined ? undefined : still({ hue });
  return { id, start, length, label, ...(s ? { still: s } : {}) };
};

function timeline(): Timeline {
  return {
    name: "Interview",
    length: 96,
    clips: [
      bar("c1", 0, 12, "Opening line", 200),
      bar("c2", 12, 31, "Why Lisbon", 170),
      bar("c3", 43, 8, "The laugh", 30),
      bar("c4", 51, 27, "Moving here", 260),
      bar("c5", 78, 18, "Last word", 320),
    ],
    texts: [bar("x1", 1, 5, "Ana Duarte, designer"), bar("x2", 44, 6, "Lisbon, 2019")],
    inserts: [bar("i1", 20, 9, "Tram on the hill", 50), bar("i2", 60, 7, "Map of the city")],
    sound: [bar("s1", 0, 96, "Soft piano")],
    captions: true,
  };
}

const change = (text: string, before?: Parameters<typeof still>[0], after?: typeof before) => {
  const c: Changed = { text };
  const b = before && still(before);
  const a = after && still(after);
  if (b) c.before = b;
  if (a) c.after = a;
  return c;
};

function versions(now: number): VersionInfo[] {
  return [
    {
      id: "v3",
      at: now - 120_000,
      title: "Warmer colour and captions",
      changes: [
        change("Warmed the colour so skin looks natural.", { hue: 210, light: 0.75 }, { hue: 200 }),
        change(
          "Added captions in white with a soft shadow.",
          { hue: 200 },
          { hue: 200, caption: "So here's the thing" },
        ),
        change("Moved the title up so it clears her face.", undefined, { hue: 30 }),
        change("Turned the music down under the talking."),
        change("Cut the cough at 0:51.", { hue: 260, light: 0.9 }, { hue: 260 }),
      ],
    },
    {
      id: "v2",
      at: now - 3_600_000,
      title: "Cut the pauses",
      changes: [
        change("Took out 14 pauses, 23 seconds in all.", { hue: 170, light: 0.8 }, { hue: 170 }),
        change("Dropped the two false starts at the beginning."),
      ],
    },
    {
      id: "v1",
      at: now - 86_400_000,
      title: "First cut",
      changes: [change("Put the interview on the timeline.", undefined, { hue: 200 })],
    },
  ];
}

const empty = (): ThreadVideo => ({ outputs: [], versions: [], timelines: [], canKeep: false });

export function fakeVideo() {
  const now = Date.now();
  const clip = record();
  const videos = new Map<string, ThreadVideo>();
  const made = (thread: string) => {
    let v = videos.get(thread);
    if (!v) {
      v = thread === "t1" || thread === "t2" ? rich(now) : empty();
      videos.set(thread, v);
    }
    return v;
  };
  const rich = (at: number): ThreadVideo => ({
    outputs: [
      { name: "interview-preview.webm", url: "", at: at - 90_000, bytes: 8e5, draft: true },
      { name: "interview.webm", url: "", at: at - 3_500_000, bytes: 2e6, draft: false },
    ],
    versions: versions(at),
    timelines: [
      timeline(),
      { name: "Short", length: 30, clips: [], texts: [], inserts: [], sound: [], captions: false },
    ],
    canKeep: true,
  });

  return {
    video: async (thread: string): Promise<ThreadVideo> => {
      const url = (await clip) ?? "";
      const v = made(thread);
      return structuredClone({ ...v, outputs: v.outputs.map((o) => ({ ...o, url })) });
    },
    back: async (thread: string, version: string) => {
      const v = made(thread);
      const to = v.versions.find((x) => x.id === version);
      if (!to) throw new Error("That version isn't there any more.");
      v.versions.unshift({
        id: `v${v.versions.length + 1}`,
        at: Date.now(),
        title: `Went back to “${to.title}”`,
        changes: [{ text: `The video is back to how it was at “${to.title}”.` }],
      });
      v.canKeep = true;
    },
    keep: async (thread: string) => {
      made(thread).canKeep = false;
    },
    /** What a preview render leaves behind: a new draft output. */
    render: (thread: string) => {
      const name = `preview-${Date.now()}.webm`;
      made(thread).outputs.unshift({ name, url: "", at: Date.now(), bytes: 8e5, draft: true });
    },
  };
}
