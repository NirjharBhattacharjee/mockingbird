import type { Changed, ThreadVideo } from "@mockingbird/wire";
import { createRoot } from "react-dom/client";
import { Strip } from "../src/components/video/strip";

/** The Review tab's strip by itself, so a newer version can arrive under it, as the agent's save does. */

const px = (c: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="${c}"/></svg>`)}`;
const pair = (text: string): Changed => ({ text, before: px("tomato"), after: px("teal") });
const video = (...versions: ThreadVideo["versions"]): ThreadVideo => ({
  outputs: [],
  versions,
  timelines: [],
  fonts: [],
  canKeep: false,
});
const four = {
  id: "v1",
  at: Date.now(),
  title: "Four trims",
  changes: [1, 2, 3, 4].map((n) => ({
    ...pair(`Clip ${n} trimmed`),
    // Its pictures drawn from footage changed since (#635).
    ...(n === 2 && { footageChanged: true }),
  })),
};
const one = {
  id: "v2",
  at: Date.now(),
  title: "One trim",
  changes: [pair("Clip 1 trimmed again")],
};

const root = createRoot(document.body.appendChild(document.createElement("div")));
const show = (v: ThreadVideo) => root.render(<Strip video={v} busy={false} onBack={() => {}} />);
Object.assign(window, {
  show,
  newest: (n: 1 | 2) => show(n === 1 ? video(four) : video(one, four)),
});
show(video(four));
