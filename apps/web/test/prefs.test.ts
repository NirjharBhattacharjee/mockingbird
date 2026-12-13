import { beforeEach, expect, test } from "bun:test";
import { getPref, loadPrefs, resetPrefs, SAVE_AFTER, setPref } from "../src/lib/prefs.ts";

/** Settings saved through the engine (#537), whole, once a burst of changes is over. */

beforeEach(resetPrefs);
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

function engine(saved: Record<string, unknown>) {
  const puts: Record<string, unknown>[] = [];
  return {
    puts,
    prefs: async () => saved,
    savePrefs: async (p: Record<string, unknown>) => void puts.push(p),
  };
}

test("the engine's settings win, and a burst of changes is one save of the whole object", async () => {
  setPref("theme", "latte");
  const e = engine({ theme: "mocha", layout: { side: 300 } });
  await loadPrefs(e);
  expect(getPref("theme")).toBe("mocha");
  setPref("font", "serif");
  setPref("font", "mono");
  expect(e.puts).toHaveLength(0);
  await later(SAVE_AFTER + 50);
  expect(e.puts).toEqual([{ theme: "mocha", layout: { side: 300 }, font: "mono" }]);
});

test("with nothing saved in the engine, this browser's settings go up", async () => {
  setPref("theme", "frappe");
  const e = engine({});
  await loadPrefs(e);
  expect(e.puts).toEqual([{ theme: "frappe" }]);
});

test("an engine that's away or slow leaves the page on its own copy", async () => {
  setPref("theme", "macchiato");
  await loadPrefs({ prefs: () => Promise.reject(new Error("down")), savePrefs: async () => {} });
  expect(getPref("theme")).toBe("macchiato");
  await loadPrefs(
    { prefs: () => later(500).then(() => ({ theme: "latte" })), savePrefs: async () => {} },
    20,
  );
  expect(getPref("theme")).toBe("macchiato");
});
