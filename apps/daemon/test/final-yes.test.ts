import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load, type ProjectLook, save } from "@mockingbird/timeline";
import { mcpTools } from "../src/mcp/tools.ts";
import type { Call } from "../src/mcp/types.ts";

/** A final render with graphics needs the user's yes once a project, and a draft never does (#964). */
let dir = "";
let project = "";
let asked: string[] = [];
/** What happens while the question is open. */
let whileAsked = () => {};
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mb-final-yes-"));
  mkdirSync(join(dir, "Talk"));
  project = join(dir, "Talk", "project.json");
  asked = [];
  whileAsked = () => {};
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.MOCKINGBIRD_LOOK_CONFIRM;
});

const tools = mcpTools(
  async () => ({}),
  () => {},
);
type Answer = "accept" | "decline" | "cancel";
/** Calls a tool as a client whose user gives `answer`, or that can't show a question. */
const run = async (name: string, args: Record<string, unknown>, answer?: Answer) => {
  const ask = async (question: string) => {
    asked.push(question);
    whileAsked();
    return answer as Answer;
  };
  const call = { progress: () => {}, ...(answer && { ask }) } as unknown as Call;
  return await tools.find((t) => t.name === name)?.run({ project, ...args }, call);
};
const edit = (ops: object[], answer?: Answer) => run("edit", { ops }, answer);
const text = { op: "add", type: "text", text: "Hi", from: 0, to: 1 };
const make = () => edit([{ op: "add", type: "clip", path: "talk.mp4", from: 0, to: 3 }, text]);
/** Why the render stopped. The footage isn't there, so one that gets past the yes says so. */
const why = async (args: object, answer?: Answer): Promise<string> =>
  run("render", { ...args }, answer).then(
    () => "",
    (e: Error) => e.message,
  );
const REFUSED = "its final render needs the user's own yes";
// A computer with no ffmpeg stops at the same place, for want of ffprobe.
const past = (message: string) =>
  expect(message).toMatch(/couldn't read|not found in \$PATH: "ffprobe"/);
const look = () => load(project).project.look;
/** The project file written by hand, as an agent with a shell could. */
const byHand = (l: ProjectLook) => save(project, { ...load(project).project, look: l });

test("a draft and the sound alone never ask", async () => {
  await make();
  past(await why({ draft: true }, "decline"));
  past(await why({ soundOnly: true }, "decline"));
  byHand({ file: "gone.ts", approved: true, by: "user" });
  past(await why({ draft: true }));
  expect(asked).toEqual([]);
});

test("a final asks once, with no look file, and graphics added later are covered", async () => {
  await make();
  past(await why({}, "accept"));
  expect(asked).toEqual(['Use the titles and graphics you\'ve seen in "Talk"?']);
  expect(look()).toEqual({ approved: true, by: "user" });
  await edit([{ ...text, text: "More" }]);
  past(await why({}, "decline"));
  // A new look after it doesn't take the yes away, and its own approval is still asked for.
  await edit([{ op: "set", look: { file: "b.ts", mood: "loud" } }], "decline");
  expect(look()).toEqual({ file: "b.ts", mood: "loud", by: "user" });
  past(await why({}, "decline"));
  expect(asked).toHaveLength(1);
  await expect(
    edit([{ op: "set", look: { file: "b.ts", mood: "loud", approved: true } }], "decline"),
  ).rejects.toThrow("said no to the look");
  expect(asked).toHaveLength(2);
  // Taken back, it's asked for again.
  await edit([{ op: "set", look: { file: "b.ts", approved: false } }]);
  expect(await why({}, "decline")).toContain("said no to the titles and graphics");
});

test("a no or a cancel renders nothing, and saves no yes", async () => {
  await make();
  expect(await why({}, "decline")).toContain("nothing was rendered");
  expect(await why({}, "cancel")).toContain("render again once they say yes");
  expect(look()).toBeUndefined();
});

test("a client that can't ask is told it needs the user's own yes, and no more", async () => {
  await make();
  expect(await why({})).toBe(`This project has titles or graphics: ${REFUSED}.`);
  process.env.MOCKINGBIRD_LOOK_CONFIRM = "off";
  expect(await why({}, "accept")).toContain(REFUSED);
  expect(asked).toEqual([]);
});

test('"don\'t ask" is confirmed once, then no final asks', async () => {
  await make();
  await edit([{ op: "set", look: { skipped: true } }], "accept");
  expect(asked).toHaveLength(1);
  past(await why({}, "decline"));
  expect(asked).toHaveLength(1);
});

test("the agent can't say yes for the user where their app can ask", async () => {
  await make();
  // `by` in an edit is the engine's to write, alone or with an approval.
  await edit([{ op: "set", look: { by: "user" } }]);
  expect(await why({}, "decline")).toContain("said no");
  await edit([{ op: "set", look: { approved: true, by: "user" } }]);
  expect(look()?.by).toBe("agent");
  expect(await why({}, "decline")).toContain("said no");
  // A look settled in the file by hand, or by an agent in another app, is asked about.
  for (const l of [
    { approved: true },
    { skipped: true },
    { skipped: true, by: "agent" },
  ] as const) {
    byHand(l);
    expect(await why({}, "decline")).toContain("said no");
    past(await why({}, "accept"));
    expect(look()).toEqual({ ...l, by: "user" });
  }
  // A copy of a project nobody said yes to has none either.
  byHand({ approved: true });
  cpSync(join(dir, "Talk"), join(dir, "Copy"), { recursive: true });
  project = join(dir, "Copy", "project.json");
  expect(await why({}, "decline")).toContain("said no");
  expect(asked.at(-1)).toContain('"Copy"');
});

test("an older project with its look settled renders, with and without the look's file", async () => {
  await make();
  for (const l of [
    { file: "gone.ts", mood: "calm", approved: true, by: "user" },
    { file: "gone.ts", approved: true },
    { skipped: true, by: "agent" },
    { skipped: true },
  ] as const) {
    byHand(l);
    past(await why({}));
    expect(look()).toEqual(l);
  }
  expect(asked).toEqual([]);
  expect(existsSync(project)).toBe(true);
  expect(readdirSync(join(dir, "Talk"))).toEqual(["project.json"]);
});

test("a project gone while the question is open is said to be, and isn't made again", async () => {
  for (const gone of [() => project, () => join(dir, "Talk")]) {
    mkdirSync(join(dir, "Talk"), { recursive: true });
    await make();
    whileAsked = () => rmSync(gone(), { recursive: true });
    expect(await why({}, "accept")).toContain("is gone, so nothing was saved or rendered");
    whileAsked = () => {};
    expect(existsSync(project)).toBe(false);
  }
});

test("a yes leaves the project file's time, so the draft they said yes to isn't out of date", async () => {
  await make();
  utimesSync(project, 1_700_000_000, 1_700_000_000);
  past(await why({}, "accept"));
  expect(look()?.by).toBe("user");
  expect(statSync(project).mtimeMs).toBe(1_700_000_000_000);
});

test('taking back a confirmed "don\'t ask" takes the yes with it', async () => {
  await make();
  await edit([{ op: "set", look: { skipped: true } }], "accept");
  expect(look()?.by).toBe("user");
  await edit([{ op: "set", look: { skipped: false } }], "decline");
  expect(look()?.by).toBeUndefined();
  expect(await why({}, "decline")).toContain("said no");
});
