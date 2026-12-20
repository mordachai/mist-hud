// strip-place.js — where the scene strip goes (plan § 7): along the top, at
// the left or right edge, or floating. Everything is measured from Foundry's
// interface as it stands, so the strip follows when that opens or folds, and
// covers none of it. The strip's state and its dragging are in scene-strip.js.
//
// A "spot" is { place: "top" | "side" | "float", edge: "left" | "right", x, y };
// x and y are the floating panel's, edge the side strip's.

import { textScale } from "./strip-style.js";

export const PLACES = Object.freeze({ TOP: "top", SIDE: "side", FLOAT: "float" });

const GAP = 12;    // px, to the interface
const TOP = 14;    // px, from the top of the window
/** The greatest sizes, at the smallest text size (scene-strip.css has the widths, too). */
const SIZES = {
  top:   { height: 204 },
  side:  { width: 192 },
  float: { width: 404, height: 434 },
};
/** …and at this user's. */
const sizeOf = (place, side) => Math.round(SIZES[place][side] * textScale());
const MIN_HEIGHT = 74;
/** The side strip stands beside the scene list when that leaves it less than this. */
const MIN_SIDE   = 220;

/** A floating panel's grip, for what of it is under the pointer (scene-strip.css). */
const GRIP = 12;

// ── Measuring ────────────────────────────────────────────────────────────────

/** An element's box, or null when it isn't drawn. */
function boxOf(target) {
  const el  = typeof target === "string" ? document.getElementById(target) : target;
  const box = el?.getBoundingClientRect();
  return box?.width && box.height ? box : null;
}

/** The box around several; null when none is drawn. */
function around(targets) {
  const boxes = [...targets].map(boxOf).filter(Boolean);
  if (!boxes.length) return null;
  return {
    left:   Math.min(...boxes.map(b => b.left)),
    top:    Math.min(...boxes.map(b => b.top)),
    right:  Math.max(...boxes.map(b => b.right)),
    bottom: Math.max(...boxes.map(b => b.bottom)),
  };
}

const all = selector => document.querySelectorAll(selector);

/** The inner edges of the scene controls and of the sidebar. */
function edges() {
  return {
    left:  Math.max(boxOf("ui-left-column-1")?.right ?? 0, around(all("#scene-controls li"))?.right ?? 0),
    right: boxOf("sidebar")?.left || window.innerWidth,
  };
}

/** The scenes listed in the navigation; its own box is the window's full height. */
function navigation({ unfolded = true } = {}) {
  const open = unfolded && document.getElementById("scene-navigation")?.classList.contains("expanded");
  return around(all(`#scene-navigation :is(#scene-navigation-viewed, #scene-navigation-active${
    open ? ", #scene-navigation-inactive" : ""}) .scene, #scene-navigation-expand`));
}

/** Where what stands at the bottom of the screen begins, between two sides: the hotbar, the players and the chat's input. */
function floorBetween(left, right) {
  const tops = ["hotbar", "players-active", "chat-message"].map(boxOf)
    .concat(document.getElementById("players")?.classList.contains("expanded") ? boxOf("players-inactive") : null)
    .filter(box => box && box.left < right && box.right > left)
    .map(box => box.top);
  return Math.min(window.innerHeight, ...tops) - GAP;
}

// ── Placing ──────────────────────────────────────────────────────────────────

/** The top strip: between the scene navigation and the sidebar. */
function topBox() {
  const left  = Math.max(boxOf("scene-navigation")?.right ?? 0, navigation()?.right ?? 0, edges().left) + GAP;
  const right = edges().right - GAP;
  return {
    left, top: TOP,
    maxWidth:  Math.max(0, right - left),
    maxHeight: Math.min(sizeOf("top", "height"), floorBetween(left, right) - TOP),
  };
}

/** A side strip: beside the scene controls, under the scene list; or beside the sidebar. */
function sideBox(edge) {
  const width = sizeOf("side", "width");
  const { left, right } = edges();
  const at = (x, top) => ({ left: x, top, maxWidth: width, maxHeight: floorBetween(x, x + width) - top });
  if (edge === "right") return at(right - GAP - width, TOP);
  const nav = navigation();
  if (!nav) return at(left + GAP, TOP);
  const under = at(left + GAP, nav.bottom + GAP);
  return under.maxHeight < MIN_SIDE ? at(nav.right + GAP, TOP) : under;
}

/** The floating panel, where it was left; moved as far as it takes to show it whole. */
function floatBox({ x, y }, height) {
  const { left, right } = edges();
  const maxHeight = sizeOf("float", "height");
  const maxWidth = Math.min(sizeOf("float", "width"), right - left - 2 * GAP);
  const at    = Math.max(left + GAP, Math.min(x ?? Infinity, right - GAP - maxWidth));
  const nav   = navigation({ unfolded: false });
  const ceil  = nav && at < nav.right && at + maxWidth > nav.left ? nav.bottom + GAP : TOP;
  const floor = floorBetween(at, at + maxWidth);
  const top   = Math.max(ceil, Math.min(y ?? ceil, floor - Math.min(height, maxHeight)));
  return { left: at, top, maxWidth, maxHeight: Math.min(maxHeight, floor - top) };
}

/**
 * Put the strip at its spot.
 * @param {HTMLElement} el
 * @param {object} spot
 */
export function placeStrip(el, spot) {
  el.dataset.place = spot.place;
  el.dataset.edge  = spot.edge ?? "";
  // At a side, tooltips open away from the edge, not over the next row.
  if (spot.place === PLACES.SIDE) el.dataset.tooltipDirection = spot.edge === "left" ? "RIGHT" : "LEFT";
  else delete el.dataset.tooltipDirection;
  // What it would take with nothing scrolled away.
  const body   = el.querySelector(".mh-ss-body");
  const height = body ? el.offsetHeight - body.offsetHeight + body.scrollHeight : 0;
  const box = spot.place === PLACES.SIDE ? sideBox(spot.edge)
    : spot.place === PLACES.FLOAT ? floatBox(spot, height)
    : topBox();
  for (const key of ["left", "top", "maxWidth"]) el.style[key] = `${Math.round(box[key])}px`;
  el.style.maxHeight = `${Math.max(MIN_HEIGHT, Math.floor(box.maxHeight))}px`;
  clearCards(el, spot);
}

// ── The chat's cards ─────────────────────────────────────────────────────────

/**
 * With the sidebar folded, new chat cards show beside it, where a docked strip
 * stands. They make way: beside a side strip, below a top one. A panel the
 * user put there stays over them.
 */
function clearCards(el, { place }) {
  const cards = document.getElementById("chat-notifications");
  const area  = place !== PLACES.FLOAT && boxOf(cards);
  const strip = area && boxOf(el);
  if (!strip || strip.left >= area.right || strip.right <= area.left) return releaseCards();
  const scale = area.width / cards.offsetWidth;   // Foundry's interface scale
  const side  = place === PLACES.SIDE;
  cards.style.setProperty("--mh-ss-cards-left", side ? `${Math.round((strip.left - GAP - area.right) / scale)}px` : "0px");
  cards.style.setProperty("--mh-ss-cards-top", side ? "0px" : `${Math.round(Math.max(0, strip.bottom + GAP - area.top) / scale)}px`);
}

/** The strip is gone: the chat's cards go back to their place. */
export function releaseCards() {
  const cards = document.getElementById("chat-notifications");
  cards?.style.removeProperty("--mh-ss-cards-left");
  cards?.style.removeProperty("--mh-ss-cards-top");
}

// ── Dragging ─────────────────────────────────────────────────────────────────

/** The pointer this near the sidebar's edge docks, whatever the height. */
const AT_EDGE = 60;
/** …and this near it when the strip isn't at the top: a floating panel stops long before. */
const NEAR_EDGE = 144;
/** The scene controls and a bit. */
const NEAR_CONTROLS = 24;
/** A strip this near the top edge docks there. */
const NEAR_TOP = 40;

/**
 * The spot for a strip being dragged.
 * @param {object} spot     where it is now; a side holds on for its own width
 * @param {number} pointerX
 * @param {number} x        the strip's corner, as the pointer holds it
 * @param {number} y
 */
export function spotAt(spot, pointerX, x, y) {
  const { left, right } = edges();
  const hold = GAP + sizeOf("side", "width");
  const at   = (edge) => spot.place === PLACES.SIDE && spot.edge === edge;
  const side = edge => ({ ...spot, place: PLACES.SIDE, edge });
  if (pointerX < left + (at("left") ? hold : NEAR_CONTROLS)) return side("left");
  if (pointerX > right - (at("right") ? hold : AT_EDGE)) return side("right");
  if (y < NEAR_TOP) return { ...spot, place: PLACES.TOP };
  if (pointerX > right - NEAR_EDGE) return side("right");
  return { ...spot, place: PLACES.FLOAT, x: Math.round(x), y: Math.round(y) };
}

/** Where a panel that has just come loose is held: by its grip, near its top. */
export const floatHold = hold => ({ x: GRIP / 2, y: Math.min(hold.y, 40) });

// ── The token card ───────────────────────────────────────────────────────────

/** px between a token and its card, and round the card. */
const CARD_GAP = 4;

/** A docked strip, { place, edge, box }; null when it floats or isn't there. */
export function dockedStrip() {
  const el  = document.getElementById("mh-scene-strip");
  const box = boxOf(el);
  return box && el.dataset.place !== PLACES.FLOAT ? { place: el.dataset.place, edge: el.dataset.edge, box } : null;
}

/**
 * Put the token card beside its token: at its right, or at its left when there
 * is no room; clear of the sidebar, the scene controls and a docked strip, and
 * always inside the window.
 * @param {HTMLElement} el
 * @param {{ left: number, top: number, right: number }} token  its box on the screen
 * @param {object|null} strip  dockedStrip(), as it was when the card opened: a
 *   strip that grows goes under the card rather than push it off the pointer
 */
export function placeCard(el, token, strip) {
  const { offsetWidth: width, offsetHeight: height } = el;
  const floor = window.innerHeight - CARD_GAP - height;
  let { left, right } = edges();
  let top = Math.min(token.top, floor);

  if (strip?.place === PLACES.SIDE && top < strip.box.bottom && top + height > strip.box.top) {
    if (strip.edge === "left") left = Math.max(left, strip.box.right);
    else right = Math.min(right, strip.box.left);
  }

  const after  = token.right + CARD_GAP;
  const before = token.left - CARD_GAP - width;
  const fits   = x => x >= left + CARD_GAP && x + width <= right - CARD_GAP;
  const x = [after, before].find(fits)
    // A token as wide as the screen: over it, on the roomier side.
    ?? Math.max(left + CARD_GAP, Math.min(right - token.right >= token.left - left ? after : before, right - CARD_GAP - width));
  if (strip?.place === PLACES.TOP && x < strip.box.right && x + width > strip.box.left) {
    top = Math.min(Math.max(top, strip.box.bottom + CARD_GAP), floor);
  }

  el.style.left = `${Math.round(Math.max(CARD_GAP, Math.min(x, window.innerWidth - CARD_GAP - width)))}px`;
  el.style.top  = `${Math.round(Math.max(CARD_GAP, top))}px`;
}

// ── Other windows ────────────────────────────────────────────────────────────

/**
 * A HUD's default position, moved clear of a docked strip.
 * @param {{ left: number, top: number }} position
 * @param {object} [options]
 * @param {number} [options.width]     the HUD's, about
 * @param {number} [options.overhang]  how far it reaches out of its left side
 * @param {number} [options.above]     how far it reaches above its top, where the top strip is
 */
export function clearOfStrip({ left, top }, { width = 300, overhang = 0, above = 0 } = {}) {
  const el  = document.getElementById("mh-scene-strip");
  const box = el?.dataset.place !== PLACES.FLOAT && boxOf(el);
  if (!box || left - overhang >= box.right || left + width <= box.left || top - above >= box.bottom) return { left, top };
  if (el.dataset.place === PLACES.TOP) return { left, top: Math.round(box.bottom + GAP + above) };
  if (el.dataset.edge === "left") return { left: Math.round(box.right + GAP + overhang), top };
  return { left: Math.max(0, Math.round(box.left - GAP - width)), top };
}
