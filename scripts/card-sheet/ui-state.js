// ui-state.js — the card sheet's own UI state (plan § 6.2), per actor uuid,
// in the client setting cardSheetState:
//   { [actorUuid]: {
//       flipped: { [cardId]: true },   cards showing their back
//       front:   1 | 2,                the layer in front
//       deck:    { detached: bool, position: { left, top, width, height },
//                  hidden: bool (tucked behind the layers), top: itemId (the
//                  card last brought forward, in front of the stack) },
//       portrait: "hide" | "hero",   the portrait at the left
//       open:    { [key]: true },      the NPC card's Themes tab (showing)
//   } }
// Shared by MistCardSheet and the detached TagsDeck window.

import { MODULE_ID, SETTINGS } from "../constants.js";

/** The shared reading-size preference for character sheets and NPC cards. */
export function largeSheet() {
  try {
    const setting = game.settings.get(MODULE_ID, SETTINGS.CARD_SHEET_LARGE, { document: true });
    if (setting.id) return setting.value === true;
    // Use the old browser preference as the default until this user chooses.
    return game.settings.storage.get("client")?.getItem(setting.key) === "true";
  } catch {
    return false;
  }
}

export function toggleLargeSheet() {
  return game.settings.set(MODULE_ID, SETTINGS.CARD_SHEET_LARGE, !largeSheet());
}

export function readUiState(actor) {
  try { return game.settings.get(MODULE_ID, SETTINGS.CARD_SHEET_STATE)?.[actor.uuid] ?? {}; }
  catch { return {}; }
}

/** Only the cards really flipped (drops leftovers of the old "-=key" writes). */
export function cleanFlips(flips) {
  return Object.fromEntries(Object.entries(flips ?? {}).filter(([, on]) => on === true));
}

/**
 * Change this actor's sheet state. `flipped: { [cardId]: bool }` sets or
 * clears a card's flip (cleared keys are deleted by hand: in v14
 * mergeObject leaves a ForcedDeletion object for "-=key", which reads as
 * truthy); `front` sets the front layer; `deck` merges into the deck state
 * (detached, position); `portrait` sets the portrait mode; `open: { [key]:
 * bool }` shows or hides a tab or section (cleared like the flips).
 */
export async function writeUiState(actor, { flipped, front, deck, portrait, open } = {}) {
  let all;
  try { all = foundry.utils.deepClone(game.settings.get(MODULE_ID, SETTINGS.CARD_SHEET_STATE) ?? {}); }
  catch { return; }
  const state = all[actor.uuid] ?? {};
  if (flipped) {
    const flips = cleanFlips(state.flipped);
    for (const [cardId, on] of Object.entries(flipped)) {
      if (on) flips[cardId] = true;
      else delete flips[cardId];
    }
    state.flipped = flips;
  }
  if (front !== undefined) state.front = front;
  if (portrait !== undefined) state.portrait = portrait;
  if (deck) state.deck = { ...(state.deck ?? {}), ...deck };
  if (open) {
    const opened = cleanFlips(state.open);
    for (const [key, on] of Object.entries(open)) {
      if (on) opened[key] = true;
      else delete opened[key];
    }
    state.open = opened;
  }
  all[actor.uuid] = state;
  await game.settings.set(MODULE_ID, SETTINGS.CARD_SHEET_STATE, all);
}

/** The deck's state for this actor: { detached, position, hidden, top }. */
export function deckState(actor) {
  const deck = readUiState(actor).deck ?? {};
  return {
    detached: deck.detached === true,
    position: deck.position ?? null,
    hidden:   deck.hidden === true,
    top:      typeof deck.top === "string" ? deck.top : null,
  };
}

/** The portrait modes, in the order the header bar's Portrait button cycles them. */
export const PORTRAIT_MODES = ["hide", "hero"];

/** This actor's portrait mode at the left of the sheet: "hide" (default) or "hero". A saved
 *  "portrait" (the square one, removed 2026-12-26) shows the Hero Shot. */
export function portraitMode(actor) {
  const mode = readUiState(actor).portrait;
  if (mode === "portrait") return "hero";
  return PORTRAIT_MODES.includes(mode) ? mode : "hide";
}
