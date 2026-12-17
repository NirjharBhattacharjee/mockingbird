import { afterEach, expect, test } from "bun:test";
import { utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { edit } from "@mockingbird/timeline";
import { saveVersion } from "@mockingbird/versions";
import { CLIP, cleanup, setup, until } from "./workspace-setup.ts";

/** Whether the picture beside the conversation is the edit as it is now (#403, #425). */

afterEach(cleanup);

/** What render writes: enough of an MP4 for the list to take it as finished. */
export const MP4 = "\0\0\0\x0cftypdraf\0\0\0\x08moov";
/** Sets `path`'s time to `ms` ago. */
export const aged = (path: string, ms: number) => {
  const t = new Date(Date.now() - ms);
  utimesSync(path, t, t);
};

test("a render older than its video's project file says it's from before (#403)", async () => {
  const { file, video } = await setup();
  const at = dirname(file);
  for (const n of ["project-draft-1.mp4", "project-render-1.mp4"]) {
    writeFileSync(join(at, n), MP4);
  }
  aged(join(at, "project-render-1.mp4"), 60_000);
  aged(file, 30_000);
  const { outputs } = await video();
  expect(Object.fromEntries(outputs.map((o) => [o.name, o.stale ?? false]))).toEqual({
    "videos/Film/project-draft-1.mp4": false,
    "videos/Film/project-render-1.mp4": true,
  });
});

test("going back makes a preview of what it restored, and none of an empty video (#403)", async () => {
  const one = [{ op: "add", type: "clip", path: CLIP, from: 0, to: 4 }];
  const { call, thread, dir, file, video, engine, renders } = await setup({ first: one });
  edit(file, [{ op: "remove", id: "c1" }]);
  saveVersion(dir);
  const [emptied, first] = (await video()).versions;
  const back = (version?: string) => call(`/api/threads/${thread}/back`, { version });

  expect((await back(first?.id)).status).toBe(200);
  await until(() => engine.asked.length === 1, 2000);
  expect(engine.asked[0]?.file).toBe(file);
  expect((await video()).rendering).toEqual({ video: "Film" });
  engine.asked[0]?.finish();
  await until(() => renders().some((m) => m.done), 2000);

  // Nothing to preview: the page says so in place of the old picture.
  expect((await back(emptied?.id)).status).toBe(200);
  await Bun.sleep(50);
  expect(engine.asked.length).toBe(1);
  expect((await video()).rendering).toBeUndefined();
});

test("a change to something drawn over the footage has the video's frames, a trim the footage's (#425, #608)", async () => {
  const { dir, file, video } = await setup();
  edit(file, [{ op: "set", id: "t1", text: "Another title" }]);
  saveVersion(dir);
  edit(file, [{ op: "trim", id: "c1", to: 3 }]);
  saveVersion(dir);
  const [trimmed, titled] = (await video()).versions;
  const pictures = (c?: { before?: string; after?: string }) => [!!c?.before, !!c?.after];
  expect(titled?.changes.map(pictures)).toEqual([[true, true]]);
  expect(titled?.changes[0]?.after).toContain("/frame?v=");
  expect(trimmed?.changes.map(pictures)).toEqual([[true, true]]);
  expect(trimmed?.changes[0]?.before).not.toBe(trimmed?.changes[0]?.after);
});
