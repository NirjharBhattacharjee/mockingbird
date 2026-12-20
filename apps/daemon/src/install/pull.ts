import { renameSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { UsageError } from "../transcribe.ts";
import { type ModelFile, pullModels } from "./download.ts";
import { resolveModel } from "./models-command.ts";
import { pullWhisper } from "./whisper.ts";

const log = (message: string) => console.error(message);

/** The plain `models pull`: the speech models, then whisper-server where it's pinned. */
const pullAll: typeof pullModels = async (deps) => {
  const code = await pullModels(deps);
  return code !== 0 ? code : pullWhisper(deps);
};

/**
 * `models pull`, with the downloads drawn on one line that redraws in place
 * on a terminal. When the installer sets MOCKINGBIRD_PROGRESS, the same line
 * also goes to that file, which the install shows in place of its clock.
 */
export async function pullWithProgress(pull = pullAll, files?: ModelFile[]): Promise<number> {
  let file = process.env.MOCKINGBIRD_PROGRESS;
  let drawn = false;
  const clear = () => {
    if (drawn) process.stderr.write("\r\x1b[K");
    drawn = false;
  };
  try {
    const deps = {
      files,
      log: (message: string) => {
        clear();
        log(message);
      },
      progress: (line: string) => {
        if (file) {
          // Renamed into place, so the installer never reads half a line. The
          // file is only for show: if it can't be written, the downloads go on.
          try {
            writeFileSync(`${file}.tmp`, line);
            renameSync(`${file}.tmp`, file);
          } catch (error) {
            log(`not showing progress: ${error instanceof Error ? error.message : error}`);
            file = undefined;
          }
        }
        if (process.stderr.isTTY) {
          process.stderr.write(`\r\x1b[K${line}`);
          drawn = line !== "";
        }
      },
    };
    return await pull(deps);
  } finally {
    clear();
  }
}

/** `models pull <name or URL> [--sha256 <hex>] [--as <file>]`: one Whisper model, any one (#143). */
export async function pullOne(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    options: { sha256: { type: "string" }, as: { type: "string" } },
    allowPositionals: true,
  });
  if (positionals.length !== 1 || !positionals[0]) {
    throw new UsageError("`models pull` takes one model: a name like large-v3-turbo, or a URL");
  }
  const model = await resolveModel(positionals[0], values);
  const size = model.bytes ? `${(model.bytes / 1e9).toFixed(1)} GB` : "size unknown";
  log(
    `${model.file}: ${size}, from ${new URL(model.url).host}, checked against SHA-256 ${model.sha256}`,
  );
  const code = await pullWithProgress(pullModels, [model]);
  if (code === 0)
    log(
      `Use it with \`mockingbird models use ${model.file}\` (add --language <code> for one language).`,
    );
  return code;
}
