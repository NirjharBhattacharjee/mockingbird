import { basename } from "node:path";
import { encodeWav, type PcmAudio } from "@mockingbird/audio";
import { endTree, killOnAbort, ownGroup } from "@mockingbird/audio/children";
import type { AsrEngine, AsrResult, AsrWord, TranscribeOptions } from "./engine.ts";

type VerboseJson = {
  language?: string;
  segments?: {
    text: string;
    /** t_dtw: centiseconds into the audio, or -1 without DTW. */
    words?: { word: string; start: number; end: number; probability: number; t_dtw?: number }[];
  }[];
};

export class AsrRequestError extends Error {
  override name = "AsrRequestError";
}

/** What a speech engine the computer killed is told as: it couldn't say, and memory is nearly always why (#1357). */
const KILLED =
  "the speech engine stopped, most likely because the computer ran short of memory. Close other apps and try again, or use a smaller speech model (`mockingbird models` lists them)";

/**
 * Sounds rather than words: Whisper writes "..." for a pause it still heard
 * something in, and bracketed tags like [BLANK_AUDIO] or [MUSIC] for the
 * rest. Only square-bracket tags are dropped — a dictated "(page 3)" is real
 * text, and round brackets are left alone.
 */
export function stripNonSpeech(text: string): string {
  return text
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/(?:\.\s*){3,}|…/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseVerboseJson(body: VerboseJson, strip = true): AsrResult {
  const segments = body.segments ?? [];
  // Segments can split a word mid-token ("dict" / "ation"); each segment carries
  // its own leading space when it starts a new word, so join without a separator.
  const joined = segments.map((s) => s.text).join("");
  const text = strip ? stripNonSpeech(joined) : joined;

  const words: AsrWord[] = segments.flatMap((s) =>
    (s.words ?? []).map((w) => ({
      word: w.word,
      startMs: Math.round(w.start * 1000),
      endMs: Math.round(w.end * 1000),
      probability: w.probability,
      ...(w.t_dtw !== undefined && w.t_dtw >= 0 && { atMs: w.t_dtw * 10 }),
    })),
  );
  // After a long pause whisper-server can give a run of tokens the start of
  // the segment's end while their ends are right (#253). Such a token starts
  // at its DTW point, or where the token before it ended.
  let prevEnd = 0;
  for (const w of words) {
    if (w.startMs > w.endMs) {
      const at = w.atMs !== undefined && w.atMs <= w.endMs ? w.atMs : prevEnd;
      w.startMs = Math.min(at, w.endMs);
    }
    prevEnd = Math.max(prevEnd, w.endMs);
  }
  // Punctuation tokens score low even when the speech was heard clearly.
  const spoken = words.filter((w) => /[\p{L}\p{N}]/u.test(w.word));
  const confidence = spoken.length
    ? spoken.reduce((sum, w) => sum + w.probability, 0) / spoken.length
    : 0;

  return { text, confidence, words, ...(body.language ? { language: body.language } : {}) };
}

/**
 * How long to wait for whisper-server to hear `seconds` of audio, in ms: a
 * minute, plus five times the audio (#320). large-v3 on an M-series Mac hears
 * English at about a quarter of real time and synthetic Bangla at about real
 * time, so this only fires on a server that has stopped answering.
 * ponytail: a slow CPU with a big model could take longer than this; make
 * it a setting if one does.
 */
export const requestTimeoutMs = (seconds: number) => 60_000 + 5_000 * seconds;

export class WhisperServerEngine implements AsrEngine {
  constructor(
    private readonly baseUrl: string,
    readonly model: string,
    /** A Whisper language code, or "auto" to detect it on every dictation (~1.4s slower). */
    private readonly language = "en",
    private readonly timeoutMs = requestTimeoutMs,
    /** Abandons a request when it aborts. */
    private readonly signal?: AbortSignal,
    /** Why the server ended, once a request to it failed and if it ended by itself. */
    private readonly ended?: () => Promise<string | undefined>,
  ) {}

  async transcribe(
    audio: PcmAudio,
    { vocabulary, language, stripNonSpeech: strip = true }: TranscribeOptions = {},
  ): Promise<AsrResult> {
    const form = new FormData();
    form.append("file", new Blob([encodeWav(audio)], { type: "audio/wav" }), "segment.wav");
    form.append("response_format", "verbose_json");
    form.append("temperature", "0");
    // large-v3-turbo is multilingual: pinning the language stops it drifting
    // to another one on accented English. Pinned to the wrong one, it
    // translates: German pinned to English comes out as broken English.
    form.append("language", language ?? this.language);
    // Whisper spells a name it doesn't know phonetically ("Nerj Herbata
    // Chargy"); given the word up front it writes it properly.
    if (vocabulary) form.append("prompt", vocabulary);

    const seconds = audio.samples.length / audio.sampleRate;
    const ms = this.timeoutMs(seconds);
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/inference`, {
        method: "POST",
        body: form,
        signal: AbortSignal.any([AbortSignal.timeout(ms), ...(this.signal ? [this.signal] : [])]),
      });
    } catch (error) {
      if (this.signal?.aborted) throw error;
      if ((error as Error)?.name === "TimeoutError") {
        throw new AsrRequestError(
          `whisper-server didn't answer in ${Math.round(ms / 1000)} s for ${Math.round(seconds)} s of audio`,
        );
      }
      const why = await this.ended?.();
      throw why ? new AsrRequestError(why, { cause: error }) : error;
    }
    if (!res.ok) throw new AsrRequestError(`whisper-server ${res.status}: ${await res.text()}`);
    return parseVerboseJson((await res.json()) as VerboseJson, strip);
  }

  async health(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/health`);
      return res.ok;
    } catch {
      return false;
    }
  }
}

export type WhisperServerProcess = {
  engine: WhisperServerEngine;
  stop(): Promise<void>;
};

/**
 * Flags this whisper-server understands that make it faster, read from its
 * `--help`. Older versions lack them, and an unknown flag stops the server
 * from starting at all, so each is only passed when it's listed.
 */
export function speedFlags(help: string): string[] {
  // verbose_json otherwise runs the encoder a second time just to report how
  // sure it is of the language: ~1.2s per dictation with large-v3 on an M3,
  // for a field we never read. With language "auto" Whisper still detects
  // the language it transcribes in; only the report is skipped.
  return help.includes("--no-language-probabilities") ? ["-nlp"] : [];
}

/**
 * whisper.cpp's DTW preset for a model file (`ggml-large-v3-q5_0.bin` is
 * "large.v3"): the attention heads that line its tokens up with the audio.
 * A fine-tune or anything else unknown has none.
 */
export function dtwPreset(modelPath: string): string | undefined {
  const name = basename(modelPath, ".bin")
    .replace(/^ggml-/, "")
    .replace(/-q\d.*$/, "");
  const presets: Record<string, string> = {
    tiny: "tiny",
    "tiny.en": "tiny.en",
    base: "base",
    "base.en": "base.en",
    small: "small",
    "small.en": "small.en",
    medium: "medium",
    "medium.en": "medium.en",
    "large-v1": "large.v1",
    "large-v2": "large.v2",
    "large-v3": "large.v3",
    "large-v3-turbo": "large.v3.turbo",
  };
  return presets[name];
}

/**
 * The flags that turn on DTW timestamps with `preset`, if this whisper-server
 * has them. DTW doesn't run with flash attention, so that goes off: about
 * 20% slower (32.5 s against 38.9 s for 4 minutes of a talk on an M3).
 */
export function dtwFlags(help: string, preset: string | undefined): string[] {
  if (!preset || !help.includes("--dtw")) return [];
  return [...(help.includes("--no-flash-attn") ? ["-nfa"] : []), "--dtw", preset];
}

/** How long whisper-server gets to end on SIGTERM before SIGKILL. */
const STOP_MS = 2_000;

/** The binary's `--help`, or "" if it isn't all there within `timeoutMs`. */
async function helpOf(binary: string, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  const group = ownGroup(signal);
  let proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
  try {
    proc = Bun.spawn([binary, "--help"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      detached: group,
    });
  } catch {
    return "";
  }
  const killed = killOnAbort(proc, signal);
  const read = Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
    .then(([out, err]) => out + err)
    .catch(() => "");
  // A --help that never returns mustn't hold up startup: readyTimeoutMs only
  // starts counting once the server itself is launched. Racing the read, not
  // waiting for it after the kill, because anything the binary started can
  // keep its output open after it's gone. Whatever it printed before the
  // timeout is dropped too: a partial --help can't be trusted to pick flags.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(""), timeoutMs);
  });
  try {
    return await Promise.race([read, timedOut]);
  } finally {
    clearTimeout(timer);
    // One that timed out, or closed its output but kept running, would
    // otherwise be left behind on every start. No grace, so one that ignores
    // SIGTERM goes too.
    await endTree(proc, group, 0);
    await killed();
  }
}

export async function startWhisperServer({
  binary = "whisper-server",
  modelPath,
  port,
  language,
  readyTimeoutMs = 30_000,
  helpTimeoutMs = 5_000,
  dtw = false,
  signal,
}: {
  binary?: string;
  modelPath: string;
  port: number;
  /** See WhisperServerEngine; English unless given. */
  language?: string;
  readyTimeoutMs?: number;
  /** How long to wait for `--help`, read to pick the flags. */
  helpTimeoutMs?: number;
  /** Words placed by DTW too (`atMs`), where the model has a preset. */
  dtw?: boolean;
  /** Kills the server and all it started when it aborts, and stops its requests. */
  signal?: AbortSignal;
}): Promise<WhisperServerProcess> {
  signal?.throwIfAborted();
  const help = await helpOf(binary, helpTimeoutMs, signal);
  signal?.throwIfAborted();
  const flags = [...speedFlags(help), ...(dtw ? dtwFlags(help, dtwPreset(modelPath)) : [])];
  const args = ["-m", modelPath, "--host", "127.0.0.1", "--port", String(port), ...flags];
  const group = ownGroup(signal);
  const proc = Bun.spawn([binary, ...args], {
    stdout: "ignore",
    stderr: "pipe",
    detached: group,
  });
  const killed = killOnAbort(proc, signal);
  // Keep draining stderr: an unread pipe fills up and blocks the server.
  let stderrTail = "";
  const drained = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr) {
      stderrTail = (stderrTail + decoder.decode(chunk, { stream: true })).slice(-2000);
    }
  })();
  const running = () => proc.exitCode === null && proc.signalCode === null;
  const why = async () => {
    // A shell that started it says 137 for one that was killed.
    if (proc.signalCode === "SIGKILL" || proc.exitCode === 137) return KILLED;
    // A child it left running can hold stderr open: wait for the rest only briefly.
    await Promise.race([drained, Bun.sleep(500)]);
    return `whisper-server exited with ${proc.exitCode ?? proc.signalCode}: ${stderrTail}`;
  };
  let stopping = false;
  const ended = async () => {
    // A request fails a moment before the program is seen to have ended. One that's still there then
    // has another reason.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const enough = new Promise((resolve) => {
      timer = setTimeout(resolve, 2_000);
    });
    await Promise.race([proc.exited, enough]);
    clearTimeout(timer);
    return running() || stopping || signal?.aborted ? undefined : why();
  };
  const engine = new WhisperServerEngine(
    `http://127.0.0.1:${port}`,
    basename(modelPath, ".bin").replace(/^ggml-/, ""),
    language,
    undefined,
    signal,
    ended,
  );
  const stop = async () => {
    stopping = true;
    await endTree(proc, group, STOP_MS);
    await killed();
    await proc.exited;
  };

  const deadline = Date.now() + readyTimeoutMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) {
      await stop();
      signal.throwIfAborted();
    }
    if (!running()) {
      await stop();
      throw new AsrRequestError(await why());
    }
    if (await engine.health()) return { engine, stop };
    await Bun.sleep(200);
  }
  await stop();
  throw new AsrRequestError(`whisper-server not ready after ${readyTimeoutMs}ms`);
}
