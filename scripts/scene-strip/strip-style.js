// strip-style.js — the stylesheet of the scene strip and the token card, and
// how this user reads them: the text size, and the picked tags' underline. Also used by Scene Tags Settings, for its preview.

import { MODULE_ID, SETTINGS } from "../constants.js";

// ── Stylesheet ───────────────────────────────────────────────────────────────
// Loaded here, not from module.json: without it the strip is a plain block in
// the page that pushes the whole interface aside, and the server keeps serving
// an old module.json until it reads it again. The strip waits for it, and so
// does the token card, whose layout is in the same file.

const STRIP_CSS = "/modules/mist-hud/styles/scene-strip.css";
let styles = null;

export function loadStyles() {
  return styles ??= new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel  = "stylesheet";
    link.href = foundry.utils.getRoute(STRIP_CSS);
    link.onload  = resolve;
    link.onerror = () => {
      styles = null;
      link.remove();
      reject(new Error(`${STRIP_CSS} could not be loaded`));
    };
    document.head.append(link);
  });
}

// ── Text size ────────────────────────────────────────────────────────────────
// In percent of the size the styles are written in, which is the smallest. The
// GM's is the world setting; each player starts with it, until they choose
// their own (user, 2026-12-20).

export const TEXT_SIZE = Object.freeze({ min: 100, max: 200, step: 10 });

/** The setting this user's size is kept in: a GM's is everyone's first one. */
export const textSizeKey = () =>
  (game.user.isGM && game.user.can("SETTINGS_MODIFY") ? SETTINGS.SCENE_TEXT_SIZE : SETTINGS.SCENE_TEXT_SIZE_OWN);

/** This user's text size, in percent. */
export function textSize() {
  // 0: this player never chose one.
  const size = game.settings.get(MODULE_ID, textSizeKey()) || game.settings.get(MODULE_ID, SETTINGS.SCENE_TEXT_SIZE);
  return Math.clamp(size, TEXT_SIZE.min, TEXT_SIZE.max);
}

/** …as a factor, for what is measured in script. */
export const textScale = () => textSize() / 100;

// ── Handing it to the stylesheet ─────────────────────────────────────────────

/** The picked tags' and statuses' line, as --mh-ss-picked-line takes it. */
export const pickedLine = on => (on ? "underline" : "none");

/** This user's text size and underline, on the whole page. */
export function applyLook() {
  const { style } = document.documentElement;
  style.setProperty("--mh-ss-scale", textScale());
  style.setProperty("--mh-ss-picked-line", pickedLine(game.settings.get(MODULE_ID, SETTINGS.SCENE_UNDERLINE)));
}
