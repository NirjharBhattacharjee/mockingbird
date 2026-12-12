import { expect, test } from "bun:test";
import { removeFile } from "../src/remove.ts";

const fail = (code: string) => Object.assign(new Error(code), { code });

test("removeFile retries a file that's busy, then removes it", async () => {
  let calls = 0;
  await removeFile("/x", async () => {
    if (++calls <= 2) throw fail("EBUSY");
  });
  expect(calls).toBe(3);
});

test("removeFile doesn't retry an error that isn't EBUSY or EPERM", async () => {
  let calls = 0;
  await removeFile("/x", async () => {
    calls++;
    throw fail("EISDIR");
  });
  expect(calls).toBe(1);
});

test("removeFile gives up silently after five busy tries", async () => {
  let calls = 0;
  await removeFile("/x", async () => {
    calls++;
    throw fail("EPERM");
  });
  expect(calls).toBe(5);
});
