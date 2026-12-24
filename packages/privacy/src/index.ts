/**
 * Stops what the engine runs on from reporting home (docs/SECURITY_PRIVACY.md
 * §3). Imported for what it does, by every file that loads a model and by
 * each program the engine starts as:
 *
 * - onnxruntime's macOS and Linux builds send Microsoft an id for the
 *   computer, its model and what each model run took, from 1.29 on.
 * - Bun sends its makers a report when it crashes.
 *
 * Each reads its switch from the C environment, which `process.env` doesn't
 * write to in Bun, so it's set there. What the engine starts doesn't inherit
 * it: an agent's own settings stay as its user left them.
 */
import { dlopen } from "bun:ffi";

export const SWITCHES = ["ORT_DISABLE_TELEMETRY", "DO_NOT_TRACK"];

/** The C library's file. Windows' onnxruntime sends nothing itself, and its C environment isn't reached here. */
export const LIBC = { darwin: "libSystem.B.dylib", linux: "libc.so.6" }[process.platform as string];

if (LIBC)
  try {
    const { setenv } = dlopen(LIBC, {
      setenv: { args: ["cstring", "cstring", "int"], returns: "int" },
    }).symbols;
    for (const name of SWITCHES) setenv(Buffer.from(`${name}\0`), Buffer.from("1\0"), 1);
  } catch (error) {
    // Linux without glibc: onnxruntime doesn't load there either, so only Bun's report is left on.
    console.error(`mockingbird: couldn't turn off Bun's crash reports: ${error}`);
  }
