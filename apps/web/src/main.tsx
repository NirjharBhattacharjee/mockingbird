import { createRoot } from "react-dom/client";
import { App } from "./app";
import { fake } from "./dev/fake";
import { http } from "./lib/transport";

// A browser test sets window.holdFake to look at a reply before it has all arrived.
const hold = () => "holdFake" in window;
const transport = new URLSearchParams(location.search).has("fake") ? fake({ hold }) : http();
const root = document.getElementById("root");
if (root) createRoot(root).render(<App transport={transport} />);
