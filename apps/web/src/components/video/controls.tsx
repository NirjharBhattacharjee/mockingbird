import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import {
  type KeyboardEvent,
  memo,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { clamp } from "@/lib/layout";
import { getPref, setPref } from "@/lib/prefs";
import { clock } from "@/lib/video";
import { Button } from "../ui/button";
import { tenths } from "./graded";

const SPEEDS = [0.5, 1, 1.25, 1.5, 2];

/** The speed picked last, which a new render plays at too. */
export const keptSpeed = () => {
  const saved = getPref("player.speed");
  return typeof saved === "number" && SPEEDS.includes(saved) ? saved : 1;
};
const keptVolume = () => {
  const saved = getPref("player.volume");
  return typeof saved === "number" && saved >= 0 && saved <= 1 ? saved : 1;
};

/** A video's length in seconds, 0 until it's known. */
const lengthOf = (v: HTMLVideoElement) => (Number.isFinite(v.duration) ? v.duration : 0);

/** Plays, or pauses what's playing. One that couldn't be read is tried again. */
export function playOrPause(v: HTMLVideoElement | null) {
  if (!v) return;
  if (v.error) v.load();
  if (v.paused) v.play().catch(() => {});
  else v.pause();
}

/**
 * The keys of the picture and the bar under it, as the browser's own player had them: Space plays
 * and pauses, Left and Right go a hundredth of the video, Home and End to its ends, and Up and
 * Down change the volume. The page's keys leave these controls alone (`OWN` in lib/keys.ts), so
 * none acts twice. A button keeps its Space, and the marks and the speed menu all their keys.
 */
export function playerKeys(e: KeyboardEvent, v: HTMLVideoElement | null) {
  const on = e.target as HTMLElement;
  if (!v || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
  if (on.closest("[data-picture], select")) return;
  const length = lengthOf(v);
  const seek = (to: number) => {
    if (length) v.currentTime = clamp(to, 0, length);
  };
  const by = (share: number) => seek(v.currentTime + length * share);
  const louder = (n: number) => {
    v.volume = clamp(v.volume + n, 0, 1);
    v.muted = false;
  };
  const scrub = on.role === "slider";
  if (e.key === " ") {
    if (on.closest("button")) return;
    if (!e.repeat) playOrPause(v);
  } else if (on.matches("input")) return;
  else if (e.key === "ArrowLeft" || (scrub && e.key === "ArrowDown")) by(-0.01);
  else if (e.key === "ArrowRight" || (scrub && e.key === "ArrowUp")) by(0.01);
  else if (e.key === "ArrowUp") louder(0.05);
  else if (e.key === "ArrowDown") louder(-0.05);
  else if (e.key === "PageUp" && scrub) by(0.1);
  else if (e.key === "PageDown" && scrub) by(-0.1);
  else if (e.key === "Home") seek(0);
  else if (e.key === "End") seek(length);
  else return;
  e.preventDefault();
}

const BUTTON = "text-muted-foreground max-lg:size-10 max-md:size-10 pointer-coarse:size-10";

/**
 * The player's controls, under the picture and never over it, where the browser's own covered
 * captions and the marks to drag. The track and the time are written straight to the page, so
 * they follow the playhead every frame without drawing the bar again.
 */
export const Controls = memo(function Controls(props: {
  player: RefObject<HTMLVideoElement | null>;
  /** The render that's showing. Each has a player of its own. */
  render: string;
  /** The picture and this bar, which fill the screen together. */
  frame: RefObject<HTMLElement | null>;
  /** More controls, at the right of the bar before full screen. */
  extra?: ReactNode;
}) {
  const { player, render, frame } = props;
  const [paused, setPaused] = useState(true);
  const [sound, setSound] = useState(() => ({
    volume: keptVolume(),
    muted: getPref("player.muted") === true,
  }));
  const [speed, setSpeed] = useState(keptSpeed);
  const [full, setFull] = useState(false);
  const track = useRef<HTMLDivElement>(null);
  const now = useRef<HTMLSpanElement>(null);
  const total = useRef<HTMLSpanElement>(null);
  /** The track is held: the video that was showing, and whether it goes on playing once let go. */
  const held = useRef<{ v: HTMLVideoElement; playing: boolean }>(undefined);

  // A new render plays as loud and as fast as the last one, from before its first frame.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new render is a new player in the same ref.
  useLayoutEffect(() => {
    const v = player.current;
    if (!v) return;
    v.volume = keptVolume();
    v.muted = getPref("player.muted") === true;
    v.defaultPlaybackRate = keptSpeed();
    v.playbackRate = keptSpeed();
  }, [player, render]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new render is a new player in the same ref.
  useEffect(() => {
    const v = player.current;
    if (!v) return;
    let next = 0;
    let said = "";
    const draw = () => {
      const bar = track.current;
      if (!bar || !now.current || !total.current) return;
      const length = lengthOf(v);
      const at = Math.min(v.currentTime, length);
      bar.style.setProperty("--at", `${length ? (at / length) * 100 : 0}%`);
      const time = tenths(at);
      const of = clock(Math.round(length));
      if (said === time + of) return;
      said = time + of;
      now.current.textContent = time;
      total.current.textContent = of;
      bar.ariaValueNow = at.toFixed(1);
      bar.ariaValueMax = length.toFixed(1);
      bar.ariaValueText = `${time} of ${of}`;
    };
    const follow = () => {
      cancelAnimationFrame(next);
      draw();
      if (!v.paused) next = requestAnimationFrame(follow);
    };
    const moved = () => {
      setPaused(v.paused);
      follow();
    };
    const heard = () => {
      setSound({ volume: v.volume, muted: v.muted });
      if (v.volume !== keptVolume()) setPref("player.volume", v.volume);
      if (v.muted !== (getPref("player.muted") === true)) setPref("player.muted", v.muted);
    };
    const rate = () => setSpeed(v.playbackRate);
    const off = new AbortController();
    const on = { signal: off.signal };
    for (const e of ["play", "pause", "ended", "emptied", "seeking", "seeked", "durationchange"])
      v.addEventListener(e, moved, on);
    v.addEventListener("volumechange", heard, on);
    v.addEventListener("ratechange", rate, on);
    moved();
    rate();
    return () => {
      off.abort();
      cancelAnimationFrame(next);
    };
  }, [player, render]);

  useEffect(() => {
    const changed = () => setFull(!!frame.current && document.fullscreenElement === frame.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, [frame]);

  const to = (e: PointerEvent<HTMLElement>) => {
    const v = player.current;
    const box = e.currentTarget.getBoundingClientRect();
    if (v && lengthOf(v))
      v.currentTime = clamp((e.clientX - box.left) / box.width, 0, 1) * lengthOf(v);
  };
  const silent = sound.muted || sound.volume === 0;

  return (
    <fieldset aria-label="Player controls" data-controls className="min-w-0 shrink-0">
      <div
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label="Playhead"
        aria-valuemin={0}
        aria-valuemax={0}
        aria-valuenow={0}
        className="group relative h-6 cursor-pointer touch-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10"
        onPointerDown={(e) => {
          const v = player.current;
          if (e.button !== 0 || !v) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          held.current = { v, playing: !v.paused };
          v.pause();
          to(e);
        }}
        onPointerMove={(e) => held.current && to(e)}
        // Let go, or taken away: the system cancels a touch without a pointerup (#956).
        onLostPointerCapture={() => {
          const h = held.current;
          held.current = undefined;
          if (h?.playing && h.v === player.current) h.v.play().catch(() => {});
        }}
      >
        <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-muted" />
        <span className="absolute top-1/2 left-0 h-1 w-(--at) -translate-y-1/2 rounded-full bg-primary" />
        <span className="absolute top-1/2 left-(--at) size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary" />
      </div>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon-sm"
          className={BUTTON}
          aria-label={paused ? "Play the video" : "Pause the video"}
          title={paused ? "Play" : "Pause"}
          onClick={() => playOrPause(player.current)}
        >
          {paused ? <Play /> : <Pause />}
        </Button>
        <span className="mr-auto text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          <span ref={now} className="text-foreground" /> / <span ref={total} />
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          className={BUTTON}
          aria-label="Mute"
          aria-pressed={silent}
          title={silent ? "Turn the sound on" : "Mute"}
          onClick={() => {
            const v = player.current;
            if (!v) return;
            if (silent && v.volume === 0) v.volume = 1;
            v.muted = !silent;
          }}
        >
          {silent ? <VolumeX /> : <Volume2 />}
        </Button>
        {/* A touch screen has volume buttons of its own, and no room here. */}
        <input
          type="range"
          aria-label="Volume"
          min={0}
          max={1}
          step={0.05}
          value={sound.muted ? 0 : sound.volume}
          aria-valuetext={`${Math.round((sound.muted ? 0 : sound.volume) * 100)}%`}
          className="h-6 w-16 min-w-8 cursor-pointer rounded-sm accent-primary outline-none focus-visible:ring-2 focus-visible:ring-ring max-lg:@max-[440px]:hidden pointer-coarse:@max-[440px]:hidden"
          onChange={(e) => {
            const v = player.current;
            if (!v) return;
            v.volume = Number(e.target.value);
            v.muted = false;
            // At once: the video says so a moment later, and the slider would jump back till then.
            setSound({ volume: v.volume, muted: false });
          }}
        />
        {/* The system's own menu: one of the page's would be behind the picture in full screen. */}
        <select
          aria-label="Speed"
          title="Speed"
          value={speed}
          className="h-7 rounded-md bg-transparent px-1 text-xs text-muted-foreground outline-none hover:bg-foreground/8 focus-visible:ring-2 focus-visible:ring-ring max-lg:h-10 pointer-coarse:h-10"
          onChange={(e) => {
            const to = Number(e.target.value);
            setPref("player.speed", to);
            const v = player.current;
            if (v) v.defaultPlaybackRate = v.playbackRate = to;
          }}
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s} className="bg-popover text-popover-foreground">
              {s}×
            </option>
          ))}
        </select>
        {props.extra}
        {document.fullscreenEnabled && (
          <Button
            variant="ghost"
            size="icon-sm"
            className={BUTTON}
            aria-label={full ? "Leave full screen" : "Full screen"}
            title={full ? "Leave full screen" : "Full screen"}
            onClick={(e) => {
              if (full) return void document.exitFullscreen().catch(() => {});
              // After a click, Space should play there and not leave again.
              const clicked = e.detail > 0;
              frame.current
                ?.requestFullscreen()
                .then(() => clicked && player.current?.focus())
                .catch(() => {});
            }}
          >
            {full ? <Minimize /> : <Maximize />}
          </Button>
        )}
      </div>
    </fieldset>
  );
});
