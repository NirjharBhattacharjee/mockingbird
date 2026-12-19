/** A project as FCPXML 1.10 (#198); see `export.ts`. */
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import type { Compiled } from "./index.ts";
import { heard, lanes, type Placed, placed, type Source, stills } from "./layout.ts";
import { left, past, ranged } from "./left.ts";

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c] as string,
  );

/** A frame's length as FCPXML writes it: 1/30s, or 1001/30000s at 29.97. */
function frameDuration(fps: number): [number, number] {
  if (Number.isInteger(fps)) return [1, fps];
  const r = Math.round(fps);
  // NTSC rates: 23.976, 29.97, 59.94.
  if (Math.abs(fps - (r * 1000) / 1001) < 0.01) return [1001, r * 1000];
  return [100, Math.round(fps * 100)];
}

/** `cut` as an FCPXML 1.10 document, and what it leaves out. */
export function toFcpxml(
  cut: Compiled,
  name: string,
  size: string,
  fps: number,
  probed: (path: string) => Source,
): { text: string; left: string[] } {
  const info = stills(cut, fps, probed);
  const [num, den] = frameDuration(fps);
  const frames = (s: number) => Math.round((s * den) / num);
  const t = (s: number) => (frames(s) ? `${frames(s) * num}/${den}s` : "0s");
  const [width, height] = size.split("x");
  const formats = new Map<string, string>([[`${size}@${fps}`, "r1"]]);
  const res: string[] = [
    `<format id="r1" frameDuration="${num}/${den}s" width="${width}" height="${height}"/>`,
  ];
  const assets = new Map<string, string>();
  let next = 2;
  const asset = (path: string) => {
    const known = assets.get(path);
    if (known) return known;
    const s = info(path);
    let format = "";
    if (s.video) {
      const key = `${s.size}@${s.fps}`;
      if (!formats.has(key)) {
        const [w, h] = s.size.split("x");
        const [n, d] = frameDuration(s.fps);
        formats.set(key, `r${next}`);
        res.push(`<format id="r${next++}" frameDuration="${n}/${d}s" width="${w}" height="${h}"/>`);
      }
      format = ` format="${formats.get(key)}"`;
    }
    const id = `r${next++}`;
    assets.set(path, id);
    res.push(
      `<asset id="${id}" name="${esc(basename(path))}" start="0s" duration="${t(s.seconds)}" hasVideo="${s.video ? 1 : 0}" hasAudio="${s.audio ? 1 : 0}"${format}${s.audio ? ' audioSources="1" audioChannels="2" audioRate="48000"' : ""}>`,
      `  <media-rep kind="original-media" src="${esc(pathToFileURL(path).href)}"/>`,
      "</asset>",
    );
    return id;
  };
  const main = placed(cut, fps);
  // Connected items hang off the spine clip under their start, timed in that clip's source.
  // FCPXML gets no speed changes, so a clip's source runs at 1x there and so does this.
  const host = (at: number) => {
    const i = Math.max(
      0,
      main.findLastIndex((c) => c.at <= at + 1e-6),
    );
    return { i, offset: (main[i] as Placed).from + (at - (main[i] as Placed).at) };
  };
  const hung = main.map(() => [] as string[]);
  const insertLanes = lanes(cut.inserts);
  insertLanes.forEach((lane, k) => {
    for (const ins of lane) {
      const h = host(ins.from);
      hung[h.i]?.push(
        `<asset-clip ref="${asset(ins.path)}" lane="${k + 1}" offset="${t(h.offset)}" start="${t(ins.trimmed ?? 0)}" duration="${t(ins.to - ins.from)}" srcEnable="video" name="${esc(basename(ins.path))}"/>`,
      );
    }
  });
  let titled = false;
  lanes(cut.texts).forEach((lane, k) => {
    for (const [j, x] of lane.entries()) {
      titled = true;
      const h = host(x.from);
      const style = `ts${k}-${j}`;
      hung[h.i]?.push(
        [
          `<title ref="rTitle" lane="${insertLanes.length + k + 1}" offset="${t(h.offset)}" duration="${t(x.to - x.from)}" name="${esc(x.text.slice(0, 40))}">`,
          `  <text><text-style ref="${style}">${esc(x.text)}</text-style></text>`,
          `  <text-style-def id="${style}"><text-style font="Helvetica" fontSize="63" fontColor="1 1 1 1" alignment="center"/></text-style-def>`,
          "</title>",
        ].join("\n"),
      );
    }
  });
  lanes(heard(cut, info), true).forEach((lane, k) => {
    for (const s of lane) {
      const h = host(s.from);
      const db = s.volume > 0 ? (20 * Math.log10(s.volume)).toFixed(1) : "-96";
      hung[h.i]?.push(
        [
          `<asset-clip ref="${asset(s.path)}" lane="${-(k + 1)}" offset="${t(h.offset)}" start="${t(s.start)}" duration="${t(s.to - s.from)}" name="${esc(basename(s.path))}">`,
          `  <adjust-volume amount="${db}dB"/>`,
          "</asset-clip>",
        ].join("\n"),
      );
    }
  });
  if (titled) {
    res.push(
      '<effect id="rTitle" name="Basic Title" uid=".../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti"/>',
    );
  }
  let dissolve = false;
  const spine = main.flatMap((c, i) => {
    const out: string[] = [];
    if (c.transition) {
      dissolve = true;
      out.push(
        `<transition name="Cross Dissolve" offset="${t(c.at - c.before)}" duration="${t(c.before + c.after)}"><filter-video ref="rDissolve" name="Cross Dissolve"/></transition>`,
      );
    }
    const inner = (hung[i] ?? []).map((l) => l.replace(/^/gm, "  ")).join("\n");
    const open = `<asset-clip ref="${asset(c.path)}" offset="${t(c.at)}" start="${t(c.from)}" duration="${t(c.length)}" name="${esc(basename(c.path))}"`;
    out.push(inner ? `${open}>\n${inner}\n</asset-clip>` : `${open}/>`);
    return out;
  });
  if (dissolve) {
    res.push(
      '<effect id="rDissolve" name="Cross Dissolve" uid="FxPlug:4731E73A-8DAC-4113-9A30-AE85B1761265"/>',
    );
  }
  const indent = (lines: string[], n: number) =>
    lines
      .flatMap((l) => l.split("\n"))
      .map((l) => `${" ".repeat(n)}${l}`)
      .join("\n");
  const text = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<!DOCTYPE fcpxml>",
    '<fcpxml version="1.10">',
    "  <resources>",
    indent(res, 4),
    "  </resources>",
    "  <library>",
    `    <event name="${esc(name)}">`,
    `      <project name="${esc(name)}">`,
    `        <sequence format="r1" duration="${t(cut.length)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">`,
    "          <spine>",
    indent(spine, 12),
    "          </spine>",
    "        </sequence>",
    "      </project>",
    "    </event>",
    "  </library>",
    "</fcpxml>",
    "",
  ].join("\n");
  return { text, left: left(cut, true, past(ranged(cut, main, false), den / num, info)) };
}
