import type { Bar, HandEdit, HandOp, ThreadVideo, Timeline } from "@mockingbird/wire";
import { SIZE } from "@/lib/hand";
import { gradeClip } from "./fake-grade";
import { waveOf } from "./fake-wave";

/** How long the fake takes every source file to be, so an end past it can be refused. */
const SOURCE = 600;

const OUTSIDE = "That would put it outside the picture, so nothing was changed.";
const inside = (y: number) => y >= 0 && y <= 1;

/** Where `e`'s video is in `v`. As on the server, a thread with no video gets one for a clip added to it. */
export function videoFor(v: ThreadVideo, e: HandEdit): number {
  if (!v.timelines.length && e.ops.every((x) => x.op === "add")) {
    const none = { length: 0, clips: [], texts: [], inserts: [], sound: [], captions: false };
    v.timelines.push({ name: e.video, ...none });
  }
  return v.timelines.findIndex((x) => x.name === e.video);
}

/**
 * Makes a change by hand to a fake timeline, roughly as the edit tool would,
 * and says what it did, a sentence per operation. It throws before the
 * timeline is whole again if an operation can't be done, so the caller hands
 * it a copy and keeps the copy only when it returns.
 */
export function applyOps(tl: Timeline, ops: HandOp[]): string[] {
  const laid = () => [...tl.texts, ...tl.inserts, ...tl.sound];
  // What's tied to a clip is found by its origin, the clip's start, before any clip moves.
  const tied = new Map<Bar, Bar>();
  for (const b of laid()) {
    const clip = b.origin === undefined ? undefined : tl.clips.find((c) => c.start === b.origin);
    if (clip) tied.set(b, clip);
  }
  /** How long before it's seen each clip is heard. */
  const leads = new Map(tl.clips.map((c) => [c, c.heard ? c.start - c.heard.start : 0]));
  const drop = (b: Bar) => {
    for (const row of [tl.texts, tl.inserts, tl.sound]) {
      if (row.includes(b)) row.splice(row.indexOf(b), 1);
    }
  };

  // The server takes a fixed word on its own, as the engine makes it.
  if (ops.length > 1 && ops.some((op) => op.op === "fix_word")) {
    throw new Error("Fix one word at a time.");
  }
  const said = ops.map((op) => {
    if (op.op === "add") {
      let n = tl.clips.length + 1;
      while (tl.clips.some((c) => c.id === `c${n}`)) n++;
      // ponytail: every clip added here is ten seconds long, whatever the library says.
      const wave = waveOf(op.name);
      tl.clips.push({ id: `c${n}`, start: 0, length: 0, label: op.name, from: 0, to: 10, wave });
      return `Added “${op.name}”.`;
    }
    if (op.op === "fix_word") {
      if (!tl.captions) throw new Error("This video has no captions.");
      return `Fixed a word in the captions to read “${op.word}”.`;
    }
    if (op.op === "captions") {
      if (!tl.captions) throw new Error("This video has no captions to move.");
      if (!inside(op.y)) throw new Error(OUTSIDE);
      tl.captionsY = op.y;
      return "Moved the captions.";
    }
    const at = tl.clips.findIndex((c) => c.id === op.id);
    const clip = tl.clips[at];
    const item = laid().find((b) => b.id === op.id);
    const name = `“${(clip ?? item)?.label}”`;
    if (!clip && !item) throw new Error("That isn't on the timeline any more.");
    if (op.op === "remove") {
      if (clip) {
        tl.clips.splice(at, 1);
        for (const [b, c] of tied) if (c === clip) drop(b);
      } else if (item) drop(item);
      return `Took out ${name}.`;
    }
    if (op.op === "set" && item) {
      if (op.text !== undefined) Object.assign(item, { text: op.text, label: op.text });
      const from = op.from ?? op.at;
      if (from !== undefined) item.from = from;
      if (op.to !== undefined) item.to = op.to;
      if (op.y !== undefined) {
        if (!inside(op.y)) throw new Error(OUTSIDE);
        item.y = op.y;
      }
      if (op.x !== undefined) {
        if (!inside(op.x)) throw new Error(OUTSIDE);
        item.x = op.x;
      }
      if (op.size !== undefined) {
        if (op.size < SIZE[0] || op.size > SIZE[1]) {
          throw new Error(
            "A text can be from a quarter to four times the size of the captions, so nothing was changed.",
          );
        }
        item.size = op.size;
      }
      // ponytail: any name is taken; the server refuses one that's neither pinned nor in the library.
      if (op.font !== undefined) item.font = op.font;
      if (op.box) {
        const { x, y, w, h } = op.box;
        if (item.follows) {
          throw new Error(
            "That one follows something in the picture, so it can't be moved by hand.",
          );
        }
        if (w < 0.01 || h < 0.01) {
          throw new Error("That would make it too small to see, so nothing was changed.");
        }
        if (x < 0 || y < 0 || x + w > 1.001 || y + h > 1.001) throw new Error(OUTSIDE);
        item.box = op.box;
      }
      return `Changed ${name}.`;
    }
    if (!clip || op.op === "set") throw new Error("That can't be changed this way.");
    if (op.op === "grade") return gradeClip(clip, op);
    if (op.op === "trim") {
      if ((op.to ?? 0) > SOURCE) throw new Error("That's past the end of the footage.");
      Object.assign(clip, { from: op.from ?? clip.from, to: op.to ?? clip.to });
      return `Trimmed ${name}.`;
    }
    if (op.op === "split") {
      let n = tl.clips.length + 1;
      while (tl.clips.some((c) => c.id === `c${n}`)) n++;
      tl.clips.splice(at + 1, 0, { ...clip, id: `c${n}`, from: op.at });
      clip.to = op.at;
      return `Split ${name} in two.`;
    }
    tl.clips.splice(op.index, 0, ...tl.clips.splice(at, 1));
    return `Moved ${name}.`;
  });

  // Clips play end to end, and what's laid over them is timed from its clip's new start.
  let end = 0;
  for (const c of tl.clips) {
    c.start = end;
    c.length = ((c.to ?? 0) - (c.from ?? 0)) / (c.speed ?? 1);
    end += c.length;
  }
  // The first can't be heard early. A clip is heard until the next one is.
  const lead = (i: number) => (i && leads.get(tl.clips[i] as Bar)) || 0;
  for (const [i, c] of tl.clips.entries()) {
    delete c.heard;
    const [mine, next] = [lead(i), lead(i + 1)];
    if (!mine && !next) continue;
    const from = (c.from ?? 0) - mine * (c.speed ?? 1);
    c.heard = { start: c.start - mine, length: c.length + mine - next, from };
  }
  tl.length = end;
  for (const b of laid()) {
    const clip = tied.get(b);
    if (clip) b.origin = clip.start;
    b.start = (b.origin ?? 0) + (b.from ?? 0);
    if (b.to !== undefined) b.length = b.to - (b.from ?? 0);
    else b.length = Math.max(0, end - b.start);
  }
  return said;
}
