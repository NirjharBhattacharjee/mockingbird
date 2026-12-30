/**
 * Changes one entry in an agent's config text and leaves every other byte as
 * it was (#934): the user's comments, order and spacing are theirs.
 */

export type Table = Record<string, unknown>;
export const isTable = (value: unknown): value is Table =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const TOKEN = /"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s{}[\]:,"]+/g;

/** In the JSON object that starts at `open`: where `key`'s value is, where the last value ends, and the line break and indent before a member. */
function member(json: string, open: number, key: string) {
  let depth = 0;
  let name: string | undefined;
  let start = -1;
  let end = open;
  let gap: string | undefined;
  let found: { start: number; end: number } | undefined;
  for (const token of json.slice(open).matchAll(TOKEN)) {
    const [s] = token;
    const at = open + token.index;
    if (depth === 1 && (s === "," || s === "}")) {
      // Of two members with one name the last counts, as in JSON.parse.
      if (name === key) found = { start, end };
      name = undefined;
      if (s === "}") break;
    } else if (depth === 1 && s === ":") {
      start = -1;
    } else if (depth === 1 && name === undefined) {
      name = JSON.parse(s) as string;
      gap ??= json.slice(open + 1, at).match(/\r?\n[ \t]*$/)?.[0] ?? "";
    } else {
      if (start < 0) start = at;
      if (s === "{" || s === "[") depth++;
      if (s === "}" || s === "]") depth--;
      end = at + s.length;
    }
  }
  return { found, end, gap };
}

/** `json`, a valid object, with the value at `path` set. Whatever is on the way there must be an object. */
export function setJson(
  json: string,
  path: string[],
  value: unknown,
  open = json.indexOf("{"),
  outer = "\n",
): string {
  const [key = "", ...rest] = path;
  const { found, end, gap } = member(json, open, key);
  const inner = gap ?? (outer && `${outer}  `);
  if (found && rest.length) return setJson(json, rest, value, found.start, inner);
  const whole = rest.reduceRight<unknown>((v, k) => ({ [k]: v }), value);
  const text = inner
    ? JSON.stringify(whole, null, 2).replaceAll("\n", inner)
    : JSON.stringify(whole);
  if (found) return json.slice(0, found.start) + text + json.slice(found.end);
  const added = `${inner}${JSON.stringify(key)}: ${text}`;
  return gap === undefined
    ? `${json.slice(0, open + 1)}${added}${outer}${json.slice(json.indexOf("}", open))}`
    : `${json.slice(0, end)},${added}${json.slice(end)}`;
}

/** mockingbird's entry in a Codex config, however TOML writes it. Throws when it isn't TOML. */
export function codexEntry(toml: string): unknown {
  const servers = (Bun.TOML.parse(toml) as Table).mcp_servers;
  return isTable(servers) ? servers.mockingbird : undefined;
}

/** A TOML string, or an array of them, which can run over lines with comments in it. */
const STRING = /"(?:[^"\\\n]|\\.)*"|'[^'\n]*'/.source;
const VALUE = `(?:${STRING}|\\[(?:${STRING}|#.*|[^\\]"'#])*\\])`;

/**
 * A Codex config with `entry`'s keys set in its `[mcp_servers.mockingbird]`
 * table, which is added at the end if there's none. Undefined when that can't
 * be done by changing those lines alone: the result is parsed and compared,
 * so a form this doesn't know is never written wrong.
 */
export function setCodex(toml: string, entry: Table): string | undefined {
  const old = codexEntry(toml);
  let after: string;
  if (old === undefined) {
    const gap = toml === "" || toml.endsWith("\n\n") ? "" : toml.endsWith("\n") ? "\n" : "\n\n";
    // A JSON string is a TOML basic string, quotes and backslashes alike.
    const lines = Object.entries(entry).map(([k, v]) => `${k} = ${JSON.stringify(v)}\n`);
    after = `${toml}${gap}[mcp_servers.mockingbird]\n${lines.join("")}`;
  } else {
    if (!isTable(old)) return;
    // The name as TOML can write it: bare, "quoted" or 'literal'.
    const header = [...toml.matchAll(/^[ \t]*\[([^[\]\n]+)\][ \t]*(?:#.*)?\r?(?:\n|$)/gm)].findLast(
      (m) => m[1]?.replace(/[\s"']/g, "") === "mcp_servers.mockingbird",
    );
    if (!header) return;
    const from = header.index + header[0].length;
    const next = toml.slice(from).search(/^[ \t]*\[/m);
    const to = next < 0 ? toml.length : from + next;
    let body = toml.slice(from, to);
    const eol = toml.includes("\r\n") ? "\r\n" : "\n";
    for (const [key, value] of Object.entries(entry).reverse()) {
      if (Bun.deepEquals(old[key], value)) continue;
      const text = JSON.stringify(value);
      const line = new RegExp(`^([ \\t]*(["']?)${key}\\2[ \\t]*=[ \\t]*)${VALUE}`, "m");
      body = line.test(body)
        ? body.replace(line, (_, start) => start + text)
        : `${key} = ${text}${eol}${body}`;
    }
    const top = toml.slice(0, from);
    after = `${top}${top.endsWith("\n") ? "" : eol}${body}${toml.slice(to)}`;
  }
  try {
    const want = Bun.TOML.parse(toml) as Table;
    const servers = isTable(want.mcp_servers) ? want.mcp_servers : {};
    want.mcp_servers = { ...servers, mockingbird: { ...(old as Table), ...entry } };
    return Bun.deepEquals(Bun.TOML.parse(after), want) ? after : undefined;
  } catch {
    return;
  }
}
