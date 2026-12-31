import type { HandOp, Timeline } from "@mockingbird/wire";
import type { RefObject } from "react";
import { useEffect, useRef } from "react";
import { clipAt } from "./clip-at";
import { split } from "./hand";

/** Whether the person is typing: a field, a menu's select or an editable element has the keyboard. */
export const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** Whether a dialog or a menu is open, which has the keyboard until it's closed. */
export const overlayOpen = () =>
  !!document.querySelector(
    '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
  );

/** What already answers Space or the arrows when it has focus, so the page's keys leave it alone. */
const OWN = 'button, a[href], summary, video, [role="slider"], [role="separator"], [role="tab"]';
/** The timeline's own bars and buttons, which a click leaves focused. */
const TIMELINE = "[data-bar], [data-rows], [data-tools] button";
/** Where S still splits: a click on the picture, to pause at the cut, leaves the keyboard there too. */
const SPLITS = `${TIMELINE}, [data-player] video`;

/**
 * Where one frame on from `time` is, `by` 1 or -1: the frame next to the
 * one at `time`, at the timeline's frame rate, or 30 a second when it
 * doesn't know its rate (#569).
 */
export function frameOn(time: number, fps: number | undefined, by: 1 | -1): number {
  const rate = fps && fps > 0 ? fps : 30;
  return (Math.round(time * rate) + by) / rate;
}

/** Why there's nothing to split where the player is. */
export const NO_SPLIT = "Move the player inside a clip, a little way from its ends, to split it.";
/** The clip playing at `time` cut in two there: nothing where it can't be. */
export function splitAt(tl: Timeline, time: number): HandOp[] {
  const clip = clipAt(tl.clips, time);
  return clip ? split(clip, time) : [];
}

export type TimelineKeys = {
  tl?: Timeline;
  /** Where the player is, in seconds. */
  time: number;
  player?: RefObject<HTMLVideoElement | null>;
  /** Plays, or pauses what's playing. */
  onPlay: () => void;
  onSeek: (seconds: number) => void;
  /** The agent is working, so nothing can be changed by hand. */
  working: boolean;
  /** A change by hand is being saved, and the timeline here is the one from before it. */
  saving: boolean;
  /** Makes a change; missing where S splits nothing, as on a grading page. */
  onOps?: (ops: HandOp[]) => void;
  /** A line to tell the person, or nothing to clear it. */
  say: (text?: string) => void;
  /** The timeline: its keys do nothing while it's out of sight, such as in a tab not picked. */
  root?: RefObject<HTMLElement | null>;
};

/**
 * Space plays and pauses, Left and Right step a frame, S splits the clip
 * under the player. S pressed while a change is saving does nothing, as the
 * inspector's buttons don't: its split would be of the timeline as it was
 * (#559). They stay off while the person is typing, while a
 * dialog or a menu is open, with a modifier held, and on a control (a
 * button, a slider, a link) that has focus. S still works on the player's
 * picture, and on the timeline's own bars and buttons, which a click
 * leaves focused. On those so do Space and the arrows,
 * until Tab is pressed (#559): the person clicked a clip, and isn't driving
 * that button from the keyboard. Once Tab has moved the
 * focus, Space presses the button it's on, until the pointer is used again.
 */
export function useTimelineKeys(keys: TimelineKeys, busy: string) {
  const now = useRef(keys);
  now.current = keys;
  // Whether Tab moved the focus last, and not a pointer. `:focus-visible` can't say: it turns
  // true on a clicked button at the first key pressed, which is the key being asked about.
  const tabbed = useRef(false);
  useEffect(() => {
    const pointer = () => {
      tabbed.current = false;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Tab") tabbed.current = true;
      const { tl, time, player, onPlay, onSeek, working, saving, onOps, say, root } = now.current;
      if (root?.current && root.current.checkVisibility?.() === false) return;
      if (!tl || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented) return;
      if (typing(e.target) || overlayOpen()) return;
      const own = e.target instanceof Element && e.target.closest(OWN);
      const mine = !own || (!!own.closest(TIMELINE) && !tabbed.current);
      if (e.key === " " && mine) {
        onPlay();
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && mine) {
        player?.current?.pause();
        const to = frameOn(time, tl.fps, e.key === "ArrowRight" ? 1 : -1);
        onSeek(Math.min(Math.max(to, 0), tl.length));
      } else if (onOps && e.key.toLowerCase() === "s" && (!own || own.closest(SPLITS))) {
        if (working) say(busy);
        else if (!saving) {
          const ops = splitAt(tl, time);
          if (ops.length) onOps(ops);
          else say(NO_SPLIT);
        }
      } else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", pointer, true);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", pointer, true);
    };
  }, [busy]);
}
