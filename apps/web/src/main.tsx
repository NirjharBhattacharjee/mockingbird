import { createRoot } from "react-dom/client";
import { App } from "./app";
import { fake } from "./dev/fake";
import { loadPrefs } from "./lib/prefs";
import { applyLook, lookOf, watchSystem } from "./lib/theme";
import { http } from "./lib/transport";

// This browser's copy of the look first, before anything is drawn, so the page never flashes another.
applyLook(lookOf());
watchSystem();

// A browser test sets window.holdFake to look at a reply before it has all arrived.
const hold = () => "holdFake" in window;
// And window.slowFake to a number of ms, for a change by hand that takes that long to save.
const save = () => Number((window as { slowFake?: number }).slowFake ?? 0);
// A file dropped where nothing takes it would be opened by the browser in place of the
// workspace, so it's refused. The page's own drop targets run first and claim theirs.
window.addEventListener("dragover", (e) => {
  if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "none";
});

const transport = new URLSearchParams(location.search).has("fake") ? fake({ hold, save }) : http();
const root = document.getElementById("root");
// Then the engine's settings, which win: the layout is read once, as the page is first drawn.
loadPrefs(transport).then(() => {
  applyLook(lookOf());
  if (root) createRoot(root).render(<App transport={transport} />);
});
