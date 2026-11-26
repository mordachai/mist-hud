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
 * Pages picked with tabs. Otherscape (user, 2026-11-20, phase 7.2): Core
 * and Special (Downtime, Credit Roll, the Blazes), as chips in the look of
 * the NPC sheets. Legend (user, 2026-11-26): Rolls (Quick, Detailed,
 * Reaction) and Sacrifice (the three Sacrifices, and any other move), as
 * words on the parchment. City of Mist (user, 2026-11-26): its three
 * groups as tabs, the moves keep their art.
 */
const PAGE_GROUPS = {
  "city-of-mist": GROUPS,
  otherscape: [
    { key: "core",    from: ["core"],                     label: "CityOfMist.terms.coreMoves" },
    { key: "special", from: ["session", "special", "shb"], label: "MistHUD.hud.specialMoves" },
  ],
  legend: [
    { key: "core", from: ["core"],                     label: "MistHUD.hud.rolls" },
    { key: "shb",  from: ["shb", "session", "special"], label: "MistHUD.hud.sacrifice" },
  ],
};

/** A chip's label: the name, its "(…)" part on a second, smaller line ("1 - significant" → "significant"). */
function _chipLabel(name) {
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(name);
  if (!m) return { label: name, sub: "" };
  return { label: m[1], sub: m[2].replace(/^\s*\d+\s*[-–—]\s*/, "") };
}

/**
 * Legend's words: the tab already says "Sacrifice", so a Sacrifice is its
 * "(…)" part (Painful); the outcomes drop "Outcome" (Quick, Detailed).
 */
function _legendLabel(name) {
  const m = /\(([^)]*)\)\s*$/.exec(name);
  return { label: m ? m[1] : name.replace(/\s+outcome$/i, ""), sub: "" };
}

/** Legend's moves in the book's order, not the system's alphabetical one (by name prefix; others after). */
/** Games whose moves are named chips (no art) on the tabbed pages. */
const CHIPS = new Set(["otherscape", "legend"]);

const LEGEND_ORDER = ["quick", "detailed", "reaction", "sacrificepainful", "sacrificescarring", "sacrificegrave"];

function _legendRank(move) {
  const name = move.name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const i = LEGEND_ORDER.findIndex(k => name.startsWith(k));
  return i < 0 ? LEGEND_ORDER.length : i;
}

function _button(move, kind, sys) {
  const abbr = getMoveAbbreviation(move);
  // Text buttons are round: long abbreviations (MONOLOGUE) get smaller text.
  const size = abbr.length > 7 ? "xs" : abbr.length > 4 ? "s" : "";
  const words = sys === "legend" ? _legendLabel(move.name) : _chipLabel(move.name);
  return { id: move.id, name: move.name, abbr, size, kind, imgSrc: getMoveImageSrc(move), ...words };
}

/**
 * Template context for move-bar.hbs.
 * @param {Actor}  actor
 * @param {number} groupIndex  which group is showing (wraps around)
 */
export async function prepareMoveBar(actor, groupIndex = 0) {
  const pages = organizeMoves(await getMoves(), m => actor.canUseMove?.(m) ?? true);
  const sys = getActiveSystem();
  const tabs = sys in PAGE_GROUPS;
  const groups = (PAGE_GROUPS[sys] ?? GROUPS)
    .map(g => ({ ...g, moves: g.from.flatMap(k => (pages.find(p => p.key === k)?.moves ?? []).map(m => ({ m, k }))) }))
    .filter(g => g.moves.length);
  if (sys === "legend") for (const g of groups) g.moves.sort((a, b) => _legendRank(a.m) - _legendRank(b.m));
  const n = groups.length;
  const current = n ? ((groupIndex % n) + n) % n : 0;
  const label = g => game.i18n.localize(g.label);
  // Sheet Settings (fixes phase 5): the moves' names in two rows instead of their art.
  const text = game.settings.get(MODULE_ID, SETTINGS.CARD_SHEET_TEXT_BUTTONS) === true;
  const chips = tabs && CHIPS.has(sys);
  return {
    text:  text && !chips,
    chips,
    tabs:  tabs && n > 1,
    groups: groups.map((g, i) => ({
      key:   g.key,
      index: i,
      label: label(g),
      shown: i === current,
      moves: g.moves.map(({ m, k }) => _button(m, k, sys)),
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
