// strip-data.js — what the scene strip and the token card show:
// the scene's tags and statuses, and each character's (plan § 4). No DOM.
//
// Everything is read from the system on each call; nothing is kept here.
// What this user may not see never leaves this file: hidden tags and limits,
// hidden tokens and combatants, and the names of dangers whose token doesn't
// show one.

import { FLAG_KEYS, MODULE_ID, SCENE_LISTS, SETTINGS, sceneList } from "../constants.js";
import { HUDState, getSelectionDirection } from "../hud-state.js";
import { canPick } from "../picks.js";
import { isTagSelectable } from "../card-sheet/system-adapter.js";

/** The system's SceneTags class (not a global), or null if it can't be loaded. */
export const sceneTagsReady = import(foundry.utils.getRoute("systems/city-of-mist/module/scene-tags.js"))
  .then(mod => (typeof mod.SceneTags?.getVisibleTagsAndStatuses === "function" ? mod.SceneTags : null))
  .catch(() => null);

// ── Chips ────────────────────────────────────────────────────────────────────

/**
 * One tag or status.
 * @param {Item}   item
 * @param {string} ownerKey  its group's key: ids of unlinked copies repeat
 */
function chipView(item, ownerKey) {
  const status    = item.type === "status";
  const direction = getSelectionDirection(item);
  // One to be burned by the roll it is picked for is still on.
  const burned    = !status && !direction && !isTagSelectable(item);
  const name      = item.displayedName ?? item.name;
  return {
    key: `${ownerKey}-${item.id}`,
    item,
    label: status ? `${name}-${item.system.tier}` : name,
    status,
    burned,
    mayPick: canPick(item),
    positive: direction > 0,
    negative: direction < 0,
    hidden: !!item.system.hidden,
  };
}

const byKind = items => [
  ...items.filter(i => i.type !== "status"),
  ...items.filter(i => i.type === "status"),
];

/** An actor's story tags, then its statuses, that this user may see. */
const visibleItems = actor => byKind(actor.visibleStoryTagsAndStatuses ?? []);

/**
 * A danger's limits (its templates' too) that this user may see: the GM all of
 * them, a player those the GM shows (plan § 4.3). None, when the GM turned them
 * off for the world.
 */
function limitViews(actor) {
  if (actor.type !== "threat" || typeof actor.getSpectrums !== "function") return [];
  if (!game.settings.get(MODULE_ID, SETTINGS.SCENE_LIMITS)) return [];
  const shown = new Set(actor.getFlag(MODULE_ID, FLAG_KEYS.SHOWN_LIMITS) ?? []);
  return [...actor.getSpectrums()]
    .filter(limit => game.user.isGM || shown.has(limit.id))
    .map(limit => {
      // As the books write it, "hurt:3". No maximum is 999, written "-" as on the NPC HUD (parseMaxTier).
      const max = limit.system.maxTier;
      return { id: limit.id, label: `${limit.name}:${Number(max) === 999 ? "-" : max}`, shown: shown.has(limit.id) };
    });
}

// ── Scene ────────────────────────────────────────────────────────────────────

/**
 * The scene's chips. They live on a hidden actor only a GM can create; asked
 * before it exists, the system polls for it forever on a player's client. So
 * ask only once it is there: its creation fires createActor, and the strip
 * draws again.
 */
export async function sceneChips(scene = game.scenes.current) {
  const SceneTags = await sceneTagsReady;
  if (!SceneTags || !scene) return [];
  const exists = game.actors.some(a => a.is_scene_container?.()
    && (a.system.alias === scene.id || a.system.mythos === scene.id));
  if (!exists) return [];
  const items = await SceneTags.getVisibleTagsAndStatuses(scene);
  return byKind(items).map(item => chipView(item, "scene"));
}

// ── The total ────────────────────────────────────────────────────────────────

/**
 * What the picked tags and statuses add up to in this user's next roll: that of
 * the one character they have selected, else of their own. With neither, what
 * the scene and the dangers add to anyone's.
 * @returns {{ value: number, name: string|null }} name: whose roll
 */
export function pickedTotal() {
  const selected = (canvas.tokens?.controlled ?? []).map(t => t.actor).filter(a => a?.type === "character");
  const actor    = (selected.length === 1 ? selected[0] : game.user.character) ?? null;
  return { value: HUDState.pickedPower(actor), name: actor ? actor.displayedName ?? actor.name : null };
}

// ── Characters ───────────────────────────────────────────────────────────────

const isCast = actor => actor?.type === "character" || actor?.type === "threat";

/** One row per linked actor, however many tokens it has; one per unlinked token. */
export const rowKey = token => (token.actorLink ? token.actorId : token.id);

/**
 * Whether this user reads the token's name. Characters always; a danger as its
 * token's own "Display Name" setting says for anyone (user, 2026-12-19).
 */
function nameShown(token, actor) {
  if (actor.type !== "threat" || actor.isOwner) return true;
  const { HOVER, ALWAYS } = CONST.TOKEN_DISPLAY_MODES;
  return [HOVER, ALWAYS].includes(token.displayName);
}

/** One token's group, as castGroups lists it. */
function groupOf(token, { hidden, turn = false }) {
  const { actor } = token;
  const key = rowKey(token);
  return {
    key, actor, token, hidden, turn,
    actorId: token.actorId,
    threat: actor.type === "threat",
    name:   nameShown(token, actor) ? token.name : null,
    limits: limitViews(actor),
    chips:  visibleItems(actor).map(item => chipView(item, key)),
  };
}

/** The encounter of the viewed scene, or the viewed one tied to no scene. */
function encounterOf(scene) {
  const fits = c => c && (c.scene ?? scene) === scene && c.combatants.size > 0;
  if (fits(game.combat)) return game.combat;
  const own = game.combats.filter(c => c.scene === scene && fits(c));
  return own.find(c => c.active) ?? own[0] ?? null;
}

/**
 * The characters' groups.
 * @param {object} [options]
 * @param {string|null} [options.keep]  key of a row to keep even when nothing
 *   else lists it: the one whose text field is in use
 * @returns {{ encounter: boolean, groups: object[] }} each group: key, actor,
 *   token (null for a showcased actor), showcased, name (null when this user
 *   may not read it), hidden, turn, limits, chips
 */
export function castGroups({ scene = game.scenes.current, keep = null } = {}) {
  if (!scene) return { encounter: false, groups: [] };
  const gm         = game.user.isGM;
  const combat     = encounterOf(scene);
  const combatants = combat
    ? [...combat.turns].filter(c => c.token && c.actor)
    : [];
  const isHidden  = c => c.hidden || c.token.hidden;
  const seen      = combatants.filter(c => gm || !isHidden(c));
  // Only hidden combatants: a player isn't told there is an encounter.
  const encounter = seen.length > 0;

  /** Tokens left out because they are hidden: no other rule may bring them back. */
  const secret = gm ? [] : [
    ...scene.tokens.filter(t => t.hidden),
    ...combatants.filter(isHidden).map(c => c.token),
  ];
  const secretTokens = new Set(secret.map(rowKey));
  const secretActors = new Set(secret.map(t => t.actorId));

  const rows = new Map();
  const add = (token, { hidden, turn = false }) => {
    const { actor } = token;
    const key = rowKey(token);
    const row = rows.get(key);
    if (row) {
      row.hidden &&= hidden;
      row.turn ||= turn;
      if (nameShown(token, actor)) row.name ??= token.name;
      return;
    }
    rows.set(key, groupOf(token, { hidden, turn }));
  };

  if (encounter) {
    const current = combat.started ? combat.combatant?.id : null;
    for (const c of seen) add(c.token, { hidden: isHidden(c), turn: c.id === current });
    const kept = keep && !rows.has(keep) && scene.tokens.find(t => rowKey(t) === keep);
    if (kept && isCast(kept.actor) && !secretTokens.has(keep)) add(kept, { hidden: kept.hidden });
  } else {
    for (const token of scene.tokens) {
      if (isCast(token.actor) && !secretTokens.has(rowKey(token))) add(token, { hidden: token.hidden });
    }
  }

  // With no encounter, only who has a tag or status; in one, as the user's
  // system setting says.
  let groups = [...rows.values()];
  if (!encounter || sceneList() === SCENE_LISTS.FILLED) {
    groups = groups.filter(g => g.chips.length || g.key === keep);
  }
  if (!encounter) {
    groups.sort((a, b) =>
      a.threat - b.threat
      || (a.name === null) - (b.name === null)   // a nameless one's place must not hint at its name
      || (a.name ?? a.key).localeCompare(b.name ?? b.key));
  }

  // Actors with no row of their own, for the items the GM showcases.
  const listed = new Set([...groups.map(g => g.actorId), ...secretActors]);
  for (const actor of game.actors) {
    if (listed.has(actor.id) || actor.is_scene_container?.()) continue;
    const items = visibleItems(actor).filter(i => i.isShowcased);
    if (!items.length) continue;
    groups.push({
      key: actor.id, actorId: actor.id, actor, token: null, showcased: true,
      hidden: false, turn: false, limits: [],
      threat: actor.type === "threat",
      name:   nameShown(actor.prototypeToken, actor) ? actor.displayedName : null,
      chips:  items.map(item => chipView(item, actor.id)),
    });
  }
  return { encounter, groups };
}

/**
 * One token's group, for the token card: in or out of the encounter, with or
 * without tags (plan § 8). Its name, tags and limits follow the same rules as
 * the strip's.
 * @param {TokenDocument} token
 * @returns {object|null} null when there is nothing this user may read
 */
export function tokenGroup(token) {
  if (!token?.actor || (token.hidden && !game.user.isGM)) return null;
  const combat  = encounterOf(token.parent);
  const current = combat?.started ? combat.combatant : null;
  const group   = groupOf(token, {
    hidden: token.hidden,
    // A hidden combatant's turn stays between the GM and the tracker.
    turn: current?.tokenId === token.id && (game.user.isGM || !current.hidden),
  });
  // "Unknown" and nothing else says nothing.
  return group.name === null && !group.limits.length && !group.chips.length ? null : group;
}
