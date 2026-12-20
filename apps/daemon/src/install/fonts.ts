import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mockingbirdHome } from "../runtime.ts";
import type { ModelFile } from "./download.ts";
import { STYLE_FONTS } from "./style-fonts.ts";

/**
 * The fonts every page the engine renders can use, so a render looks the
 * same on every machine (#156): Inter, Charis SIL and JetBrains Mono for the
 * motion kit, Noto for scripts the system may not have, and the faces the
 * motion styles and caption presets name (#276). All SIL Open
 * Font License 1.1 (NOTICE.md), from google/fonts at one commit, checked
 * against their sha256. `models pull chrome` downloads them with Chrome.
 */
export const FONTS_COMMIT = "023eedd8780dd254e5905901473ed55e5475ee73";
const FONTS = [
  {
    dir: "inter",
    file: "Inter[opsz,wght].ttf",
    family: "Inter",
    weight: "100 900",
    style: "normal",
    sha256: "29160a80ff49ddcab2c97711247e08b1fab27a484a329ce8b813d820dc559031",
  },
  {
    dir: "inter",
    file: "Inter-Italic[opsz,wght].ttf",
    family: "Inter",
    weight: "100 900",
    style: "italic",
    sha256: "acd98e64795781b2058f07b18475e0ecee2a0fe2b42a49e2f9e37d0d6bf66ce6",
  },
  {
    dir: "charissil",
    file: "CharisSIL-Regular.ttf",
    family: "Charis SIL",
    weight: "400",
    style: "normal",
    sha256: "346337374aa347d64ee015b26d441f1970d8631914e2f3941b00e1c4761e28c5",
  },
  {
    dir: "charissil",
    file: "CharisSIL-Italic.ttf",
    family: "Charis SIL",
    weight: "400",
    style: "italic",
    sha256: "e776e2961117b39cf924c0139de01748a77b2fcb99c437b2c77bdd9401606c13",
  },
  {
    dir: "charissil",
    file: "CharisSIL-Bold.ttf",
    family: "Charis SIL",
    weight: "700",
    style: "normal",
    sha256: "68460d2b76c8f781b49f9168f2c7dc3c9f7b788a3a1b8f267c5fa6bb47d5c64d",
  },
  {
    dir: "charissil",
    file: "CharisSIL-BoldItalic.ttf",
    family: "Charis SIL",
    weight: "700",
    style: "italic",
    sha256: "acdf6dc54c0ee5e03cae3398f64133c335084cd1ecab655f2a8636c5d56acedb",
  },
  {
    dir: "jetbrainsmono",
    file: "JetBrainsMono[wght].ttf",
    family: "JetBrains Mono",
    weight: "100 900",
    style: "normal",
    sha256: "48715a42ec242c21e9f02692891e147d022299a52e48d5e413e1a942193ffeda",
  },
  {
    dir: "notosansbengali",
    file: "NotoSansBengali[wdth,wght].ttf",
    family: "Noto Sans Bengali",
    weight: "100 900",
    style: "normal",
    sha256: "dcd42978094e584a849c84a51450eeac40c8826057d566ea6d4b9627a403a05a",
  },
  {
    dir: "notosansdevanagari",
    file: "NotoSansDevanagari[wdth,wght].ttf",
    family: "Noto Sans Devanagari",
    weight: "100 900",
    style: "normal",
    sha256: "14ec4af41f27482216d1c2229f417ff9b1425e1babb014e57d1d40d03229853e",
  },
  {
    dir: "notosansarabic",
    file: "NotoSansArabic[wdth,wght].ttf",
    family: "Noto Sans Arabic",
    weight: "100 900",
    style: "normal",
    sha256: "63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e",
  },
  {
    dir: "notosanshebrew",
    file: "NotoSansHebrew[wdth,wght].ttf",
    family: "Noto Sans Hebrew",
    weight: "100 900",
    style: "normal",
    sha256: "7ef36a2c3593758cdb622e1bdef4f84523e92fbc3ccc667438dd80ff54c2de88",
  },
  {
    dir: "notosansthai",
    file: "NotoSansThai[wdth,wght].ttf",
    family: "Noto Sans Thai",
    weight: "100 900",
    style: "normal",
    sha256: "5a1c559bb539583c8a1fd99d1c5b9491e5e14478c9cd2bd0970d5c3096cc9ef8",
  },
  {
    dir: "notosanstamil",
    file: "NotoSansTamil[wdth,wght].ttf",
    family: "Noto Sans Tamil",
    weight: "100 900",
    style: "normal",
    sha256: "aa3a9b321f4b0bb2c40203ffbde9af89713227866e0e13f76e5b9eeea727cf88",
  },
  {
    dir: "notosansjp",
    file: "NotoSansJP[wght].ttf",
    family: "Noto Sans JP",
    weight: "100 900",
    style: "normal",
    sha256: "c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f",
  },
  {
    dir: "notosanssc",
    file: "NotoSansSC[wght].ttf",
    family: "Noto Sans SC",
    weight: "100 900",
    style: "normal",
    sha256: "a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da",
  },
  {
    dir: "notosanskr",
    file: "NotoSansKR[wght].ttf",
    family: "Noto Sans KR",
    weight: "100 900",
    style: "normal",
    sha256: "194018e6b2b293a7964f037b25c0249ce1418bc9ab3c971060a03aa57861e252",
  },
  ...STYLE_FONTS,
] as const;

/**
 * Colour emoji, last in every stack (#276): Noto's COLRv1 build (5 MB, OFL),
 * from googlefonts/noto-emoji since google/fonts only has the 25 MB one with
 * bitmaps too. Vector, so it stays sharp at hook sizes.
 */
export const EMOJI_COMMIT = "99701e07d3d1fe1bdbcdb14964547f0fd592966f";
const EMOJI = {
  file: "Noto-COLRv1.ttf",
  family: "Noto Color Emoji",
  weight: "1 1000",
  style: "normal",
  sha256: "b8e25ea68db82f9e4d0aee921f4420be2be39887bd5c893a2ad98710531f9d0c",
  url: `https://raw.githubusercontent.com/googlefonts/noto-emoji/${EMOJI_COMMIT}/2D/fonts/Noto-COLRv1.ttf`,
} as const;

/** The pinned fonts as downloads: about 57 MB, most of it Chinese, Japanese and Korean. */
export const FONT_FILES: ModelFile[] = [
  ...FONTS.map((f) => ({
    name: f.family,
    file: f.file,
    url: `https://raw.githubusercontent.com/google/fonts/${FONTS_COMMIT}/ofl/${f.dir}/${encodeURIComponent(f.file)}`,
    sha256: f.sha256,
  })),
  { name: EMOJI.family, file: EMOJI.file, url: EMOJI.url, sha256: EMOJI.sha256 },
];

/**
 * Each family's licence, which names its copyright holders: OFL 1.1 asks
 * for the copyright notice and the licence text with every copy (OFL FAQ
 * 1.20). `models pull chrome` puts them in `fonts/licences/`, one per family.
 */
const LICENCE_SHA256: Record<string, string> = {
  anton: "ee67e6ee22790b7929f1a3769ca2801d565c64b5a9096942c1adf5596de9c9e4",
  archivoblack: "3173acd82f8c6159b5b1037b539fcbd4edff68e65c2ea8b9412b5a5ca97b08ff",
  arvo: "359671bf16c00cae69cb66d041296b2adc7a4becd73a463cb8c5e101d97c7986",
  bangers: "630dd5a307c0657b094d324e069b390edf90182fe5003639e06c02a0e5769af7",
  bebasneue: "72082f6cb4d04be2ecf7cc7d9e1e7d73787f0af8a5a278a47cade70c16b78341",
  caveat: "1f9d81d094273d82f3898a1ee8b598a717d050ecbf5ff7bede105b704880157b",
  charissil: "0acda775b4dedaf980821f590206a692779ee495170018ee2b9caf1c50fc136a",
  comicneue: "7c38a22e5878e60fe423360553e63dd7be23d29f1f60336034935dbfc96e8320",
  cormorantgaramond: "60700d351cac4650c51f3f9db318d2a420f8b45052dba2715eb5fec41f0f6956",
  courierprime: "9a755af092b494944c99f471be6fddd19b006a448fefdc4717e4ee0aa09a97b0",
  fraunces: "bdf4c22802eaf804f998195871c6b8938aac2ac14b2d78a8bd66a6f1eced833b",
  inter: "5b9321a4298cfeb6b34354164a1c3afc3db114569984c502b9b35d988fd58c57",
  jetbrainsmono: "b2fe5e8987594e9ffd1d2ca52a2f5d73eb8335243893c5d6254b5ad69269591d",
  kalam: "f62ef357d3a1c3d27edd35a6e1ba350e8a8d13499797964eeadefbf0b3b15d1f",
  montserrat: "8b7141c03fa4f8d44e6345d5d4931709290f0f67875e452e95ac1fd3a027802e",
  notosansarabic: "07fc70bfeb985cc1a87a8587d0a0c80bab11c86c9dc3fd95b6f0cb332f983e96",
  notosansbengali: "754f0e221aa7d5a915489f3bf1f20fe53ddc35ab2834a4d91656d78f9622de70",
  notosansdevanagari: "a216f6f8d85c7228093e0ee5e258d9d377e6671f68acb4db1930b29583d0f331",
  notosanshebrew: "9b9fe028b5ba74d231659a1bbaf0ed09b11e759d1ca6a070999e16d151616b47",
  notosansjp: "1c05c68c34f9708415aada51f17e1b0092d2cea709bf4a94cd38114f9e73d7d9",
  notosanskr: "1c05c68c34f9708415aada51f17e1b0092d2cea709bf4a94cd38114f9e73d7d9",
  notosanssc: "1c05c68c34f9708415aada51f17e1b0092d2cea709bf4a94cd38114f9e73d7d9",
  notosanstamil: "f8ff8ce7d0a81bf8d5e121c635ef027250c531f2fd37d5988b8dd6e45f19d7f1",
  notosansthai: "2e98fd23a52d253db8612cd5942c8f2ff4111b21d2367050fdca91d8ccc374a0",
  nunito: "580df76c95a1ec5ab878ceb25bb3d85c6a076804e9c970c8c6972aea775fdf65",
  oswald: "0fd731a904b729a4e02eaf5e8ebd06783edd9abe400e8882760160230675b652",
  playfairdisplay: "566be814f8e96e93dfa16101331557eb6b5467e9e03f627c0910fe93ca12300e",
  silkscreen: "86c5e9c9382cdcc5948704fdfe60f2aa164a719746931219a42736ecd9cefbd3",
  spacegrotesk: "564ce565c371c5e5bbf286006565a7c9aa55a9f56e7ca58d56e05d649dd61a72",
  spacemono: "8e4ee42b2553e1e01504e61cb0d46d148cd8c9e5eacaa3622a7df2d4f2955b9f",
  vt323: "27d9af34210253e7ca1251fbace86c6f65b40031d6ce1a75493a1b2093631298",
};
export const FONT_LICENCES: ModelFile[] = [
  ...Object.entries(LICENCE_SHA256).map(([dir, sha256]) => ({
    name: `${dir} licence`,
    file: `${dir}.txt`,
    url: `https://raw.githubusercontent.com/google/fonts/${FONTS_COMMIT}/ofl/${dir}/OFL.txt`,
    sha256,
  })),
  {
    name: "Noto Color Emoji licence",
    file: "notocoloremoji.txt",
    url: `https://raw.githubusercontent.com/googlefonts/noto-emoji/${EMOJI_COMMIT}/2D/fonts/LICENSE`,
    sha256: "6a73f9541c2de74158c0e7cf6b0a58ef774f5a780bf191f2d7ec9cc53efe2bf2",
  },
];

export type FontFaceFile = { family: string; url: string; weight: string; style: string };

/** The pinned fonts that aren't downloaded yet, by family. */
export function missingFonts(home = mockingbirdHome()): string[] {
  return FONT_FILES.filter((f) => !existsSync(join(home, "fonts", f.file))).map((f) => f.name);
}

/**
 * The pinned fonts that are downloaded, and the user's own, as file URLs for
 * pages to load. A user font is any font file in `fonts/user/`, used by its
 * file name: `Brand Sans.ttf` is the family "Brand Sans", `Brand Sans
 * Italic.otf` its italic (#276). As many as you like, free.
 */
export function fontFaces(home = mockingbirdHome()): FontFaceFile[] {
  const dir = join(home, "fonts");
  const pinned = [...FONTS, EMOJI]
    .filter((f) => existsSync(join(dir, f.file)))
    .map((f) => ({
      family: f.family,
      url: pathToFileURL(join(dir, f.file)).href,
      weight: f.weight,
      style: f.style,
    }));
  return [...pinned, ...userFonts(join(dir, "user"))];
}

/** The font files in `dir`, each a family named after its file. */
export function userFonts(dir: string): FontFaceFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.(ttf|otf|woff2?)$/i.test(f))
    .sort()
    .map((f) => {
      const name = f.replace(/\.[^.]+$/, "");
      const italic = / italic$/i.test(name);
      return {
        family: italic ? name.replace(/ italic$/i, "") : name,
        url: pathToFileURL(join(dir, f)).href,
        weight: "1 1000",
        style: italic ? "italic" : "normal",
      };
    });
}
