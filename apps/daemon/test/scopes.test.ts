import { expect, test } from "bun:test";
import { report, type Scopes } from "../src/inspect/scopes.ts";

const night: Scopes = {
  frames: 4,
  luma: 0.18,
  low: 0.02,
  high: 0.41,
  shadows: 0.7,
  mids: 0.25,
  highlights: 0.05,
  crushed: 0.03,
  clipped: 0,
  saturation: 0.12,
  skin: 0.2,
  skinOffset: -3.2,
};

test("scopes gives measurements with units, and a talking head's targets only when asked (#349)", () => {
  expect(report(night, "night.mp4 0.00-4.00 s")).toBe(
    [
      "night.mp4 0.00-4.00 s: 4 frames",
      "luma (0-1 of the legal range): mean 0.18, 5th to 95th percentile 0.02 to 0.41",
      "histogram (share of pixels): shadows 70.0%, mids 25.0%, highlights 5.0%",
      "crushed blacks 3.0%, clipped whites 0.0% of pixels",
      "saturation (0-1): mean 0.12",
      "skin: 20.0% of the picture, its hue 3.2° toward red of the skin-tone line",
    ].join("\n"),
  );
  const aimed = report(night, "night.mp4", true);
  expect(aimed).toContain("(aim: mean 0.40 to 0.60 for a talking head, 95th above 0.75)");
  expect(aimed).toContain("of pixels (aim: each under 1%)");
  expect(aimed).toContain("line (aim: within 5°)");
});
