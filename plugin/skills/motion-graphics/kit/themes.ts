// The kit's themes: the colours, light and fonts every piece draws with.

export type Theme = {
  /** Background gradient, top-left to bottom-right. */
  bg: [string, string];
  /** Three light sources that drift behind everything. */
  glows: [string, string, string];
  /** Whether the glows add light (dark themes) or tint (light themes). */
  dark: boolean;
  /** How strong the glows are, 0-1. */
  glow: number;
  ink: string;
  mute: string;
  accent: string;
  accent2: string;
  /** Text on an accent fill. */
  onAccent: string;
  display: string;
  serif: string;
  mono: string;
  /**
   * Where the one light comes from, in degrees: 90 is straight above, 135
   * the upper left (#275). Shadows fall away from it, rims catch it, a sweep
   * travels with it. Straight above if not given.
   */
  light?: number;
};

// Pinned fonts (#276): `models pull chrome` downloads them, so every machine draws the same.
// Then colour emoji, for an emoji in a title or a label (#276), and Noto for the scripts none of
// them has (#1305, #1319): a computer's own font differs between machines and can lack letters.
// Han takes SC's forms, as captions do when they don't know the language.
const SCRIPTS = ["Arabic", "Hebrew", "Bengali", "Devanagari", "Tamil", "Thai", "SC", "JP", "KR"];
const REST = ["Color Emoji", ...SCRIPTS.map((s) => `Sans ${s}`)]
  .map((s) => `"Noto ${s}"`)
  .join(", ");
const FACES = {
  display: `Inter, ${REST}, sans-serif`,
  serif: `"Charis SIL", ${REST}, serif`,
  mono: `"JetBrains Mono", ${REST}, monospace`,
};

export const THEMES: Record<string, Theme> = {
  // Linear / Vercel launch film: near black, violet and blue light, glassy.
  night: {
    bg: ["#05060B", "#0C0E1A"],
    glows: ["#6E56CF", "#2563EB", "#DB2777"],
    dark: true,
    glow: 0.5,
    ink: "#F5F5F7",
    mute: "rgba(245,245,247,0.62)",
    accent: "#A78BFA",
    accent2: "#60A5FA",
    onAccent: "#0B0B12",
    ...FACES,
  },
  // Shorts: black and yellow, loud, Hormozi / Varun Mayya.
  punch: {
    bg: ["#09090B", "#18181B"],
    glows: ["#FACC15", "#F97316", "#E11D48"],
    dark: true,
    glow: 0.3,
    ink: "#FFFFFF",
    mute: "rgba(255,255,255,0.7)",
    accent: "#FACC15",
    accent2: "#FB923C",
    onAccent: "#0A0A0A",
    ...FACES,
  },
  // Apple product film: soft grey studio light.
  studio: {
    bg: ["#F5F5F7", "#DCDDE3"],
    glows: ["#FFFFFF", "#C7D2FE", "#FBCFE8"],
    dark: false,
    glow: 0.75,
    ink: "#1D1D1F",
    mute: "rgba(29,29,31,0.6)",
    accent: "#0071E3",
    accent2: "#7C3AED",
    onAccent: "#FFFFFF",
    ...FACES,
  },
  // Kurzgesagt: saturated purples and cyan.
  neon: {
    bg: ["#14072E", "#3A0C5C"],
    glows: ["#FF3CAC", "#22D3EE", "#7C3AED"],
    dark: true,
    glow: 0.55,
    ink: "#FFFFFF",
    mute: "rgba(255,255,255,0.7)",
    accent: "#22D3EE",
    accent2: "#FF3CAC",
    onAccent: "#14072E",
    ...FACES,
  },
  // Johnny Harris: warm paper, red ink.
  paper: {
    bg: ["#F4EAD5", "#E6D3AE"],
    glows: ["#FFF7E6", "#F2C27B", "#E9A27A"],
    dark: false,
    glow: 0.6,
    ink: "#2B2118",
    mute: "rgba(43,33,24,0.62)",
    accent: "#C1272D",
    accent2: "#1D3557",
    onAccent: "#FFF7E6",
    ...FACES,
  },
};
