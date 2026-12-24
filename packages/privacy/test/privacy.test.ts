import { dlopen } from "bun:ffi";
import { expect, test } from "bun:test";
import { LIBC, SWITCHES } from "../src/index.ts";

test.skipIf(!LIBC)("the switches are on where C code looks, and nothing we start gets them", () => {
  const { getenv } = dlopen(LIBC as string, {
    getenv: { args: ["cstring"], returns: "cstring" },
  }).symbols;
  const child = Bun.spawnSync(["env"]).stdout.toString();
  for (const name of SWITCHES) {
    expect(String(getenv(Buffer.from(`${name}\0`)))).toBe("1");
    // Unless whoever runs this set it for everything.
    expect(child.includes(`\n${name}=`)).toBe(name in process.env);
  }
});
