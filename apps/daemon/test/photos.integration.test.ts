import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GRADE_DEFAULTS } from "@mockingbird/grade";
import { graded } from "@mockingbird/grade/bake";
import type { Imported, Library, State } from "@mockingbird/wire";
import { matchFiles } from "../src/colour/match.ts";
import { frames } from "../src/inspect/frames.ts";
import { seekable } from "../src/inspect/stream.ts";
import { render } from "../src/render/cut.ts";
import { still } from "../src/workspace/stills.ts";
import { cleanup, setup } from "./workspace-setup.ts";

setDefaultTimeout(60_000);

/**
 * Four flat colours, 192x128, as a phone saves a photo: 64-pixel tiles, turned to stand, in
 * Display P3. ffmpeg writes no HEIC, so it's kept here:
 * `heif-enc --cut-tiles 64 -q 60 --rotate-cw 90`, from a PNG `sips` moved to Display P3.
 */
const PHONE =
  "AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAABRFtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAABBpZGF0AAABAgDAAIAAAACwaWxvYwEAAABEQAAIAAEAAQAAAAAAAAABAAAAAAAAAAgAAgAAAAAAAAU1AAEAAAAAAAAAHgADAAAAAAAABVMAAQAAAAAAAAAtAAQAAAAAAAAFgAABAAAAAAAAAB0ABQAAAAAAAAWdAAEAAAAAAAAAHgAGAAAAAAAABbsAAQAAAAAAAAAsAAcAAAAAAAAF5wABAAAAAAAAAB0ACAAAAAAAAAYEAAEAAAAAAAAAPAAAALZpaW5mAAAAAAAIAAAAFWluZmUCAAAAAAEAAGdyaWQAAAAAFWluZmUCAAABAAIAAGh2YzEAAAAAFWluZmUCAAABAAMAAGh2YzEAAAAAFWluZmUCAAABAAQAAGh2YzEAAAAAFWluZmUCAAABAAUAAGh2YzEAAAAAFWluZmUCAAABAAYAAGh2YzEAAAAAFWluZmUCAAABAAcAAGh2YzEAAAAAFWluZmUCAAABAAgAAEV4aWYAAAAADnBpdG0AAAAAAAEAAAMuaXBycAAAAuVpcGNvAAAAFGlzcGUAAAAAAAAAwAAAAIAAAAB4aHZjQwEDcAAAAAAAAAAAAB7wAPz9+PgAAA8DYAABABhAAQwB//8DcAAAAwCQAAADAAADAB66AkBhAAEAK0IBAQNwAAADAJAAAAMAAAMAHqAggQWW6kkprm4CGgwIAAADAMgAAAMACEBiAAEAB0QBwXKwIkAAAAIkY29scnByb2YAAAIYYXBwbAQAAABtbnRyUkdCIFhZWiAH5gABAAEAAAAAAABhY3NwQVBQTAAAAABBUFBMAAAAAAAAAAAAAAAAAAAAAAAA9tYAAQAAAADTLWFwcGwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAApkZXNjAAAA/AAAADBjcHJ0AAABLAAAAFB3dHB0AAABfAAAABRyWFlaAAABkAAAABRnWFlaAAABpAAAABRiWFlaAAABuAAAABRyVFJDAAABzAAAACBjaGFkAAAB7AAAACxiVFJDAAABzAAAACBnVFJDAAABzAAAACBtbHVjAAAAAAAAAAEAAAAMZW5VUwAAABQAAAAcAEQAaQBzAHAAbABhAHkAIABQADNtbHVjAAAAAAAAAAEAAAAMZW5VUwAAADQAAAAcAEMAbwBwAHkAcgBpAGcAaAB0ACAAQQBwAHAAbABlACAASQBuAGMALgAsACAAMgAwADIAMlhZWiAAAAAAAAD21QABAAAAANMsWFlaIAAAAAAAAIPfAAA9v////7tYWVogAAAAAAAASr8AALE3AAAKuVhZWiAAAAAAAAAoOAAAEQsAAMi5cGFyYQAAAAAAAwAAAAJmZgAA8qcAAA1ZAAAT0AAACltzZjMyAAAAAAABDEIAAAXe///zJgAAB5MAAP2Q///7ov///aMAAAPcAADAbgAAABRpc3BlAAAAAAAAAEAAAABAAAAAEHBpeGkAAAAAAwgICAAAAAlpcm90AwAAAEFpcG1hAAAAAAAAAAcAAQQBhQOGAAIEggMEBQADBIIDBAUABASCAwQFAAUEggMEBQAGBIIDBAUABwSCAwQFAAAAMmlyZWYAAAAAAAAAGGRpbWcAAQAGAAIAAwAEAAUABgAHAAAADmNkc2MACAABAAEAAAETbWRhdAAAABooAa8J4CE5dV//+Gl///KAXIfoixHQcw9fgAAAACkoAa8J4CE5dV//+Gl///KAXIfoiw2f//pB+R33aD//jWCPVf1//iI/wAAAABkoAa8J4CE5dV///hw///z5n/6yedBzD1+AAAAAGigBrwngITl1X1/9ZH///ifByHyNEnQcw9fgAAAAKCgBrwngITl1X1/9ZH///ifByHyNEWf//d8UnfORH/991o9V/X/9Rv8AAAAZKAGvCeAhOXVfX+/x///UUX//SoIdBzD1+AAAAABNTQAqAAAACAABh2kABAAAAAEAAAAaAAAAAAACoAIABAAAAAEAAADAoAMABAAAAAEAAACAAAAAAA==";
/** 64x48, clear on the left and red on the right: `avifenc -q 60`. */
const LOGO =
  "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAAGGbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAACxpbG9jAAAAAEQAAAIAAQAAAAEAAAHMAAAAJAACAAAAAQAAAa4AAAAeAAAAQmlpbmYAAAAAAAIAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAABppbmZlAgAAAAACAABhdjAxQWxwaGEAAAAAGmlyZWYAAAAAAAAADmF1eGwAAgABAAEAAADDaXBycAAAAJ1pcGNvAAAAFGlzcGUAAAAAAAAAQAAAADAAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBIAAAAAAAE2NvbHJuY2x4AAEADQAGgAAAAA5waXhpAAAAAAEIAAAADGF2MUOBABwAAAAAOGF1eEMAAAAAdXJuOm1wZWc6bXBlZ0I6Y2ljcDpzeXN0ZW1zOmF1eGlsaWFyeTphbHBoYQAAAAAeaXBtYQAAAAAAAAACAAEEAQKDBAACBAEFhgcAAABKbWRhdBIACgYYFX+9hUAyEhZAGGEAtQfEROWL2iFDeMbHgBIACgY4FX+9gkAyGBZABhhhhAC0g+4+A0lqWwxjqfjmqhc72A==";

/** 1024x576 in four tiles, clear on the left and red on the right: macOS's `sips`, from a PNG. */
const CUT =
  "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";
/** 64x48, clear on the left and half clear red on the right: `avifenc -q 90 --premultiply`. */
const DARKENED =
  "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAAGUbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAACxpbG9jAAAAAEQAAAIAAQAAAAEAAAHaAAAAJgACAAAAAQAAAbwAAAAeAAAAQmlpbmYAAAAAAAIAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAABppbmZlAgAAAAACAABhdjAxQWxwaGEAAAAAKGlyZWYAAAAAAAAADnByZW0AAQABAAIAAAAOYXV4bAACAAEAAQAAAMNpcHJwAAAAnWlwY28AAAAUaXNwZQAAAAAAAABAAAAAMAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EgAAAAAAATY29scm5jbHgAAQANAAaAAAAADnBpeGkAAAAAAQgAAAAMYXYxQ4EAHAAAAAA4YXV4QwAAAAB1cm46bXBlZzptcGVnQjpjaWNwOnN5c3RlbXM6YXV4aWxpYXJ5OmFscGhhAAAAAB5pcG1hAAAAAAAAAAIAAQQBAoMEAAIEAQWGBwAAAExtZGF0EgAKBhgVf72FQDISEYAAAQC0c/FtrZbRndAHmyqYEgAKBjgVf72CQDIaEYAAAEC0VVTFO4fQu7OjlLFj3/hLgCAVY3Y=";

/** 64x48, a half clear white disc with a soft edge: `avifenc -q 50 --qalpha 50 --premultiply`. */
const WHITE =
  "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAAGUbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAACxpbG9jAAAAAEQAAAIAAQAAAAEAAAIxAAAAgAACAAAAAQAAAbwAAAB1AAAAQmlpbmYAAAAAAAIAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAABppbmZlAgAAAAACAABhdjAxQWxwaGEAAAAAKGlyZWYAAAAAAAAADnByZW0AAQABAAIAAAAOYXV4bAACAAEAAQAAAMNpcHJwAAAAnWlwY28AAAAUaXNwZQAAAAAAAABAAAAAMAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EgAAAAAAATY29scm5jbHgAAQANAAaAAAAADnBpeGkAAAAAAQgAAAAMYXYxQ4EAHAAAAAA4YXV4QwAAAAB1cm46bXBlZzptcGVnQjpjaWNwOnN5c3RlbXM6YXV4aWxpYXJ5OmFscGhhAAAAAB5pcG1hAAAAAAAAAAIAAQQBAoMEAAIEAQWGBwAAAP1tZGF0EgAKBhgVf72FQDJpRgAKKFDYAohzLd9k1+wNEP0UmvmIDVdF1o2gruua9M6GzIwAXIbkOaZkq385tSGXMS90Xi70t9HOGFP5N9wucrapk7PewXEsMD+fN9bkVWI0BHmnvoRpdKMGLLgdskjHGT3J9hjOdz1kEgAKBjgVf72CQDJ0RgACiiihQNf/JkvtHRo0kUiyxw4/azBiernwi/Ma3L2SrgjFx7SJO+5qkZ9EIMgDOdJhjggdYQP3Yni8GR9w0G4tcAckGWysdxQ8ZaENSiB9chb7AhT/XnlhyRTmu4/FsThQDo0khYh/SwL6feIMqaRyNoA=";

/** 1024x64 in two 512x512 tiles, red on the right: macOS's `sips`, from a PNG. */
const SHORT =
  "AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAACHm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAMAAABNaWluZgAAAAAAAwAAABVpbmZlAgAAAQABAABodmMxAAAAABVpbmZlAgAAAQACAABodmMxAAAAABVpbmZlAgAAAAADAABncmlkAAAAABxpcmVmAAAAAAAAABBkaW1nAAMAAgABAAIAAAEGaXBycAAAANhpcGNvAAAAE2NvbHJuY2x4AAIAAgAGgAAAAAxjbGxpAMsAQAAAABRpc3BlAAAAAAAAAgAAAAIAAAAAFGlzcGUAAAAAAAAEAAAAAEAAAAAJaXJvdAAAAAAQcGl4aQAAAAADCAgIAAAAcGh2Y0MBA3AAAACwAAAAAABa8AD8/fj4AAALA6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwBacCShAAEAIkIBAQNwAAADALAAAAMAAAMAWqAEAgCAWIe5FlU3AgIGAICiAAEACUQBwGFyyEBTJAAAACZpcG1hAAAAAAAAAAMAAQSDgQKHAAIEg4EChwADBYECBAaFAAAAEGlkYXQAAAABBAAAQAAAAEBpbG9jAQAAAEQAAAMAAQAAAAAAAQAAAlIAAADPAAIAAAAAAAEAAAMhAAAA2AADAAEAAAABAAAAAAAAAAgAAAABbWRhdAAAAAAAAAG3AAAAyygBr4QLl9WsUpaUIOYxoEegnH//hKIf/nh+GNl7N8Yu5ll5Ob7uABAwPm3F/OIL5+73g/zQAACMgCEg3/+hCbLtSDa72S2vx+QfcAAACbgqZMalKpnTwAAAAwBKQAJYRJmSAAADAAADArYDvgiAAAADAAAGpAWQAAADAAADAAScAAADAAADAAADAPOAAAADAAADAAA24AAAAwAAAwAFNAAAAwAAAwBIwAAAAwAAAwJWAAADAAAOyAAAAwAAQ0AAAAMAAPeAAAADAALOAAAA1CgBr4QL1+WsWpaUIOYxoEaBfP/6qV//2Dvsvt3OPsW/Z6UeyTGvAaFhwADwgD5txfzjiovyvzTeCAAAKSAeyz//sXxfvMhf/zGadn+q+K0Sv3CAAAAR0C+uvJ41N9pAAAADAB8wAgqxDpCAAAADAAD0gANX6cAAAAMAAAMB/gSIAAADAAADAAOiAAADAAADAAADALiAAAADAAADAAAfsAAAAwAAAwADUgAAAwAAAwA54AAAAwAAAwHVAAADAAANeAAAAwAAQ0AAAAMAANqAAAADAALK";
/** A 128x96 test card cropped to 64x32: `avifenc --crop 0,0,64,32`. */
const CROPPED =
  "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAAEUbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAE8AAACsgAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAACTaXBycAAAAHNpcGNvAAAAFGlzcGUAAAAAAAAAgAAAAGAAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBIAAAAAAAE2NvbHJuY2x4AAEADQAGgAAAAChjbGFwAAAAQAAAAAEAAAAgAAAAAf///+AAAAAB////4AAAAAEAAAAYaXBtYQAAAAAAAAABAAEFAQKDBIUAAAK6bWRhdBIACgY4Gb/fYJAypQVEZABhhhhQ1/6s73LxsaXuut/iUenbJf/+DX1//7kG9pTJETcN5JXOAcGXdJxcW4PaOTSX4HPWAmyIf4CBq2dx4yWPaqUWxcWPCX+d9yPBPoAcPyo3dXelJXxAB/sA5GZh3qc48kxkgfLYgm/LXYXgJkI0zCdw6Ho2/dK5S30bmMp97ZlEMhB1r4hO6gfBl/xD8cTJbddr7A08HQi7nFOdzmmx3saLJ9C7DTEJZ3ND93aFxFGzYG/rfzfbq7OLDftj615YjiTF5q2K2Xb0jVQPqUBdgNt3NjkeoF9xrajKNSQFGnVHeaCSv2psro/SdUVC4LyskBxzR9q0x09DJSzDkpexkOSn/3/0DRNj8KcVsqyE1VGP7+iMLGbo9T45Y1DQ1lV3e0bHSa78Si5D34UHUc9QVJgsDoJ+01GL/ueAco1e0LvJFwnAi8zlvQ2ZXWMyGro//NyxBgGibGQWTyPfu4zx9Y1KCdwY67rthBxV6WMjc3yAQ5SHVP9PykDflm2Kn55xTJhFyZj1DMDlg9U6ynTez0cf2vNy98by/2KdPXdF1sn6P08d2iXy8UDpg+QQNRoF76RxePkbT61RN19t1NjonrQwFNO1oFBytjEcG9zMtMEQONKI4O9O0VJQ48xkujBpWla5PizBL9Z895z/GiazjWB2vUPfmR1xiTybgZ/2Zh1ywaNrCdFpJA1dlUwbMuB8INw74ZsGxZzGYyjXuoC1QnWM0MN2bXnYn8vhaN9dnCTCbWG3RU8VzbUpO/C4Kn8xcNTERQhwd2OvYYl7mdJhn9btvtIbjD7Exl/WxiWGjPDzBLA6sT8WqdtQ1JzufS0n3g0XprPcwuU1g/LQd5TwMXOfi/jwFsn0H2tRL7li8H0OwL2G231imWYCowHggmV3gA==";

type Rgb = number[];

describe.skipIf(!process.env.MOCKINGBIRD_INTEGRATION)("photos ffmpeg reads as video", () => {
  let dir = "";
  const at = (name: string) => join(dir, name);
  const run = (...args: string[]) => {
    const p = Bun.spawnSync(["ffmpeg", "-nostdin", "-v", "error", "-y", ...args]);
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout;
  };
  /** The pixel of `file` a share of the way across and down, `t` seconds in. */
  const pixel = (file: string, x: number, y: number, t = 0): Rgb => [
    ...run(
      ...[...(t ? ["-ss", String(t)] : []), "-i", file, "-frames:v", "1"],
      ...["-vf", `format=rgba,crop=1:1:iw*${x}:ih*${y}`, "-f", "rawvideo", "-"],
    ),
  ];
  /** Every channel within `off`: these are 8-bit colours, some through a JPEG or a video. */
  const near = (got: Rgb, want: Rgb, off = 6) => {
    const far = want.some((v, i) => !(Math.abs((got[i] ?? Number.NaN) - v) <= off));
    if (far) expect(got.slice(0, want.length)).toEqual(want);
  };
  /** The phone photo's colours, standing: what it was made from, turned a quarter clockwise. */
  const standing = (file: string, off?: number, t?: number) => {
    near(pixel(file, 0.25, 0.2, t), [220, 180, 30], off);
    near(pixel(file, 0.75, 0.2, t), [220, 60, 30], off);
    near(pixel(file, 0.25, 0.8, t), [40, 180, 30], off);
    near(pixel(file, 0.75, 0.8, t), [40, 60, 30], off);
  };
  /** The logo's still: mid grey where it's clear, its red beside it. */
  const onGrey = (file: string) => {
    near(pixel(file, 0.25, 0.5), [128, 128, 128], 4);
    near(pixel(file, 0.8, 0.5), [200, 60, 40], 14);
  };
  const size = (file: string) =>
    Bun.spawnSync([
      ...["ffprobe", "-v", "error", "-select_streams", "v:0"],
      ...["-show_entries", "stream=width,height", "-of", "csv=p=0", file],
    ])
      .stdout.toString()
      .trim();

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "mb-photos-"));
    writeFileSync(at("phone.heic"), Buffer.from(PHONE, "base64"));
    writeFileSync(at("logo.avif"), Buffer.from(LOGO, "base64"));
    writeFileSync(at("cut.heic"), Buffer.from(CUT, "base64"));
    writeFileSync(at("darkened.avif"), Buffer.from(DARKENED, "base64"));
    writeFileSync(at("white.avif"), Buffer.from(WHITE, "base64"));
    writeFileSync(at("short.heic"), Buffer.from(SHORT, "base64"));
    writeFileSync(at("cropped.avif"), Buffer.from(CROPPED, "base64"));
    writeFileSync(at("broken.heic"), Buffer.from(PHONE, "base64").subarray(0, 700));
    run("-f", "lavfi", "-i", "color=0x20B000:s=64x48", "-frames:v", "1", at("still.gif"));
    run("-f", "lavfi", "-i", "testsrc=s=64x48:r=10:d=1", at("moving.gif"));
    run("-f", "lavfi", "-i", "color=0x303030:s=320x240:r=30:d=2", "-qp", "0", at("grey.mp4"));
  });
  afterAll(async () => {
    await cleanup();
    rmSync(dir, { recursive: true, force: true });
  });

  test("a phone's HEIC is whole, turned and in a video's colours, and made once", async () => {
    const home = at("home");
    const png = await seekable(at("phone.heic"), home);
    expect(size(png)).toBe("128,192");
    standing(png);
    expect(await seekable(at("phone.heic"), home)).toBe(png);
    expect(readdirSync(join(home, "cache", "photos"))).toHaveLength(1);
    // Changed on disk, it's another picture.
    utimesSync(at("phone.heic"), new Date(), new Date(1e12));
    expect(await seekable(at("phone.heic"), home)).not.toBe(png);
  });

  test("an AVIF's clear parts stay clear, and only a GIF of one frame is made a still", async () => {
    const logo = await seekable(at("logo.avif"));
    near(pixel(logo, 0.25, 0.5).slice(3), [0]);
    near(pixel(logo, 0.75, 0.5), [200, 60, 40, 255]);
    expect(await seekable(at("still.gif"))).toEndWith(".png");
    expect(await seekable(at("moving.gif"))).toBe(at("moving.gif"));
  });

  test("a tiled HEIC and a premultiplied AVIF keep their clear parts and colours (#1241)", async () => {
    const home = at("clear-home");
    const cut = await seekable(at("cut.heic"), home);
    expect(size(cut)).toBe("1024,576");
    near(pixel(cut, 0.25, 0.5).slice(3), [0]);
    near(pixel(cut, 0.75, 0.5), [220, 60, 40, 255], 8);
    const soft = await seekable(at("darkened.avif"), home);
    near(pixel(soft, 0.25, 0.5).slice(3), [0]);
    // Left darkened, its red is half as bright.
    near(pixel(soft, 0.75, 0.5), [220, 60, 40, 128], 10);
    // And as a page's still: grey through the clear part.
    near(pixel((await still(home, at("cut.heic"), 0, 128)) ?? "", 0.25, 0.5), [128, 128, 128], 4);
    const inserts = [{ path: at("cut.heic"), from: 0, to: 1, box: { x: 0, y: 0, w: 1, h: 0.2 } }];
    const out = at("cut.mp4");
    await render(at("grey.mp4"), [{ from: 0, to: 1 }], { inserts, out });
    near(pixel(out, 0.25, 0.08, 0.5), [48, 48, 48], 16);
    near(pixel(out, 0.75, 0.08, 0.5), [220, 60, 40], 16);
  });

  test("undarkening holds a lossy edge to white, not wrapped to black (#1241)", async () => {
    const png = await seekable(at("white.avif"), at("white-home"));
    const rgba = run("-i", png, "-f", "rawvideo", "-pix_fmt", "rgba", "-");
    const seen: number[] = [];
    for (let i = 0; i < rgba.length; i += 4)
      if ((rgba[i + 3] as number) > 16) seen.push(Math.min(...rgba.subarray(i, i + 3)));
    expect(seen.length).toBeGreaterThan(500);
    expect(seen.filter((v) => v < 230)).toEqual([]);
  });

  test("a tiled HEIC shorter than a tile is whole, turned or not, and so is a cropped photo (#1264)", async () => {
    const home = at("short-home");
    const short = await seekable(at("short.heic"), home);
    expect(size(short)).toBe("1024,64");
    near(pixel(short, 0.75, 0.5), [220, 60, 40], 8);
    near(pixel((await still(home, at("short.heic"), 0, 128)) ?? "", 0.75, 0.5), [220, 60, 40], 8);
    const inserts = [{ path: at("short.heic"), from: 0, to: 1, box: { x: 0, y: 0, w: 1, h: 0.2 } }];
    const out = at("short.mp4");
    await render(at("grey.mp4"), [{ from: 0, to: 1 }], { inserts, out });
    near(pixel(out, 0.75, 0.04, 0.5), [220, 60, 40], 16);
    // The same, told to turn a quarter.
    const turned = Buffer.from(SHORT, "base64");
    turned[turned.indexOf("irot") + 4] = 1;
    writeFileSync(at("turned.heic"), turned);
    expect(size(await seekable(at("turned.heic"), home))).toBe("64,1024");
    expect(size(await seekable(at("cropped.avif"), home))).toBe("64,32");
  });

  test("a HEIC whose boxes don't add up says what to do, and nothing else (#1264)", async () => {
    // No such primary item, more associations than there's room for, and the file cut short.
    for (const [name, box, skip, value] of [
      ["lost.heic", "pitm", 8, 0x7fff],
      ["long.heic", "ipma", 8, 0xffff],
    ] as const) {
      const bad = Buffer.from(SHORT, "base64");
      bad.writeUInt16BE(value, bad.indexOf(box) + skip);
      writeFileSync(at(name), bad);
    }
    writeFileSync(at("cut-off.heic"), Buffer.from(SHORT, "base64").subarray(0, 300));
    for (const name of ["lost.heic", "long.heic", "cut-off.heic"])
      await expect(seekable(at(name), at("bad-home"))).rejects.toThrow(`can't read ${name}`);
  });

  test("a HEIC of an odd size is read, and one tile of it isn't taken for it", async () => {
    // The phone's, said to be a pixel smaller each way, in its grid and in the size it gives.
    const odd = Buffer.from(PHONE, "base64");
    for (const [was, is] of [
      ["00c00080", "00bf007f"],
      ["000000c000000080", "000000bf0000007f"],
    ]) {
      const from = odd.indexOf(Buffer.from(was as string, "hex"));
      odd.set(Buffer.from(is as string, "hex"), from);
    }
    writeFileSync(at("odd.heic"), odd);
    const png = await seekable(at("odd.heic"));
    expect(["126,190", "127,191"]).toContain(size(png)); // ffmpeg rounds down to an even size
    standing(png);
    // A bigger picture than its tiles make.
    odd.set(
      Buffer.from("0000017f000000ff", "hex"),
      odd.indexOf(Buffer.from("000000bf0000007f", "hex")),
    );
    writeFileSync(at("tile.heic"), odd);
    await expect(seekable(at("tile.heic"))).rejects.toThrow("of a bigger picture");
  });

  test("`frames` gives a photo's one still, at 0", async () => {
    for (const name of ["phone.heic", "logo.avif", "still.gif"])
      for (const every of [undefined, 1]) {
        const said = await frames(at(name), every ?? 60);
        expect(said).toStartWith("[00:00] ");
        const [still = "", ...more] = said.split("\n");
        if (name === "phone.heic") {
          expect(more).toEqual([]);
          standing(still.slice(8), 14);
        } else expect(more).toEqual([expect.stringContaining("drawn mid grey")]);
        if (name === "logo.avif") onGrey(still.slice(8));
      }
    // Its sheet is that one still, grey where the photo is clear.
    const [first = ""] = (await frames(at("logo.avif"), 0.04, { sheet: true })).split("\n");
    expect(first).toContain("sheet.jpg: 1 stills from 00:00");
    near(pixel(first.split(": 1 stills")[0] ?? "", 0.25, 0.4), [128, 128, 128], 4);
    await expect(frames(at("phone.heic"), 1, { from: 2 })).rejects.toThrow("No stills from 2s");
  });

  test("a page's still of a see-through photo is grey where it's clear (#997)", async () => {
    const home = at("grey-home");
    const grade = graded(GRADE_DEFAULTS, undefined, { width: 64, tag: "s" });
    for (const by of [undefined, grade])
      onGrey((await still(home, at("logo.avif"), 0, 64, by)) ?? "");
    standing((await still(home, at("phone.heic"), 0, 128)) ?? "", 14);
  });

  test("an SVG insert or clip, and its stills, say what to do", async () => {
    writeFileSync(
      at("mark.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><rect width="64" height="48"/></svg>',
    );
    const inserts = [{ path: at("mark.svg"), from: 0, to: 1 }];
    const drawn = render(at("grey.mp4"), [{ from: 0, to: 1 }], { inserts, out: at("svg.mp4") });
    const why = await drawn.then(
      () => "",
      (e: Error) => e.message,
    );
    // Some builds of ffmpeg draw one.
    const draws = /svg/.test(
      Bun.spawnSync(["ffmpeg", "-hide_banner", "-decoders"], {
        stderr: "ignore",
      }).stdout.toString(),
    );
    if (draws) return;
    const sentence = "because it's a drawing (SVG). Save it as a PNG";
    expect(why).toContain(sentence);
    const clip = render(at("mark.svg"), [{ from: 0, to: 1 }], { out: at("clip.mp4") });
    await expect(clip).rejects.toThrow(sentence);
    await expect(frames(at("mark.svg"), 1)).rejects.toThrow(sentence);
  });

  test("a photo ffmpeg can't read says what to do", async () => {
    await expect(seekable(at("broken.heic"))).rejects.toThrow(
      "can't read broken.heic. Save it as a JPEG or a PNG",
    );
  });

  test("each has a thumbnail, and a HEIC is a colour reference", async () => {
    const home = at("home");
    standing((await still(home, at("phone.heic"), 0, 128)) ?? "", 14);
    standing((await still(home, at("phone.heic"), 1, 128)) ?? "", 14); // a photo has no later frame
    expect(await still(home, at("logo.avif"), 0, 64)).toBeDefined();
    const files = { reference: { path: at("phone.heic") }, clip: { path: at("grey.mp4") } };
    expect((await matchFiles(files)).grade).toBeDefined();
  });

  test("each stays on screen to its insert's end", async () => {
    /** 96x96 of the 320x240 video, `x` of the way across. */
    const box = (path: string, x: number) => ({
      ...{ path: at(path), from: 0, to: 2 },
      ...{ box: { x, y: 0, w: 0.3, h: 0.4 } },
    });
    const out = at("out.mp4");
    await render(at("grey.mp4"), [{ from: 0, to: 2 }], {
      inserts: [box("phone.heic", 0), box("logo.avif", 0.3), box("still.gif", 0.6)],
      out,
    });
    for (const t of [0.1, 1.5]) {
      near(pixel(out, 0.24, 0.08, t), [220, 60, 30], 16);
      near(pixel(out, 0.35, 0.2, t), [48, 48, 48], 16); // clear, so the video shows
      near(pixel(out, 0.55, 0.2, t), [200, 60, 40], 16);
      near(pixel(out, 0.75, 0.2, t), [32, 176, 0], 16);
    }
  });

  test("the library takes a HEIC and shows it, and says why it won't take a broken one or an SVG", async () => {
    const s = await setup();
    const get = (path: string) =>
      fetch(s.base + path, { headers: { authorization: `Bearer ${s.r.token}` } });
    const project = ((await (await get("/api/state")).json()) as State).projects[0];
    if (!project) throw new Error("no project");
    const library = `/api/projects/${project.id}/library`;
    writeFileSync(at("logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const sent = ["phone.heic", "broken.heic", "logo.svg"].map(at);
    const [phone, broken, svg] = (await s.call(library, { files: sent })).json.files as Imported[];
    expect(phone).toMatchObject({ kind: "pictures", name: "phone.heic" });
    expect(broken).toMatchObject({ error: expect.stringContaining("Save it as a JPEG") });
    expect(svg).toMatchObject({ error: expect.stringContaining("Save it as a PNG") });
    const pictures = join(project.dir, "assets", "pictures");
    expect(existsSync(join(pictures, "broken.heic"))).toBe(false);
    // One put there by hand, or brought in before, is still listed and draws itself.
    mkdirSync(pictures, { recursive: true });
    writeFileSync(join(pictures, "mark.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const { items } = (await (await get(library)).json()) as Library;
    const [heic, mark] = ["phone.heic", "mark.svg"].map((n) => items.find((i) => i.name === n));
    expect((await get(heic?.thumb ?? "")).headers.get("content-type")).toBe("image/jpeg");
    // No browser but Safari draws a HEIC.
    expect((await get(heic?.url ?? "")).headers.get("content-type")).toBe("image/png");
    expect(mark?.thumb).toBe(mark?.url as string);
  });
});
