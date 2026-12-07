import type { Bar, Item } from "@mockingbird/wire";

/** The pure parts of the video panel, kept apart so they're tested without a browser. */

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["minute", 60_000],
  ["hour", 3_600_000],
  ["day", 86_400_000],
];

/** When something happened, in plain words: "just now", "2 minutes ago", "yesterday", "3 Dec". */
export function ago(at: number, now = Date.now()): string {
  const ms = Math.max(0, now - at);
  if (ms < 45_000) return "just now";
  if (ms >= 7 * 86_400_000) {
    return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  }
  // The largest unit that fits once, so 90 minutes reads "2 hours ago", not "90 minutes ago".
  const [unit, size] = STEPS.findLast(([, s]) => ms >= s) ?? ["minute", 60_000];
  return rtf.format(-Math.max(1, Math.round(ms / size)), unit);
}

/** Seconds as a clock: 7 → "0:07", 3725 → "1:02:05". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mm = String(Math.floor(s / 60) % 60);
  const ss = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}

export type Block = { bar: Bar; left: number; width: number };

/** Where each bar sits on a strip `length` seconds long, as percentages, cut to fit inside it. */
export function blocks(bars: Bar[], length: number): Block[] {
  if (!(length > 0)) return [];
  const pct = (s: number) => Math.min(100, Math.max(0, (s / length) * 100));
  return bars.flatMap((bar) => {
    const left = pct(bar.start);
    const width = pct(bar.start + bar.length) - left;
    return width > 0 ? [{ bar, left, width }] : [];
  });
}

/** Whether an item means the video may have changed: a turn ended, or a tool finished. */
export const refreshes = (item: Item) =>
  item.kind === "end" || (item.kind === "tool" && item.state !== "running");

/** How long to wait before the next fetch so there's at most one every `gap` ms. */
export const wait = (last: number, now: number, gap = 1000) => Math.max(0, last + gap - now);
