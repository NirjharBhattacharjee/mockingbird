import type { Bar, Timeline } from "@mockingbird/wire";
import { createRoot } from "react-dom/client";
import { Wave } from "../src/components/video/wave";
import { type Workspace, WorkspaceContext } from "../src/lib/context";
import type { Transport } from "../src/lib/transport";
import { blocks } from "../src/lib/video";

/** Waves by themselves, in a box that scrolls: an hour's clips over an hour of music that starts over. */

const HOUR = 3600;
const t = {
  wave: async (address: string) => {
    if (address === "gone") throw new Error("gone");
    // Twenty minutes, loud for ten seconds from its fifteenth.
    if (address === "tune") return new Uint8Array(1200 * 100).fill(200, 90_000, 91_000);
    // Silent but for ten seconds from its fifteenth minute.
    return new Uint8Array(HOUR * 100).fill(200, 90_000, 91_000);
  },
} as Transport;

const Page = ({ zoom, clips }: { zoom: number; clips: number }) => {
  const each = HOUR / clips;
  const voices: Bar[] = Array.from({ length: clips }, (_, i) => {
    const bar = { id: `c${i}`, start: i * each, length: each, label: "", from: i * each };
    return { ...bar, wave: "talk" };
  });
  const sound: Bar[] = [
    { id: "s", start: 0, length: HOUR, label: "", wave: "tune", loop: true, skip: 600 },
    { id: "gone", start: 0, length: HOUR, label: "", wave: "gone" },
  ];
  const tl: Timeline = {
    ...{ name: "v", length: HOUR, clips: voices, sound },
    ...{ texts: [], inserts: [], captions: false },
  };
  const row = (kind: "voice" | "sound", bars: Bar[]) =>
    blocks(bars, HOUR).map(({ bar, left, width }) => (
      <div key={bar.id} className="bar" style={{ left: `${left}%`, width: `${width}%` }}>
        <Wave bar={bar} tl={tl} kind={kind} />
      </div>
    ));
  return (
    <div id="scroller">
      <div style={{ width: `${zoom * 100}%` }}>
        <div className="row">{row("voice", voices)}</div>
        {sound.map((s) => (
          <div key={s.id} className="row">
            {row("sound", [s])}
          </div>
        ))}
      </div>
    </div>
  );
};

document.head.append(
  Object.assign(document.createElement("style"), {
    textContent: `#scroller { width: 1000px; overflow-x: auto }
      .row { position: relative; height: 40px }
      .bar { position: absolute; top: 0; bottom: 0 }
      svg { position: absolute; inset: 0; width: 100%; height: 100% }`,
  }),
);
const root = createRoot(document.body.appendChild(document.createElement("div")));
Object.assign(window, {
  show: (zoom: number, clips = 1) =>
    root.render(
      <WorkspaceContext value={{ t } as Workspace}>
        <Page zoom={zoom} clips={clips} />
      </WorkspaceContext>,
    ),
});
