// Every explainer style, by id. Written by `bun run styles` from the files in
// this folder; don't edit by hand.
import { fitted } from "./letters/fit.ts";
import { ordered } from "./letters/order.ts";
import type { Look, Style } from "./look.ts";
import artDeco from "./art-deco.ts";
import asciiRender from "./ascii-render.ts";
import ballpointNotebook from "./ballpoint-notebook.ts";
import bauhaus from "./bauhaus.ts";
import blueprint from "./blueprint.ts";
import botanicalPlate from "./botanical-plate.ts";
import chalkboard from "./chalkboard.ts";
import claymation from "./claymation.ts";
import collageZine from "./collage-zine.ts";
import comic from "./comic.ts";
import constructivist from "./constructivist.ts";
import cosmic from "./cosmic.ts";
import crossStitch from "./cross-stitch.ts";
import crtTerminal from "./crt-terminal.ts";
import cutPaper from "./cut-paper.ts";
import deepSea from "./deep-sea.ts";
import editorialChart from "./editorial-chart.ts";
import editorialCollage from "./editorial-collage.ts";
import etchSketch from "./etch-sketch.ts";
import feltQuilt from "./felt-quilt.ts";
import filmNoir from "./film-noir.ts";
import flatSpace from "./flat-space.ts";
import flowField from "./flow-field.ts";
import gameboy from "./gameboy.ts";
import glassmorphism from "./glassmorphism.ts";
import gouachePoster from "./gouache-poster.ts";
import holographicFoil from "./holographic-foil.ts";
import illuminated from "./illuminated.ts";
import impastoOil from "./impasto-oil.ts";
import isometric from "./isometric.ts";
import isotype from "./isotype.ts";
import kawaii from "./kawaii.ts";
import kineticType from "./kinetic-type.ts";
import letterpress from "./letterpress.ts";
import lightPainting from "./light-painting.ts";
import linocut from "./linocut.ts";
import lowPoly from "./low-poly.ts";
import mac1bit from "./mac-1bit.ts";
import mangaPanel from "./manga-panel.ts";
import mathAnim from "./math-anim.ts";
import memphis from "./memphis.ts";
import mosaic from "./mosaic.ts";
import msPaint from "./ms-paint.ts";
import napkinSketch from "./napkin-sketch.ts";
import neonSign from "./neon-sign.ts";
import newsprint from "./newsprint.ts";
import opArt from "./op-art.ts";
import origami from "./origami.ts";
import oscilloscope from "./oscilloscope.ts";
import paperMarbling from "./paper-marbling.ts";
import papercraft from "./papercraft.ts";
import patentDrawing from "./patent-drawing.ts";
import pixel16bit from "./pixel-16bit.ts";
import pointillism from "./pointillism.ts";
import productLaunch from "./product-launch.ts";
import psychedelic from "./psychedelic.ts";
import ridgeline from "./ridgeline.ts";
import risograph from "./risograph.ts";
import screenprintGrid from "./screenprint-grid.ts";
import shadowPuppet from "./shadow-puppet.ts";
import sketchbookPencil from "./sketchbook-pencil.ts";
import soft3d from "./soft-3d.ts";
import spirograph from "./spirograph.ts";
import stainedGlass from "./stained-glass.ts";
import stickyNotes from "./sticky-notes.ts";
import stringArt from "./string-art.ts";
import sumiE from "./sumi-e.ts";
import swissGrid from "./swiss-grid.ts";
import synthwave from "./synthwave.ts";
import tarotCard from "./tarot-card.ts";
import techGlow from "./tech-glow.ts";
import teletext from "./teletext.ts";
import thermalCamera from "./thermal-camera.ts";
import topographic from "./topographic.ts";
import transitMap from "./transit-map.ts";
import truchet from "./truchet.ts";
import ukiyoE from "./ukiyo-e.ts";
import vaporwave from "./vaporwave.ts";
import vectorArcade from "./vector-arcade.ts";
import voxel from "./voxel.ts";
import watercolor from "./watercolor.ts";
import whiteboard from "./whiteboard.ts";
import win95 from "./win95.ts";
import wireframeTerrain from "./wireframe-terrain.ts";
import xRay from "./x-ray.ts";
import y2kChrome from "./y2k-chrome.ts";

export type { Look, Style };
// The shared helpers, so a look written for one video (guide("look")) can import them from "STYLES".
export * from "./look.ts";
/**
 * Each style's typography roles (#276): its title and body fonts, its ink,
 * accent and background, read from what it draws by
 * `bun scripts/style-roles.ts`. A look's titles, lower thirds and captions
 * take them together.
 */
export { default as ROLES } from "./roles.json";
export const STYLES: Record<string, Style> = {
  "art-deco": ordered(artDeco),
  "ascii-render": ordered(asciiRender),
  "ballpoint-notebook": ordered(ballpointNotebook),
  "bauhaus": ordered(bauhaus),
  "blueprint": ordered(blueprint),
  "botanical-plate": ordered(botanicalPlate),
  "chalkboard": ordered(chalkboard),
  "claymation": ordered(claymation),
  "collage-zine": ordered(collageZine),
  "comic": ordered(comic),
  "constructivist": ordered(constructivist),
  "cosmic": ordered(cosmic),
  "cross-stitch": ordered(crossStitch),
  "crt-terminal": ordered(crtTerminal),
  "cut-paper": ordered(cutPaper),
  "deep-sea": ordered(deepSea),
  "editorial-chart": ordered(editorialChart),
  "editorial-collage": ordered(editorialCollage),
  "etch-sketch": ordered(etchSketch),
  "felt-quilt": ordered(feltQuilt),
  "film-noir": ordered(filmNoir),
  "flat-space": ordered(flatSpace),
  "flow-field": ordered(flowField),
  "gameboy": ordered(gameboy),
  "glassmorphism": ordered(glassmorphism),
  "gouache-poster": ordered(gouachePoster),
  "holographic-foil": ordered(holographicFoil),
  "illuminated": ordered(illuminated),
  "impasto-oil": ordered(impastoOil),
  "isometric": ordered(isometric),
  "isotype": ordered(isotype),
  "kawaii": ordered(kawaii),
  "kinetic-type": ordered(kineticType),
  "letterpress": ordered(letterpress),
  "light-painting": ordered(lightPainting),
  "linocut": ordered(linocut),
  "low-poly": ordered(lowPoly),
  "mac-1bit": ordered(mac1bit),
  "manga-panel": ordered(mangaPanel),
  "math-anim": ordered(mathAnim),
  "memphis": ordered(memphis),
  "mosaic": ordered(mosaic),
  "ms-paint": ordered(msPaint),
  "napkin-sketch": ordered(napkinSketch),
  "neon-sign": ordered(neonSign),
  "newsprint": ordered(newsprint),
  "op-art": ordered(opArt),
  "origami": ordered(origami),
  "oscilloscope": ordered(oscilloscope),
  "paper-marbling": ordered(paperMarbling),
  "papercraft": ordered(papercraft),
  "patent-drawing": ordered(patentDrawing),
  "pixel-16bit": ordered(pixel16bit),
  "pointillism": ordered(pointillism),
  "product-launch": ordered(productLaunch),
  "psychedelic": ordered(psychedelic),
  "ridgeline": ordered(ridgeline),
  "risograph": ordered(risograph),
  "screenprint-grid": ordered(screenprintGrid),
  "shadow-puppet": ordered(shadowPuppet),
  "sketchbook-pencil": ordered(sketchbookPencil),
  "soft-3d": ordered(soft3d),
  "spirograph": ordered(spirograph),
  "stained-glass": ordered(stainedGlass),
  "sticky-notes": ordered(stickyNotes),
  "string-art": ordered(stringArt),
  "sumi-e": ordered(sumiE),
  "swiss-grid": ordered(swissGrid),
  "synthwave": ordered(synthwave),
  "tarot-card": ordered(tarotCard),
  "tech-glow": ordered(techGlow),
  "teletext": ordered(teletext),
  "thermal-camera": ordered(thermalCamera),
  "topographic": ordered(topographic),
  "transit-map": ordered(transitMap),
  "truchet": ordered(truchet),
  "ukiyo-e": ordered(ukiyoE),
  "vaporwave": ordered(vaporwave),
  "vector-arcade": ordered(vectorArcade),
  "voxel": ordered(voxel),
  "watercolor": ordered(watercolor),
  "whiteboard": ordered(whiteboard),
  "win95": ordered(win95),
  "wireframe-terrain": ordered(wireframeTerrain),
  "x-ray": ordered(xRay),
  "y2k-chrome": ordered(y2kChrome),
};

/** The Look for `id` this frame: style("whiteboard", ctx, t, m).title("How AI learns"). */
export function style(id: string, ctx: any, t: number, m: any): Look {
  const s = STYLES[id];
  if (!s) throw new Error(`No style "${id}". Styles: ${Object.keys(STYLES).join(", ")}`);
  return fitted(s, s.make(ctx, t, m), t, m);
}
