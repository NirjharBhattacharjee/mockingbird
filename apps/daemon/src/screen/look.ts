import type { ScreenDefaults } from "@mockingbird/motion";

/** What screen_render draws with when a request leaves it out: the look it has always had. */
export const SCREEN_DEFAULTS: ScreenDefaults = {
  easing: "smooth",
  size: 32,
  radius: 18,
  look: {
    background: "#111111",
    accent: "#ff397f",
    mask: "#000000",
    text: "#ffffff",
    pill: "rgba(0,0,0,0.8)",
    shade: "rgba(0,0,0,0.65)",
    font: "Inter",
  },
};
