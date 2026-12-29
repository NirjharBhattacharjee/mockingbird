import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { findChrome } from "../src/install/chrome.ts";
import { sourceWords } from "../src/transcript/words.ts";
import { WAITING, withTurn } from "../src/turn.ts";
import { takePlaces } from "./turn-setup.ts";

/** Real engines on one home, with one place between them (#1360). */
const cli = join(import.meta.dir, "../src/cli.ts");
const models = join(process.env.MOCKINGBIRD_HOME ?? join(homedir(), ".mockingbird"), "models");
const hello = join(import.meta.dir, "../../../bench/fixtures/hello.wav");
const chrome = process.env.MOCKINGBIRD_CHROME || findChrome();
const heard = !!Bun.which("whisper-server") && existsSync(join(models, "ggml-base.en.bin"));

type Said = {
  id?: number | string;
  method?: string;
  params?: { progress: number; total?: number; message?: string };
  result?: { content: { text: string }[]; isError?: boolean };
};

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION || process.platform === "win32")(
  "heavy jobs of several engines (integration)",
  () => {
    let dir = "";
    let free = () => {};
    const file = (name: string) => join(dir, name);
    const engines: Bun.Subprocess[] = [];
    beforeAll(() => {
      dir = realpathSync(mkdtempSync(join(tmpdir(), "mb-turns-")));
      mkdirSync(file("tmp"));
      const make = (args: string[]) => {
        const made = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", ...args]);
        if (made.exitCode !== 0) throw new Error(made.stderr.toString());
      };
      const picture = ["-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=120"];
      const encode = ["-pix_fmt", "yuv420p", "-preset", "ultrafast"];
      make([...picture, ...encode, file("one.mp4")]);
      make(["-i", file("one.mp4"), "-c", "copy", file("two.mp4")]);
      make([
        "-stream_loop",
        "9",
        "-i",
        hello,
        ...picture,
        "-shortest",
        ...encode,
        file("talk.mp4"),
      ]);
      // The real models, but a home of its own, so the user's data.db is never opened.
      mkdirSync(file("home"));
      symlinkSync(models, join(file("home"), "models"));
      free = takePlaces(file("home"), 1);
    }, 60_000);
    afterEach(async () => {
      for (const engine of engines.splice(0)) {
        engine.kill("SIGTERM");
        await engine.exited;
      }
    });
    afterAll(() => {
      free();
      if (dir) rmSync(dir, { recursive: true, force: true });
    });

    /** An engine of its own. `ask` answers its questions; `call` gives the messages about the call as they come, and its reply. */
    const engine = (ask?: () => Promise<string>) => {
      const env = {
        ...process.env,
        MOCKINGBIRD_HOME: file("home"),
        MOCKINGBIRD_ASR_MODEL: "ggml-base.en.bin",
        TMPDIR: file("tmp"),
        ...(chrome && { MOCKINGBIRD_CHROME: chrome }),
      };
      const proc = Bun.spawn([process.execPath, cli, "mcp"], {
        env,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
      });
      engines.push(proc);
      const send = (m: object) => {
        proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
        proc.stdin.flush();
      };
      const said: Said[] = [];
      void (async () => {
        let pending = "";
        const decoder = new TextDecoder();
        for await (const chunk of proc.stdout) {
          const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
          pending = lines.pop() ?? "";
          for (const m of lines.map((l) => JSON.parse(l) as Said)) {
            said.push(m);
            if (m.method === "elicitation/create")
              void ask?.().then((action) => send({ id: m.id, result: { action } }));
          }
        }
      })();
      const capabilities = ask ? { elicitation: {} } : {};
      send({
        ...{ id: "start", method: "initialize" },
        params: { protocolVersion: "2025-06-18", capabilities },
      });
      let calls = 0;
      const call = (name: string, args: object) => {
        const id = ++calls;
        const params = { name, arguments: args, _meta: { progressToken: id } };
        send({ id, method: "tools/call", params });
        return id;
      };
      const answered = (id: number) => said.some((m) => m.id === id);
      const reply = async (id: number, ms = 100_000) => {
        await until(() => answered(id), ms);
        const result = said.find((m) => m.id === id)?.result;
        const text = result?.content[0]?.text ?? "";
        if (!result || result.isError) throw new Error(text || "no result");
        return text;
      };
      const progress = () =>
        said.flatMap((m) => (m.method === "notifications/progress" && m.params ? [m.params] : []));
      const waits = () => progress().some((p) => p.message === WAITING);
      const works = () => progress().some((p) => p.total && p.progress > 0);
      return { proc, send, call, answered, reply, progress, waits, works };
    };
    async function until(check: () => boolean, ms = 30_000) {
      const end = Date.now() + ms;
      while (!check()) {
        if (Date.now() > end) throw new Error("timed out");
        await Bun.sleep(10);
      }
    }
    /** Whether an ffmpeg has `name`, one of the files, open: `ps` has its whole command line. */
    const using = (name: string) =>
      Bun.spawnSync(["pgrep", "-f", `ffmpeg .*${file(name)}`])
        .stdout.toString()
        .trim() !== "";
    /** A draft, so it's encoded. */
    const cut = (name: string, to: number) => ({
      path: file(name),
      ...{ clips: [{ from: 0, to }], draft: true },
    });

    test("a second engine's render says it waits, starts once the first has ended, and then says how far it is", async () => {
      const [a, b] = [engine(), engine()];
      const first = a.call("render", cut("one.mp4", 60));
      await until(a.works);
      const second = b.call("render", cut("two.mp4", 5));
      await until(b.waits);
      expect(b.works()).toBe(false);
      // The first can still have its answer to give once its place is free, so what's looked at is
      // whether both are at work: when the second's is there, the first's has gone.
      await until(() => {
        if (using("two.mp4")) expect(using("one.mp4")).toBe(false);
        return b.answered(second);
      }, 100_000);
      expect(await a.reply(first)).toContain("one-");
      expect(await b.reply(second)).toContain("two-");
      const at = b.progress().map((p) => p.progress);
      expect(at).toEqual([...new Set(at)].sort((x, y) => x - y));
      expect(b.works()).toBe(true);
    }, 120_000);

    test("a cancelled render's programs are gone before the next one's start", async () => {
      const [a, b] = [engine(), engine()];
      const id = a.call("render", cut("one.mp4", 120));
      await until(a.works);
      const second = b.call("render", cut("two.mp4", 5));
      await until(b.waits);
      a.send({ method: "notifications/cancelled", params: { requestId: id } });
      const asked = performance.now();
      let [gone, began] = [0, 0];
      while (!gone || !began) {
        if (performance.now() - asked > 20_000) throw new Error("timed out");
        if (!gone && !using("one.mp4")) gone = performance.now() - asked;
        if (!began && using("two.mp4")) began = performance.now() - asked;
        await Bun.sleep(10);
      }
      console.log(
        `cancelled: gone ${gone.toFixed(0)} ms after, the next began ${began.toFixed(0)}`,
      );
      expect(gone - began).toBeLessThan(1000);
      await b.reply(second);
    }, 60_000);

    test("a render that waits ends with the engine's client, or with SIGTERM, and takes no place", async () => {
      const [a, b] = [engine(), engine()];
      a.call("render", cut("one.mp4", 120));
      await until(a.works);
      b.call("render", cut("two.mp4", 5));
      await until(b.waits);
      const asked = performance.now();
      b.proc.kill("SIGTERM");
      await b.proc.exited;
      expect(performance.now() - asked).toBeLessThan(1000);
      // The test's own program is every engine's starter here, so this one gets another between.
      const params = { name: "render", arguments: cut("two.mp4", 5) };
      const call = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params });
      writeFileSync(
        file("client.ts"),
        `const engine = Bun.spawn(${JSON.stringify([process.execPath, cli, "mcp"])}, { stdin: "pipe", stdout: "ignore", stderr: "pipe" });
        engine.stdin.write(${JSON.stringify(`${call}\n`)});
        engine.stdin.flush();
        console.log(engine.pid);
        for await (const said of engine.stderr) process.stdout.write(said);`,
      );
      const client = Bun.spawn([process.execPath, file("client.ts")], {
        env: { ...process.env, MOCKINGBIRD_HOME: file("home"), TMPDIR: file("tmp") },
        stdout: "pipe",
      });
      let said = "";
      const reader = client.stdout.getReader();
      while (!said.includes(WAITING)) said += new TextDecoder().decode((await reader.read()).value);
      const pid = Number.parseInt(said, 10);
      expect(pid).toBeGreaterThan(1);
      client.kill("SIGKILL");
      const alive = () => {
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      };
      await until(() => !alive(), 5000);
      expect(using("two.mp4")).toBe(false);
    }, 60_000);

    test("a final render waiting for the user's yes holds up nobody", async () => {
      const project = file("titled.json");
      edit(project, [
        { op: "add", type: "clip", path: file("one.mp4"), from: 0, to: 2 },
        { op: "add", type: "text", text: "Hello", from: 0, to: 1 },
      ]);
      let answer = (_: string) => {};
      let asked = false;
      const a = engine(() => {
        asked = true;
        return new Promise((r) => {
          answer = r;
        });
      });
      const final = a.call("render", { project });
      await until(() => asked);
      const b = engine();
      await b.reply(b.call("render", cut("two.mp4", 5)));
      expect(b.waits()).toBe(false);
      answer("accept");
      expect(await a.reply(final)).toContain("titled-render-1.mp4");
    }, 60_000);

    test.skipIf(!heard)(
      "hearing a source never waits for a turn while a job with one waits for the source",
      async () => {
        // In this process, as an `edit` and a `render` in one engine are. No sound, so no model is started.
        const { MOCKINGBIRD_HOME: saved, MOCKINGBIRD_ASR_MODEL: model } = process.env;
        process.env.MOCKINGBIRD_HOME = file("home");
        process.env.MOCKINGBIRD_ASR_MODEL = "ggml-base.en.bin";
        try {
          let open = () => {};
          const gate = new Promise<void>((r) => {
            open = r;
          });
          const sources = new Map([[file("one.mp4"), [{ from: 0, to: 5 }]]]);
          const hear = () => sourceWords(sources, () => {});
          const render = withTurn(() => gate.then(hear));
          const edited = hear();
          await Bun.sleep(500);
          open();
          const both = Promise.all([render, edited]).then(() => "both");
          expect(await Promise.race([both, Bun.sleep(10_000)])).toBe("both");
        } finally {
          if (saved === undefined) delete process.env.MOCKINGBIRD_HOME;
          else process.env.MOCKINGBIRD_HOME = saved;
          if (model === undefined) delete process.env.MOCKINGBIRD_ASR_MODEL;
          else process.env.MOCKINGBIRD_ASR_MODEL = model;
        }
      },
      30_000,
    );

    test.skipIf(!heard)(
      "an edit and a render that hear the same words both finish",
      async () => {
        const project = file("words.json");
        const clip = { op: "add", type: "clip", path: file("talk.mp4") };
        edit(project, [
          { ...clip, from: 0, to: 20 },
          { op: "set", captions: {} },
        ]);
        const a = engine();
        const ops = [{ op: "cut_words", text: "hello", all: true }];
        const edited = a.call("edit", { project, ops });
        const drawn = a.call("render", { project, draft: true });
        const ends = [edited, drawn].map((id) => a.reply(id).catch((e: Error) => e.message));
        const [said, made] = await Promise.all(ends);
        console.log(`edit: ${said?.slice(0, 80)}`);
        expect(made).toContain("words-draft-1.mp4");
      },
      120_000,
    );

    test.skipIf(!heard || !chrome)(
      "a project with captions, a page and a bed waits for nobody, itself least",
      async () => {
        const project = file("whole.json");
        const page = file("page.html");
        writeFileSync(page, "<!doctype html><body>moving</body>");
        const bed = join(import.meta.dir, "../../../plugin/skills/music/generators/lofi.js");
        edit(project, [
          { op: "add", type: "clip", path: file("talk.mp4"), from: 20, to: 24 },
          { op: "set", captions: {} },
          { op: "add", type: "insert", path: page, from: 0, to: 1 },
          { op: "add", type: "audio", generator: { generator: bed }, at: 0 },
        ]);
        const a = engine();
        expect(await a.reply(a.call("render", { project, draft: true }))).toContain(
          "whole-draft-1.mp4",
        );
        expect(a.waits()).toBe(false);
      },
      120_000,
    );
  },
);
