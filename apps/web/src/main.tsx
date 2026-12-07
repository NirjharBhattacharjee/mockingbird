import { createRoot } from "react-dom/client";
import { App } from "./app";
import { fake } from "./dev/fake";
import { http } from "./lib/transport";

const transport = new URLSearchParams(location.search).has("fake") ? fake() : http();
const root = document.getElementById("root");
if (root) createRoot(root).render(<App transport={transport} />);
