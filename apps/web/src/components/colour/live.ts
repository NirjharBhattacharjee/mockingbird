import { fine, type Grade, type SourceTags, type Timeline } from "@mockingbird/wire";
import { useEffect, useRef, useState } from "react";
import { shownFrom } from "@/lib/clip-at";
import type { View } from "@/lib/framing";
import { changed } from "@/lib/grade";
import { useMoving, useReplaced } from "@/lib/use-grade";
import { type Follows, fixFor, follows, UNKNOWN } from "./decode.ts";
import { endOf, fileAt, keepUp, NEAR } from "./keep-up.ts";
import { IDENTITY, type LutView, lutView, parseCube } from "./lut-view.ts";

/**
 * The colour tab's live view (docs/COLOUR.md §11): while the video plays, the
 * clip under the playhead plays from its own file through the engine's own
 * baked LUT (`GET /api/lut`), in a WebGL2 shader on a canvas over the player.
 * Only the LUT: grain, halation and anything else spatial show in the
 * engine's still, which stays the reference while paused. A grade's mask shows in neither (#917). The frame is first
 * turned from this browser's decode into the engine's (`decode.ts`, #639).
 * Without WebGL2, or a file the browser can't play, nothing is drawn and the
 * player is as it was.
 */

type State = {
  view?: LutView;
  video?: HTMLVideoElement;
  /** The LUT drawn with, the one on its way, and the newest asked for. */
  shown?: string;
  out?: boolean;
  next?: string;
  /** The file's time of the frame last presented, where the browser says (`requestVideoFrameCallback`). */
  media?: number;
  /** Whether frames are drawn with what this browser does with the file's tags, not a guess. */
  sure?: boolean;
  /** The file's time of the frame on the canvas. */
  drawn?: number;
  /** When the last seek, or new file, was asked for (ms), and the seconds the seek took. */
  asked: number;
  took: number;
  /** The timeline's moment the video waits at for the player (`keepUp`). */
  aim?: number;
};

/**
 * The live view of `tl` at `time` with `grade` (the colour tab's, unsaved
 * moves included): the canvas to put over the player while `on`, and `ready`
 * while the frame on it is the player's. While `playing` the clip's file plays muted,
 * kept with the player (`keepUp`), and where it can't keep up it isn't `ready`, so the
 * player's own picture shows; paused, it's at the moment under the playhead.
 * No grade (the colour tab is closed), nothing runs.
 * Under an insert that fills the frame it isn't `ready`: the render shows the
 * insert, where the live view would show the clip under it.
 */
export function useLive(
  tl: Timeline | undefined,
  time: number,
  grade: Grade | undefined,
  playing: boolean,
  viewsAt?: (at: number, src: number) => View[] | undefined,
  shape?: number,
  /** The player's speed menu. */
  rate = 1,
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const s = useRef<State>({ asked: 0, took: 0 });
  /** The render's framing at a moment of the clip's file, from the last render; `draw` reads it each frame. */
  const place = useRef<(video: HTMLVideoElement) => View[] | undefined>(undefined);
  const shapeOf = useRef(shape);
  shapeOf.current = shape;
  const [ready, setReady] = useState(false);
  /** Where each file's frames are, by its address, once its tags have come. */
  const [frames, setFrames] = useState<Record<string, SourceTags["frames"]>>({});
  const fileOf = (t: number) => {
    const clips = tl?.clips ?? [];
    const { source } = fileAt(clips, t);
    return fileAt(clips, t, tl?.fps, source ? frames[source] : undefined);
  };
  const { clip, at, first, speed, source: file } = fileOf(time);
  const source = grade && file;
  const covered = tl?.inserts.some((i) => !i.box && time >= i.start && time < i.start + i.length);
  // Nothing to play, no canvas and no WebGL: a clip with no file of the engine's, or the tab shut.
  const on = !!source;
  // The frame on the canvas is the player's moment, to `NEAR` as it's watched.
  const near = () => Math.abs((s.current.drawn ?? -1e9) - at) / speed <= NEAR;
  const input = grade?.input;
  const settled = grade && `/api/lut?grade=${encodeURIComponent(JSON.stringify(changed(grade)))}`;
  // While a control moves, the small LUT of a grade that has a fine one, which is slow to bake (#894).
  const moving = useMoving(settled ?? "");
  const sized = settled && moving && fine(grade) ? `${settled}&moving=1` : settled;
  // The engine goes by the grade alone; the number makes it another address, so it's asked again.
  const replaced = useReplaced(grade?.lut, tl?.luts);
  const lut = sized && replaced ? `${sized}&replaced=${replaced}` : sized;
  const lutGone = !!grade?.lut && !!tl?.lutsGone?.includes(grade.lut);
  // The file's time back to the timeline's, so a move is where the render has it at that
  // frame, held before the next clip starts (in a transition, before this one ends).
  place.current = (v) => {
    if (!clip || !v.videoHeight) return;
    const t = shownFrom(clip) + ((s.current.media ?? v.currentTime) - first) / speed;
    const moment = Math.min(Math.max(t, shownFrom(clip)), endOf(tl?.clips ?? [], clip) - 1e-3);
    return viewsAt?.(moment, v.videoWidth / v.videoHeight);
  };

  const draw = () => {
    const { view, video, shown } = s.current;
    const c = canvas.current;
    // Mid-seek `currentTime` is already the target but the frame isn't: `seeked` draws it.
    if (!view || !video || !c || video.seeking) return;
    if (!view.draw(video, place.current?.(video), shapeOf.current)) return;
    // `currentTime` runs a frame or two ahead of what `texImage2D` takes while it plays.
    s.current.drawn = s.current.media ?? video.currentTime;
    c.dataset.at = s.current.drawn.toFixed(2);
    c.dataset.lut = shown;
    // Said only of a frame drawn with it: an answer in the middle of a seek waits for `seeked`.
    if (s.current.sure) c.dataset.fixed = "";
    setReady(true);
  };

  // The view and the clip's video, made once the canvas is there and dropped with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: made once while on; `draw` reads refs.
  useEffect(() => {
    const c = canvas.current;
    if (!on || !c) return;
    const view = lutView(c);
    if (!view) return;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    for (const ev of ["loadeddata", "seeked"]) video.addEventListener(ev, draw);
    s.current = { view, video, asked: 0, took: 0 };
    const st = s.current;
    video.addEventListener("seeked", () => {
      // A quick seek after a slow one doesn't make the next quick: falling short costs a second
      // seek, landing early only a wait, so it comes down slowly. One the Mac slept through
      // doesn't count as minutes.
      st.took = Math.min(5, Math.max((performance.now() - st.asked) / 1000, st.took * 0.7));
    });
    video.addEventListener("error", () => setReady(false));
    // Its context gone (a GPU reset, the Mac waking), the canvas is black (#955).
    c.addEventListener("webglcontextlost", () => setReady(false));
    let next = 0;
    const track = (_now: number, m: VideoFrameCallbackMetadata) => {
      // One from before the last seek or file was asked for says nothing of the frame to come.
      if (m.presentationTime >= st.asked) st.media = m.mediaTime;
      // Paused, nothing else draws a frame once it's presented: a seek's, at its own time.
      if (video.paused) draw();
      next = video.requestVideoFrameCallback(track);
    };
    next = video.requestVideoFrameCallback?.(track) ?? 0;
    // Every frame while it plays, and only then.
    let frame = 0;
    const tick = () => {
      draw();
      frame = video.paused ? 0 : requestAnimationFrame(tick);
    };
    video.addEventListener("play", () => {
      if (!frame) frame = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(frame);
      video.cancelVideoFrameCallback?.(next);
      video.removeAttribute("src");
      video.load();
      view.close();
      s.current = { asked: 0, took: 0 };
      setReady(false);
    };
  }, [on]);

  // The clip's file, and where in it.
  useEffect(() => {
    const st = s.current;
    const v = st.video;
    if (!v || !source) return;
    // A seek's frame can be presented before `seeked` or after it, and on a busy page before
    // `seeking` too (#1345), so the last frame's time is dropped here and not on an event. Until the
    // new one's comes, `currentTime` (paused, exact to within the frame) stands in. The same for a new file.
    const ask = () => {
      st.asked = performance.now();
      st.media = undefined;
    };
    if (v.getAttribute("src") !== source) {
      setReady(false);
      st.drawn = st.aim = undefined;
      ask();
      v.src = source;
    }
    const seek = (to: number) => {
      ask();
      v.currentTime = to;
    };
    if (!playing) {
      st.aim = undefined;
      if (!v.paused) v.pause();
      if (Math.abs(v.currentTime - at) > 1e-3) seek(at);
      return;
    }
    v.playbackRate = speed * rate;
    // A seek asked for in the middle of one starts it over, and none would ever land (#916).
    if (v.seeking) return;
    const next = keepUp({
      ...{ time, now: v.currentTime, speed, rate, took: st.took, aim: st.aim },
      end: clip && endOf(tl?.clips ?? [], clip),
      file: (t) => {
        const f = fileOf(t);
        return f.source === source ? f.at : undefined;
      },
    });
    st.aim = next.aim;
    if (next.seek !== undefined) seek(next.seek);
    if (!next.play) v.pause();
    else if (v.paused) v.play().catch(() => {});
  });

  // The file's tags and what this browser does with them, once per file and input.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `draw` reads refs.
  useEffect(() => {
    const st = s.current;
    if (!st.view || !source || !input) return;
    // Until it's known the frame is drawn as the browser decodes it, as before #639.
    st.view.fix(IDENTITY);
    st.sure = false;
    if (canvas.current) delete canvas.current.dataset.fixed;
    let gone = false;
    let late: ReturnType<typeof setTimeout> | undefined;
    fetch(source.replace(/\/source\?/, "/tags?"), { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<SourceTags>) : Promise.reject()))
      .then(async (tags) => {
        setFrames((had) => ({ ...had, [source]: tags.frames }));
        const fix = (f: Follows, sure: boolean) => {
          if (gone || s.current !== st || !st.view) return;
          st.view.fix(fixFor(f, tags, input));
          st.sure = sure;
          draw();
        };
        // Until the answer comes, go by a browser that follows no tag; then the frame is drawn again.
        late = setTimeout(() => fix(UNKNOWN, false), 5000);
        const known = await follows();
        clearTimeout(late);
        fix(known, true);
      })
      .catch(() => {});
    return () => {
      gone = true;
      clearTimeout(late);
    };
  }, [source, input, on]);

  // The LUT, one request at a time and the newest next, so it never steps back to an older grade.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `lut` stands for the grade.
  useEffect(() => {
    s.current.next = lut;
    // Back in the library it can be another LUT, or the first this view gets (#1191).
    if (lutGone) s.current.shown = "";
    const pump = () => {
      const st = s.current;
      const url = st.next;
      if (st.out || !url || url === st.shown || !st.view) return;
      st.out = true;
      fetch(url, { credentials: "same-origin" })
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
        .then((text) => {
          if (s.current !== st || !st.view) return;
          st.view.lut(parseCube(text));
          st.shown = url;
          draw();
        })
        // A grade the engine can't bake keeps the last LUT, and the still says what's wrong. It
        // isn't asked for again until the grade changes or the video is fetched: that would never stop.
        .catch(() => {
          if (st.next === url) st.next = undefined;
        })
        .finally(() => {
          st.out = false;
          if (s.current === st) pump();
        });
    };
    pump();
  }, [lut, on, tl]);

  return { canvas, ready: ready && !covered && near(), on };
}
