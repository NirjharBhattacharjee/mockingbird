import type { CaptionWord } from "@mockingbird/wire";
import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { CaptionWords } from "../src/components/video/caption-words";
import { type Workspace, WorkspaceContext } from "../src/lib/context";
import type { Transport } from "../src/lib/transport";

/**
 * The captions of an hour of speech by themselves, drawn again as the timeline around them is on
 * each frame the video plays. Each word counts how often it's read, which only drawing it does.
 */

const COUNT = Number(new URLSearchParams(location.search).get("words") ?? 9000);
let reads = 0;
const words = Array.from({ length: COUNT }, (_, i): CaptionWord => {
  const said = `word${i}${i % 12 === 11 ? "." : ""}`;
  const word = { clip: `c${Math.floor(i / 60)}`, at: (i % 60) * 0.4, t: i * 0.4, word: said };
  Object.defineProperty(word, "word", {
    get() {
      reads++;
      return said;
    },
  });
  return word;
});
const t = { captions: async () => ({ words }) } as unknown as Transport;
const w = { t } as Workspace;
const sought: [frame: number, at: number][] = [];

let move: (time: number) => void;
let lock: (locked: boolean) => void;
function Page() {
  const [time, setTime] = useState(0);
  const [locked, setLocked] = useState(false);
  move = setTime;
  lock = setLocked;
  return (
    <CaptionWords
      thread={{ id: "t1" } as never}
      video="v"
      clips={[]}
      movable
      disabled={false}
      locked={locked}
      // New each time, as the timeline's are.
      onSeek={(at) => sought.push([time, at])}
      onOps={() => {}}
    />
  );
}

Object.assign(window, {
  sought,
  lock: (on: boolean) => lock(on),
  /** Draws `frames` frames of playing, and says how many words were read and the milliseconds a frame took. */
  play: (frames: number) => {
    reads = 0;
    const from = performance.now();
    for (let f = 1; f <= frames; f++) flushSync(() => move(f));
    return { reads, ms: (performance.now() - from) / frames };
  },
});
createRoot(document.body.appendChild(document.createElement("div"))).render(
  <WorkspaceContext value={w}>
    <Page />
  </WorkspaceContext>,
);
