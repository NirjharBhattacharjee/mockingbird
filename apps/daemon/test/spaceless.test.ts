import { describe, expect, test } from "bun:test";
import { apply, type Project, type Word } from "@mockingbird/timeline";
import { wordCaptions } from "../src/captions/cues.ts";
import { timedWords } from "../src/transcript/transcribe.ts";

/**
 * Scripts written without spaces (#868), from the raw tokens large-v3-turbo
 * gave for speech made with macOS `say`, 200 ms a token.
 */
const heard = (tokens: string[]) =>
  timedWords(
    tokens.map((word, i) => ({ word, startMs: i * 200, endMs: i * 200 + 200, probability: 1 })),
    0,
  );
const texts = (tokens: string[]) => heard(tokens).map((w) => w.word);

const ZH = [
  ...["大家好", ",", "欢", "迎", "来", "到", "我的", "频", "道", "今天", "我们", "要", "介"],
  ...["绍", "一", "款", "新", "的", "相", "机"],
];
const JA = ["今日は", "、", "新", "しい", "カ", "メ", "ラ", "の", "デ", "ー", "タ", "を", "試"];
const TH = [
  ...["ส", "ว", "ั", "ส", "ด", "ี", "ท", "ุ", "ก", "คน", " ", "เรา", "จะ", "มา", "แ", "นะ", "น", "ำ"],
  ...["ก", "ล", "้", "อง"],
];

describe("words in scripts without spaces, from raw tokens (#868)", () => {
  test("tokens become words, each with its own times", () => {
    expect(texts(ZH)).toEqual([
      ...["大家好,", "欢迎", "来到", "我的", "频道", "今天", "我们", "要"],
      ...["介绍", "一", "款", "新的", "相机"],
    ]);
    expect(heard(ZH)[1]).toMatchObject({ word: "欢迎", startMs: 400, endMs: 800 });
    expect(texts(JA)).toEqual(["今日は、", "新しい", "カメラ", "の", "データ", "を", "試"]);
    // A vowel or tone mark is never parted from its consonant.
    const thai = texts(TH);
    expect(thai).toContain("สวัสดี");
    expect(thai).toContain("กล้อง");
    for (const w of thai) expect(w).not.toMatch(/^\p{M}|^[ะาำ]|[เแโใไ]$/u);
  });

  test("a bracket goes with the word it opens; other letters and digits stay as written", () => {
    expect(texts(["他说", "「", "你好", "」", "。", "再见"])).toEqual([
      "他说",
      "「你好」。",
      "再见",
    ]);
    expect(texts(["是", "20", "24", "年", "用", "i", "Phone", "拍", "视频"])).toEqual([
      "是2024年",
      "用iPhone拍",
      "视频",
    ]);
  });

  test("a number or Latin word after a sentence's end starts the next one", () => {
    expect(texts(["します", "。", "20", "24", "年"])).toEqual(["します。", "2024年"]);
    expect(texts(["です", "。", "S", "ony", "の"])).toEqual(["です。", "Sonyの"]);
    expect(texts(["吗", "？", "100", "%"])).toEqual(["吗？", "100%"]);
    expect(texts(["好", "。", "」", "¥", "100"])).toEqual(["好。」", "¥100"]);
    // A point inside a number or a name ends nothing.
    expect(texts(["是", "3", ".", "14", "用", "node", ".", "js"])).toEqual(["是3.14用node.js"]);
  });

  test("captions come as several short cues without spaces", () => {
    const lines = (tokens: string[]) =>
      wordCaptions([{ from: 0, to: 60 }], [heard(tokens)], { lit: false })
        .split("\n\n")
        .map((b) => b.split("\n")[2] ?? "");
    for (const tokens of [ZH, JA, TH]) {
      const cues = lines(tokens);
      expect(cues.length).toBeGreaterThan(1);
      for (const c of cues) {
        expect(c.length).toBeLessThanOrEqual(12);
        expect(c).not.toContain(" ");
      }
    }
  });

  const project = (): Project => ({
    version: 1,
    clips: [{ id: "c1", path: "a.mp4", from: 0, to: 5 }],
    texts: [],
    inserts: [],
    audio: [],
  });
  const words = (tokens: string[]) => {
    const said: Word[] = heard(tokens).map((w) => ({
      word: w.word,
      start: w.startMs / 1000,
      end: w.endMs / 1000,
    }));
    return () => said;
  };

  test("cut_words finds a phrase however the words were split", () => {
    const zh = apply(project(), [{ op: "cut_words", text: "我的频道" }], words(ZH));
    expect(zh.project.clips.map((c) => [c.from, c.to])).toEqual([
      [0, 1.2],
      [1.8, 5],
    ]);
    const th = apply(project(), [{ op: "cut_words", text: "เราจะมาแนะนำ" }], words(TH));
    expect(th.project.clips).toHaveLength(2);
    // Part of a word isn't one, as in English.
    expect(() => apply(project(), [{ op: "cut_words", text: "迎" }], words(ZH))).toThrow(
      '"迎" is part of "欢迎" in c1',
    );
  });

  test("fix_word fixes one word, not the passage", () => {
    const { project: p } = apply(
      project(),
      [{ op: "fix_word", text: "频道", word: "频到" }],
      words(ZH),
    );
    expect(p.words).toEqual([{ path: "a.mp4", at: 1.4, word: "频到" }]);
  });
});
