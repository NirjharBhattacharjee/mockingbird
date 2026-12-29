import { linkSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { clearBeside, runBoundedProcess } from "@mockingbird/video";

export async function publishContactSheet(
  out: string,
  image: { width: number; height: number; sheet: Buffer },
  deadline: number,
  signal?: AbortSignal,
) {
  const { width, height, sheet } = image;
  await clearBeside(dirname(out));
  const dir = mkdtempSync(join(dirname(out), ".mockingbird-sheet-"));
  try {
    const ppm = join(dir, "sheet.ppm");
    const png = join(dir, "sheet.png");
    writeFileSync(ppm, Buffer.concat([Buffer.from(`P6\n${width} ${height}\n255\n`), sheet]));
    await runBoundedProcess(
      [
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-i",
        ppm,
        "-frames:v",
        "1",
        png,
      ],
      deadline,
      undefined,
      false,
      undefined,
      signal,
    );
    linkSync(png, out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
