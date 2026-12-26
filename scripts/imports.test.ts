import { expect, test } from "bun:test";
import { check, forbidden, importsOf, resolve } from "./imports.ts";

const D = "apps/daemon/src/";

test("packages follow the package DAG and never import apps", () => {
  expect(forbidden("packages/asr/src/a.ts", "packages/audio/src/")).toBeUndefined();
  expect(forbidden("packages/audio/src/a.ts", "packages/asr/src/")).toContain("package DAG");
  expect(forbidden("packages/video/src/a.ts", `${D}runtime.ts`)).toContain("never imports apps");
});

test("nothing imports evals/", () => {
  expect(forbidden(`${D}render/cut.ts`, "evals/checks.ts")).toContain("evals/");
  expect(forbidden("packages/asr/src/a.ts", "evals/checks.ts")).toContain("evals/");
});

test("domains follow the domain DAG and never import the tool surface", () => {
  expect(forbidden(`${D}render/cut.ts`, `${D}effects/masks.ts`)).toBeUndefined();
  expect(forbidden(`${D}effects/masks.ts`, `${D}render/cut.ts`)).toContain("domain DAG");
  expect(forbidden(`${D}screen/render.ts`, `${D}runtime.ts`)).toBeUndefined();
  expect(forbidden(`${D}screen/render.ts`, `${D}mcp/types.ts`)).toContain("never imports mcp/");
  expect(forbidden(`${D}render/cut.ts`, `${D}render/tools.ts`)).toContain("never imports mcp/");
});

test("tools and mcp/ stay thin", () => {
  expect(forbidden(`${D}screen/tools.ts`, `${D}screen/render.ts`)).toBeUndefined();
  expect(forbidden(`${D}screen/tools.ts`, `${D}mcp/args.ts`)).toBeUndefined();
  expect(forbidden(`${D}screen/tools.ts`, `${D}mcp/server.ts`)).toContain("mcp/types.ts");
  expect(forbidden(`${D}screen/tools.ts`, `${D}render/tools.ts`)).toContain("tool surface");
  expect(forbidden(`${D}mcp/tools.ts`, `${D}screen/tools.ts`)).toBeUndefined();
  expect(forbidden(`${D}mcp/server.ts`, `${D}screen/tools.ts`)).toContain("mcp/ imports only");
  expect(forbidden(`${D}mcp/server.ts`, `${D}runtime.ts`)).toContain("mcp/ imports only");
});

test("a folder that isn't a domain fails", () => {
  const errors = check(new Map([[`${D}misc/a.ts`, ""]]));
  expect(errors.some((e) => e.includes("misc/ isn't a domain"))).toBe(true);
  // mcp/ is the server, not a domain, and is allowed by its exact name only.
  const named = check(
    new Map([
      [`${D}mcp/server.ts`, ""],
      [`${D}mcp-old/server.ts`, ""],
    ]),
  );
  expect(named.some((e) => e.includes("mcp/ isn't a domain"))).toBe(false);
  expect(named.some((e) => e.includes("mcp-old/ isn't a domain"))).toBe(true);
});

test("review fixes: tests, comments, extensionless paths, root files, tools-only folders", () => {
  expect(forbidden("apps/daemon/test/new.test.ts", `${D}mcp/server.ts`)).toBeUndefined();
  expect(importsOf('// import { a } from "./a.ts";\nconst s = "x from \'./y\'";')).toEqual([]);
  expect(
    importsOf('import {\n  a,\n} from "./a.ts";\nimport "./b.ts";\nawait import("./c.ts");'),
  ).toEqual(["./a.ts", "./b.ts", "./c.ts"]);
  expect(forbidden(`${D}track.ts`, resolve(`${D}track.ts`, "./cli") as string)).toContain(
    "entry point",
  );
  expect(forbidden(`${D}transcribe.ts`, `${D}mcp/args.ts`)).toBeUndefined();
  expect(forbidden("packages/motion/src/a.ts", "packages/motion/package.json")).toBeUndefined();
  const errors = check(new Map([[`${D}misc/tools.ts`, ""]]));
  expect(errors.some((e) => e.includes("misc/ isn't a domain"))).toBe(true);
});

test("a model is never loaded with onnxruntime's telemetry on", () => {
  const load = 'import * as ort from "onnxruntime-node";';
  const errors = check(
    new Map([
      ["packages/vad/src/a.ts", load],
      ["packages/vad/src/b.ts", `import "@mockingbird/privacy";\n${load}`],
      ["packages/vad/test/c.ts", load],
    ]),
  );
  expect(errors).toEqual([
    "packages/vad/src/a.ts: imports onnxruntime-node without @mockingbird/privacy",
  ]);
});

test("the page and the desktop window import only the wire package", () => {
  expect(forbidden("apps/web/src/lib/transport.ts", "packages/wire/src/")).toBeUndefined();
  expect(forbidden("apps/desktop/src/preload.ts", "packages/wire/src/index.ts")).toBeUndefined();
  expect(forbidden("apps/web/src/app.tsx", "packages/store/src/")).toContain("only packages/wire");
  expect(forbidden("apps/desktop/src/main.ts", `${D}workspace/server.ts`)).toContain(
    "only packages/wire",
  );
  const sqlite = 'import { Database } from "bun:sqlite";';
  expect(
    check(
      new Map([
        ["apps/web/src/db.ts", sqlite],
        ["apps/desktop/src/db.ts", sqlite],
        ["apps/web/test/db.test.ts", sqlite],
        ["packages/store/src/db.ts", sqlite],
      ]),
    ),
  ).toEqual([
    "apps/web/src/db.ts: imports bun:sqlite; only the engine opens SQLite databases",
    "apps/desktop/src/db.ts: imports bun:sqlite; only the engine opens SQLite databases",
  ]);
});
