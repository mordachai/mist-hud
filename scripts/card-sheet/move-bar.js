// move-bar.js — the card sheet's row of move buttons.
//
// Look and grouping come from the HUD (organizeMoves, the HUD's move button
// art, getMoveAbbreviation for moves without art); the click is the system
// sheet's roll path (plan § 6.1), through system-adapter.js.
// PlayerHUD._executeMove is not used.

import { MODULE_ID, SETTINGS, getActiveSystem } from "../constants.js";
import { organizeMoves, getMoveAbbreviation, getMoveImageSrc } from "../move-layout.js";
import { getMoves, rollMove } from "./system-adapter.js";
import { selectionTotals } from "./tags-deck.js";

/**
 * The card sheet has three move groups: Core, Special, SHB. Special joins
 * the HUD's "session" page (Monologue, Flashback, Downtime, Session End) and
 * its "special" page, in that order.
 */
const GROUPS = [
  { key: "core",    from: ["core"],             label: "CityOfMist.terms.coreMoves" },
  { key: "special", from: ["session", "special"], label: "MistHUD.hud.specialMoves" },
  { key: "shb",     from: ["shb"],              label: "CityOfMist.terms.shb" },
];

/**
 * Legend has fewer moves (user, 2026-11-20, phase 6): every move in one
 * group, in the same order (core, special, Sacrifice), with no chevron.
 */
const SINGLE_GROUP = new Set(["legend"]);
const ALL_GROUP = { key: "all", from: GROUPS.flatMap(g => g.from), label: "MistHUD.hud.moves" };

/**
 * Otherscape (user, 2026-11-20, phase 7.2): two pages, Core and Special
 * (Downtime, Credit Roll, the Blazes), picked with tabs, and the moves as
 * chips with their names (no art), in the look of the NPC sheets.
 */
const TWO_PAGES = new Set(["otherscape"]);
const PAGE_GROUPS = [
  { key: "core",    from: ["core"],                     label: "CityOfMist.terms.coreMoves" },
  { key: "special", from: ["session", "special", "shb"], label: "MistHUD.hud.specialMoves" },
];

/** A chip's label: the name, its "(…)" part on a second, smaller line ("1 - significant" → "significant"). */
function _chipLabel(name) {
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(name);
  if (!m) return { label: name, sub: "" };
  return { label: m[1], sub: m[2].replace(/^\s*\d+\s*[-–—]\s*/, "") };
}

function _button(move, kind) {
  const abbr = getMoveAbbreviation(move);
  // Text buttons are round: long abbreviations (MONOLOGUE) get smaller text.
  const size = abbr.length > 7 ? "xs" : abbr.length > 4 ? "s" : "";
  return { id: move.id, name: move.name, abbr, size, kind, imgSrc: getMoveImageSrc(move), ..._chipLabel(move.name) };
}

/**
 * Template context for move-bar.hbs.
 * @param {Actor}  actor
 * @param {number} groupIndex  which group is showing (wraps around)
 */
export async function prepareMoveBar(actor, groupIndex = 0) {
  const pages = organizeMoves(await getMoves(), m => actor.canUseMove?.(m) ?? true);
  const sys = getActiveSystem();
  const tabs = TWO_PAGES.has(sys);
  const groups = (SINGLE_GROUP.has(sys) ? [ALL_GROUP] : tabs ? PAGE_GROUPS : GROUPS)
    .map(g => ({ ...g, moves: g.from.flatMap(k => (pages.find(p => p.key === k)?.moves ?? []).map(m => ({ m, k }))) }))
    .filter(g => g.moves.length);
  const n = groups.length;
  const current = n ? ((groupIndex % n) + n) % n : 0;
  const label = g => game.i18n.localize(g.label);
  // Sheet Settings (fixes phase 5): the moves' names in two rows instead of their art.
  const text = game.settings.get(MODULE_ID, SETTINGS.CARD_SHEET_TEXT_BUTTONS) === true;
  return {
    text:  text && !tabs,
    chips: tabs,
    tabs:  tabs && n > 1,
    groups: groups.map((g, i) => ({
      key:   g.key,
      index: i,
      label: label(g),
      shown: i === current,
      moves: g.moves.map(({ m, k }) => _button(m, k)),
    })),
    current,
    // What the selection adds to a roll (the tags-deck's totals setting).
    totals: selectionTotals(actor),
    multipleGroups: n > 1 && !tabs,
    nextLabel: n > 1 ? label(groups[(current + 1) % n]) : "",
  };
}

/** Roll one move for this actor, the system sheet's way. */
export async function executeMove(actor, moveId) {
  return rollMove(actor, moveId, getActiveSystem());
}
