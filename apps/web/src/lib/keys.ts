import type { HandOp, Timeline } from "@mockingbird/wire";
import type { RefObject } from "react";
import { useEffect, useRef } from "react";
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
/** The timeline's own bars and rows button, which a click leaves focused. */
const TIMELINE = "[data-bar], [data-rows]";

/** A frame's length, in seconds. A timeline doesn't carry its frame rate. */
export const FRAME = 1 / 30; // ponytail: 30 fps assumed; read the rate once the timeline has one.

export type TimelineKeys = {
  tl?: Timeline;
  /** Where the player is, in seconds. */
  time: number;
  player?: RefObject<HTMLVideoElement | null>;
  onSeek: (seconds: number) => void;
  /** The agent is working, so nothing can be changed by hand. */
  working: boolean;
  /** A change by hand is being saved, and the timeline here is the one from before it. */
  saving: boolean;
  onOps: (ops: HandOp[]) => void;
  /** A line to tell the person, or nothing to clear it. */
  say: (text?: string) => void;
};

/**
 * Space plays and pauses, Left and Right step a frame, S splits the clip
 * under the player. S pressed while a change is saving does nothing, as the
 * inspector's buttons don't: its split would be of the timeline as it was
 * (#559). They stay off while the person is typing, while a
 * dialog or a menu is open, with a modifier held, and on a control (a
 * button, a slider, a link) that has focus. S still works on the timeline's
 * own bars and rows button, which a click leaves focused. So do Space and
 * the arrows there until Tab is pressed (#559): the person clicked a clip,
 * and isn't driving that button from the keyboard. Once Tab has moved the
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
      const { tl, time, player, onSeek, working, saving, onOps, say } = now.current;
      if (!tl || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented) return;
      if (typing(e.target) || overlayOpen()) return;
      const own = e.target instanceof Element && e.target.closest(OWN);
      const mine = !own || (!!own.closest(TIMELINE) && !tabbed.current);
      if (e.key === " " && mine) {
        const v = player?.current;
        if (v?.paused) v.play().catch(() => {});
        else v?.pause();
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && mine) {
        player?.current?.pause();
        const to = time + (e.key === "ArrowRight" ? FRAME : -FRAME);
        onSeek(Math.min(Math.max(to, 0), tl.length));
      } else if (e.key.toLowerCase() === "s" && (!own || own.closest(TIMELINE))) {
        if (working) say(busy);
        else if (!saving) {
          const clip = tl.clips.find((c) => time >= c.start && time < c.start + c.length);
          const ops = clip ? split(clip, time) : [];
          if (ops.length) onOps(ops);
          else say("Move the player inside a clip, a little way from its ends, to split it.");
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
