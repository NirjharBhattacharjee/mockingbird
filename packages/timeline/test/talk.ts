import { check, type Project, type Word } from "../src/index.ts";

// "So today I want to um show you this. Then you go on." in a.mp4, with a pause after "um".
const said: Word[] = (
  [
    ["So", 0.5, 0.7],
    [" today", 0.8, 1.1],
    [" I", 1.2, 1.3],
    [" want", 1.35, 1.5],
    [" to", 1.5, 1.6],
    [" um", 2.0, 2.3],
    [" show", 2.9, 3.1],
    [" you", 3.15, 3.3],
    [" this.", 3.35, 3.7],
    [" Then", 5.0, 5.2],
    [" you", 5.3, 5.4],
    [" go", 5.45, 5.6],
    [" on.", 5.65, 5.9],
  ] as const
).map(([word, start, end]) => ({ word, start, end }));
export const words = (path: string) => (path === "a.mp4" ? said : []);
export const talk = (): Project =>
  check({
    version: 1,
    clips: [{ id: "c1", path: "a.mp4", from: 0, to: 10 }],
    texts: [{ id: "t1", text: "show!", clip: "c1", from: 3, to: 3.5 }],
  });
