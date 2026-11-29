// foundry-ring.js — Foundry's dynamic token ring and the token maker's frame
// band (docs/portrait-framing-plan.md § 3).
//
// Foundry draws its dynamic ring under the token art, sized to the token's
// image: the core steel ring covers about 70–80% of the image's width, the
// bronze one 67–82%. A token-maker token crops its art at CROP (80%), so the
// art would hide the ring. When the token's ring is on, the saved token is
// drawn inner / CROP times smaller, so the crop circle lands on the ring's
// inner edge: the ring shows in the frame band, and only the painted pop-out
// covers it (user, after phase 2). Foundry's own subject scale can't do it:
// below 1 it pads the art inside the mesh and the pop-out no longer shows
// over the ring.
//
// The ring's band is measured from the active ring style's spritesheet (the
// frame for 1-grid tokens), so a custom ring style works too.

import { MODULE_ID } from "./constants.js";

/** Alpha above this is the ring. */
const RING_ALPHA = 40;

/** Measured bands, per spritesheet and frame (a promise each). */
const bands = new Map();

/**
 * The active ring style's band for tokens of `size` grid units, as parts of
 * the token image's width, or null when it can't be measured.
 * @returns {Promise<{inner: number, outer: number}|null>}
 */
export async function coreRingBand(size = 1) {
  let sheet;
  try {
    sheet = CONFIG.Token?.ring?.spritesheet;
  } catch {
    return null;
  }
  if (!sheet) return null;
  const key = `${sheet}|${size}`;
  if (!bands.has(key)) {
    bands.set(key, measureRing(sheet, size).catch(err => {
      console.debug(`${MODULE_ID} | can't measure the token ring ${key}`, err);
      return null;
    }));
  }
  return bands.get(key);
}

/**
 * Read the ring frame for `size` (the one whose gridTarget is closest, as
 * Foundry picks it) along its middle row: where the ring starts and ends.
 */
export async function measureRing(sheet, size = 1) {
  const base = new URL(foundry.utils.getRoute(sheet), window.location.origin);
  const json = await (await fetch(base)).json();
  const rings = Object.entries(json.frames ?? {}).filter(([name]) => !/-bkg|-msk/.test(name));
  if (!rings.length || !json.meta?.image) return null;
  const distance = ([, f]) => Math.abs((f.gridTarget ?? 1) - size);
  const [, { frame }] = rings.reduce((best, entry) => (distance(entry) < distance(best) ? entry : best));
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = new URL(json.meta.image, base).href;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = frame.w;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, frame.x, frame.y + Math.floor(frame.h / 2), frame.w, 1, 0, 0, frame.w, 1);
  const px = ctx.getImageData(0, 0, frame.w, 1).data;
  const w = frame.w;
  let outer = 0;
  while (outer < w / 2 && px[outer * 4 + 3] <= RING_ALPHA) outer++;
  let inner = outer;
  while (inner < w / 2 && px[inner * 4 + 3] > RING_ALPHA) inner++;
  if (outer >= w / 2 || inner >= w / 2) return null;
  return { inner: (w - 2 * inner) / w, outer: (w - 2 * outer) / w };
}
