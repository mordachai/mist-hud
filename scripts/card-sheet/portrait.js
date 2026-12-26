// portrait.js — the card sheet's portrait at its left, and the sheet cards'
// tilt (docs/fixes-and-improvements.md, phase 4).
//
// Portrait: the header bar's Portrait button cycles Hide / Portrait (256 ×
// 256) / Hero Shot (340 wide × 500 tall), per actor in the client UI state
// (ui-state.js). The sizes are those of the reference card (204 px wide):
// the portrait scales with the cards when the window does. The Hero Shot can
// be masked (client setting): a luminance mask image from
// ui/card-sheet/portrait-masks/, used only once it is known to load (a
// missing mask image would hide the whole portrait).
//
// Framing (docs/portrait-framing-plan.md § 2, phase 4): the Portrait and the
// Hero Shot show the actor's shared framing (portrait-frame.js), top centre
// by default; in edit mode the portrait tools sit on the frame (card-sheet.js
// wires them, portrait-tools.js holds the actions). While framing a masked
// Hero Shot, the mask is lifted and its hidden areas are tinted red
// (--mh-cs-mask, card-sheet.css).
//
// Tilt: every sheet card gets an angle in −2°…+2° from its id, so it keeps
// the same angle across renders and reloads (client setting to turn it off).

import { MODULE_ID, SETTINGS, getActiveSystem, portraitMaskKey } from "../constants.js";
import { PORTRAIT_MODES, portraitMode } from "./ui-state.js";
import { htmlToText } from "./card-sheet-context.js";

/** The reference card's width (px), at which the portrait has its nominal size. */
export const REF_CARD_W = 204;

/**
 * Each mode's column at the left of the layers: its width in card widths and
 * the gap to the layers (px). Mirrors --mh-cs-portrait-k / -gap in card-sheet.css.
 */
export const PORTRAIT_COLUMN = {
  hide:     { k: 0,                gap: 0 },
  portrait: { k: 256 / REF_CARD_W, gap: 12 },
  hero:     { k: 340 / REF_CARD_W, gap: 12 },
};

const LABELS = { hide: "portraitHide", portrait: "portraitPortrait", hero: "portraitHero" };

const MASK_DIR = "modules/mist-hud/ui/card-sheet/portrait-masks";

/** The framing defaults of the Portrait and the Hero Shot: top centre, at cover size (plan § 2.1). */
export const PORTRAIT_FRAME = Object.freeze({ x: 50, y: 0, z: 1 });

/** The next mode the Portrait button goes to. */
export function nextPortraitMode(mode) {
  return PORTRAIT_MODES[(PORTRAIT_MODES.indexOf(mode) + 1) % PORTRAIT_MODES.length];
}

/**
 * What the Portrait button and the portrait part show for this actor.
 * @param {Actor}   actor
 * @param {boolean} [pick]  edit mode: the button picks the portrait image instead of cycling
 */
export function portraitContext(actor, pick = false) {
  const mode = portraitMode(actor);
  const label = m => game.i18n.localize(`MistHUD.cardSheet.${LABELS[m]}`);
  return {
    mode,
    pick,
    shown:   mode !== "hide",
    img:     actor.img,
    name:    actor.name,
    tooltip: pick
      ? game.i18n.localize("MistHUD.cardSheet.portraitPick")
      : game.i18n.format("MistHUD.cardSheet.portraitButton", { mode: label(mode), next: label(nextPortraitMode(mode)) }),
  };
}

/**
 * The biography under the name (phase 6, Legend and City of Mist): the
 * actor's system.biography, enriched; in edit mode (owner) the core editor.
 * @param {Actor}   actor
 * @param {boolean} edit  edit mode and this user owns the actor
 */
export async function portraitBiography(actor, edit = false) {
  const raw = actor?.system?.biography ?? "";
  const TextEditor = foundry.applications.ux.TextEditor.implementation;
  const html = raw ? await TextEditor.enrichHTML(raw, { secrets: actor.isOwner, relativeTo: actor }) : "";
  return { text: edit ? htmlToText(raw) : "", html, edit, shown: edit || !!html.trim() };
}

// ── Hero Shot mask ───────────────────────────────────────────────────────────

/** url → Promise<boolean>: whether the mask image loads (checked once per url). */
const maskChecks = new Map();

function maskLoads(url) {
  if (!maskChecks.has(url)) {
    maskChecks.set(url, new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0);
      img.onerror = () => resolve(false);
      img.src = url;
    }));
  }
  return maskChecks.get(url);
}

/** Forget which masks load (the setting changed: the user may have swapped the files). */
export function clearMaskChecks() {
  maskChecks.clear();
}

function maskSetting() {
  try { return game.settings.get(MODULE_ID, portraitMaskKey()) ?? "none"; }
  catch { return "none"; }
}

/** The framing picker uses the same choices as the per-game settings form. */
export function portraitMaskPicker() {
  const choices = game.settings.settings.get(`${MODULE_ID}.${portraitMaskKey()}`)?.choices;
  return choices ? { choices, selected: maskSetting() } : null;
}

export async function setPortraitMask(value) {
  if (!Object.hasOwn(portraitMaskPicker()?.choices ?? {}, value) || value === maskSetting()) return;
  await game.settings.set(MODULE_ID, portraitMaskKey(), value);
}

/**
 * Mask the Hero Shot's frame with the chosen mask image, once it is known to
 * load; otherwise (no mask, a missing or broken file, another mode) the
 * portrait shows unmasked.
 * @param {HTMLElement} root  the sheet's element
 */
export async function applyPortraitMask(root) {
  const frame = root?.querySelector(".mh-cs-portrait-frame");
  if (!frame) return;
  frame.classList.remove("mh-cs-masked");
  frame.style.removeProperty("mask-image");
  frame.style.removeProperty("--mh-cs-mask");
  const mask = maskSetting();
  const picker = root.querySelector(".mh-cs-mask-select");
  if (picker && picker.value !== mask) picker.value = mask;
  if (!frame.closest(".mh-cs-portrait-hero") || !mask || mask === "none") return;
  const url = `${MASK_DIR}/${mask}.webp`;
  if (!(await maskLoads(url)) || !frame.isConnected || maskSetting() !== mask) return;
  frame.style.maskImage = `url("${url}")`;
  // The mask's preview while framing (the mask itself is lifted then). A
  // url in a custom property resolves against the stylesheet using it: absolute.
  frame.style.setProperty("--mh-cs-mask", `url("${new URL(url, document.baseURI).href}")`);
  frame.classList.add("mh-cs-masked");
}

// ── Card tilt ───────────────────────────────────────────────────────────────

/** Whether the sheet cards are tilted (client setting). */
export function tiltOn() {
  try { return game.settings.get(MODULE_ID, SETTINGS.CARD_SHEET_TILT) !== false; }
  catch { return true; }
}

/** A Sheet Settings switch that defaults to on. */
function lookOn(key) {
  try { return game.settings.get(MODULE_ID, key) !== false; }
  catch { return true; }
}

/**
 * The sheet's look switches as data attributes on the window (the CSS keys
 * on them): the tilt, the tag line tints (2026-11-19, approved): a band
 * of the card's theme colour behind each tag line, in alternating shades,
 * and the header bar's position (data-bar="top" | "bottom").
 * @param {HTMLElement} el  the sheet's window (or its frame, before the first paint)
 */
export function applyLookFlags(el) {
  if (!el) return;
  el.dataset.tilt    = tiltOn() ? "on" : "off";
  el.dataset.tints   = lookOn(SETTINGS.CARD_SHEET_TAG_TINTS) ? "on" : "off";
  el.dataset.bar     = barPosition();
}

/** Where the sheet's header bar sits: "top" (default) or "bottom" (client setting). */
export function barPosition() {
  try { return game.settings.get(MODULE_ID, SETTINGS.CARD_SHEET_BAR_POSITION) === "bottom" ? "bottom" : "top"; }
  catch { return "top"; }
}

/** A card's angle in degrees, −2…+2, always the same for the same id (FNV-1a hash). */
export function cardTilt(id) {
  return Math.round((hashOf(id) % 401) - 200) / 100;
}

/** FNV-1a hash of a text, as an unsigned 32-bit number. */
function hashOf(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Give every sheet card under root its angle (--mh-cs-tilt; the CSS uses it while data-tilt="on"). */
export function applyCardTilts(root) {
  for (const card of root?.querySelectorAll(".mh-cs-layer .mh-cs-card[data-card-id]") ?? []) {
    card.style.setProperty("--mh-cs-tilt", `${cardTilt(card.dataset.cardId)}deg`);
  }
}

// ── Decorations (Legend; user, 2026-12-25) ──────────────────────────────────
// Which piece a card has. The art, places, sizes and rotations are all in
// card-sheet-litm.css ("DECORATIONS"). High pieces sit over the tracks'
// circles, low ones under them.
const DECOR_HIGH = ["garland", "peony", "sprig"];
const DECOR_LOW = ["acorns", "leaves"];

/**
 * Give every sheet card under root its decoration: high and low ones in
 * turn, so a row never lines up, each group shuffled by the actor's id, so a
 * hero always has the same ones and no two cards side by side share a piece.
 * The Hero card has its own two, beside the name.
 * @param {HTMLElement} root
 * @param {string} seed  the actor's id
 */
export function applyCardDecor(root, seed) {
  if (getActiveSystem() !== "legend") return;
  const shuffled = (group) => [...group]
    .sort((a, b) => hashOf(`${a}.${seed}`) - hashOf(`${b}.${seed}`));
  const groups = [shuffled(DECOR_HIGH), shuffled(DECOR_LOW)];
  if (hashOf(seed) & 16) groups.reverse();
  for (const [layer, first] of [[".mh-cs-layer1", 0], [".mh-cs-layer2", 3]]) {
    root?.querySelectorAll(`${layer} .mh-cs-card[data-card-id]`).forEach((card, n) => {
      if (card.classList.contains("mh-cs-character-card")) {
        card.dataset.decor = "hero";
        const inner = card.querySelector(".mh-cs-card-inner");
        if (inner && !inner.querySelector(".mh-cs-decor-right")) {
          const right = document.createElement("span");
          right.className = "mh-cs-decor-right";
          right.setAttribute("aria-hidden", "true");
          inner.append(right);
        }
        return;
      }
      const i = first + n;
      const group = groups[i % 2];
      const name = group[Math.floor(i / 2) % group.length];
      const roll = hashOf(`${seed}.${i}`);
      card.dataset.decor = name;
      card.style.setProperty("--mh-cs-decor-roll", String((roll % 101) / 100));
      card.style.setProperty("--mh-cs-decor-flip", roll & 1024 ? "-1" : "1");
    });
  }
}
