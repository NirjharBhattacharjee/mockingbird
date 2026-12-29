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
// workspace, so it's refused, and so is a link anywhere but on a text field. The page's own
// drop targets run first and claim theirs.
window.addEventListener("dragover", (e) => {
  const types = e.dataTransfer?.types;
  if (e.defaultPrevented || !e.dataTransfer || !types) return;
  const field = (e.target as Element).closest?.("textarea, input, [contenteditable]");
  if (!types.includes("Files") && (field || !types.includes("text/uri-list"))) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "none";
});

const asked = new URLSearchParams(location.search);
const needs = asked.get("needs") ?? undefined;
const transport = asked.has("fake") ? fake({ hold, save, needs }) : http();
const root = document.getElementById("root");
// Then the engine's settings, which win: the layout is read once, as the page is first drawn.
loadPrefs(transport).then(() => {
  applyLook(lookOf());
  if (root) createRoot(root).render(<App transport={transport} />);
});
