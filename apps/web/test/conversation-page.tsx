import { apply, type Item, type Output, type Thread } from "@mockingbird/wire";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Conversation } from "../src/components/conversation";
import { type Workspace, WorkspaceContext } from "../src/lib/context";

/**
 * A conversation of 2,000 items by itself, which counts how often an item in it
 * is drawn again: the words of a message and what a tool was given are read
 * only by the row that shows them.
 */

const drawn = { count: 0 };
const counted = <T extends object>(item: T, key: string, value: unknown) =>
  Object.defineProperty(item, key, {
    enumerable: true,
    get: () => {
      drawn.count++;
      return value;
    },
  });

let items: Item[] = [];
for (let n = 0; n < 500; n++) {
  const at = 1_000_000 + n * 1000;
  items.push(
    counted({ id: `u${n}`, at, kind: "user" }, "text", `Cut pause ${n}`) as Item,
    counted({ id: `t${n}`, at, kind: "tool", name: "Read", state: "done" }, "input", {
      file: `clip-${n}.mov`,
    }) as Item,
    { id: `a${n}`, at, kind: "text", text: `Pause **${n}** is out.\n\n- 0.${n} s shorter` },
    { id: `e${n}`, at, kind: "end", reason: "finished" },
  );
}
items.push(
  { id: "ask", at: Date.now(), kind: "user", text: "Now add captions" },
  { id: "failed", at: Date.now(), kind: "tool", name: "Bash", state: "failed", output: "No file" },
  { id: "reply", at: Date.now(), kind: "text", text: "On it." },
);

const thread = { id: "t", running: true, waiting: false } as Thread;
const root = createRoot(document.body.appendChild(document.createElement("div")));
/** Draws it all at once, as a key typed in the message box does. */
const draw = (outputs: Output[] = []) =>
  flushSync(() =>
    root.render(
      <WorkspaceContext value={{} as Workspace}>
        <Conversation thread={thread} items={items} outputs={outputs} />
      </WorkspaceContext>,
    ),
  );

/** How many old items `times` calls of `act` draw again, and the milliseconds they take. */
const cost = (times: number, act: () => void) => {
  drawn.count = 0;
  const from = performance.now();
  for (let n = 0; n < times; n++) act();
  return { drawn: drawn.count, ms: performance.now() - from };
};

Object.assign(window, {
  piece: (times: number) =>
    cost(times, () => {
      items = apply(items, "t", { type: "delta", thread: "t", id: "reply", text: " word" });
      draw();
    }),
  key: (times: number) => cost(times, () => draw()),
  add: (item: Item) => {
    items = apply(items, "t", { type: "item", thread: "t", item });
    draw();
  },
});
draw();
document.documentElement.dataset.drawn = String(drawn.count);
