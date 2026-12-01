// npc-moves.js — how a threat's GM moves are grouped and ordered, per game.
//
// Shared by the NPC HUD (npc-hud.js) and the NPC card (docs/npc-card-plan.md
// § 2.5), so the two can never disagree. The moves come from the system
// (`actor.getGMMoves()`, which adds the moves of attached danger templates);
// nothing here writes to them.
//
//  - City of Mist: one group per subtype, in a FIXED order (user, 2026-11-28):
//    Enter Scene → Intrusions → Custom → Hard → Soft → Downtime. Keys are the
//    localized group names; groups with no move are left out. A move with an
//    unknown subtype goes in a last "default" group.
//  - Otherscape and Legend: { Limits, Specials, Threats, Custom }. A threat is
//    a soft move with its consequences (hard moves whose superMoveId is that
//    soft move) in `consequences`. Legend's custom moves are its Might lines,
//    with the -G- / -O- / -A- markers turned into icons (`legendCustom`).
// Within a group the moves keep the order getGMMoves() gives.

import { getActiveSystem } from "./constants.js";
import { parseMoveText } from "./npc-helpers.js";

/** City of Mist's move groups, in the order they are shown, with their label keys. */
export const COM_MOVE_GROUPS = [
  { subtype: "entrance",  label: "CityOfMist.terms.enterScene" },
  { subtype: "intrusion", label: "CityOfMist.terms.intrusions" },
  { subtype: "custom",    label: "CityOfMist.terms.customMoves" },
  { subtype: "hard",      label: "CityOfMist.terms.hardMoves" },
  { subtype: "soft",      label: "CityOfMist.terms.softMove" },
  { subtype: "downtime",  label: "CityOfMist.terms.downtimeMoves" },
];

/** Legend's Might markers → the HUD's icon classes. */
const MIGHT_ICONS = {
  G: "mighty-greatness-icn",
  O: "mighty-origin-icn",
  A: "mighty-adventure-icn",
};

/** The threat's GM moves, its templates' included. */
export function npcMoves(actor) {
  if (!actor) return [];
  return typeof actor.getGMMoves === "function"
    ? actor.getGMMoves()
    : actor.items.filter(i => i.type === "gmmove");
}

/**
 * The threat's moves grouped for the active game.
 * @param {Actor} actor
 * @param {string} [system]  getActiveSystem() by default
 * @param {object} [options]
 * @param {Item[]} [options.moves]  the moves (npcMoves(actor) by default)
 * @returns {object} the groups, keyed as described at the top of this file
 */
export function groupNpcMoves(actor, system = getActiveSystem(), { moves = npcMoves(actor) } = {}) {
  if (system === "otherscape") {
    const groups = groupThreatMoves(moves);
    for (const threat of groups.Threats) {
      // Imported consequence-only groups have a soft parent for superMoveId.
      const description = threat.system.description ?? "";
      for (const [, , classes] of description.matchAll(/\sclass\s*=\s*(["'])([^"']*)\1/gi)) {
        if (!classes.split(/\s+/).includes("otherscape-consequence-group")) continue;
        threat.standaloneConsequences = true;
        break;
      }
    }
    return groups;
  }
  if (system === "legend") {
    const groups = groupThreatMoves(moves);
    groups.Custom = groups.Custom.map(move => legendMightMove(actor, move));
    return groups;
  }
  return groupCityOfMistMoves(moves);
}

/** City of Mist: { [label]: moves } in the COM_MOVE_GROUPS order, then "default". */
export function groupCityOfMistMoves(moves) {
  const bySubtype = new Map();
  for (const move of moves) {
    const subtype = move.system.subtype || "default";
    if (!bySubtype.has(subtype)) bySubtype.set(subtype, []);
    bySubtype.get(subtype).push(move);
  }
  const groups = {};
  for (const { subtype, label } of COM_MOVE_GROUPS) {
    const list = bySubtype.get(subtype);
    if (list?.length) groups[game.i18n.localize(label)] = list;
    bySubtype.delete(subtype);
  }
  const other = [...bySubtype.values()].flat();
  if (other.length) groups.default = other;
  return groups;
}

/** Otherscape and Legend: { Limits, Specials, Threats, Custom }. */
export function groupThreatMoves(moves) {
  const limits = [];
  const specials = [];
  const custom = [];
  const softMoves = new Map();

  for (const move of moves) {
    const subtype = move.system.subtype;
    if (subtype === "intrusion") limits.push(move);
    else if (subtype === "hard" && !move.system.superMoveId) specials.push(move);
    else if (subtype === "custom") custom.push(move);
    else if (subtype === "soft") softMoves.set(move._id, { ...move, consequences: [] });
  }

  // Each consequence under its threat; one whose threat is gone is not shown.
  for (const move of moves) {
    if (move.system.subtype !== "hard" || !move.system.superMoveId) continue;
    softMoves.get(move.system.superMoveId)?.consequences.push(move);
  }

  return {
    Limits: limits,
    Specials: specials,
    Threats: [...softMoves.values()],
    Custom: custom,
  };
}

/**
 * A Legend custom move (a Might line) as the HUD shows it: the -X- / --X--
 * markers become the Origin / Adventure / Greatness icons, then the shared
 * move-text notation is applied. The text after a marker runs to the next
 * comma or line break; commas inside [brackets] don't count.
 */
export function legendMightMove(actor, move) {
  const desc = move.system.description || "";
  const withIcons = desc.replace(/-{1,2}([GOA])-{1,2}\s*((?:\[[^\]]*\]|[^,\n])+)/g, (match, tag, text) =>
    `<span class="mighty-icon ${MIGHT_ICONS[tag]}"></span><span class="mighty-description">${text.trim()}</span>`);

  // No header: a Might line already carries its own icon.
  const processedDescription = parseMoveText(withIcons, {
    collectiveSize: actor?.system?.collectiveSize,
    name: actor?.name,
    pronouns: actor?.pronouns ?? [],
  });

  return {
    _id: move._id,
    name: move.name,
    type: move.type,
    system: move.system,
    img: move.img,
    legendCustom: { processedDescription },
  };
}
