// hud-state.js — What the HUDs know about a roll in preparation: the picked tags
// and statuses (shared, picks.js), received help / hurt, and what only this
// client holds (the flat modifier).

import { MODULE_ID, FLAG_KEYS } from "./constants.js";
import { pickDirection, picksHeldBy, rollPicks, rollRows, setPick } from "./picks.js";

// ── HUD keys ─────────────────────────────────────────────────────────────────
// A HUD (and its selection state) belongs to one token's actor. Linked tokens
// share the world actor, so they share one HUD keyed by actor id. An unlinked
// token owns a synthetic copy of the actor (actor.isToken), so it is keyed by
// its token id instead, otherwise all unlinked tokens of one actor would share
// a single HUD and a single selection.

/** Registry key for an actor: token id for an unlinked token actor, else actor id. */
export function hudKey(actor) {
  if (!actor) return undefined;
  return actor.isToken && actor.token?.id ? actor.token.id : actor.id;
}

/** Inverse of hudKey(): the actor for a registry key (world actor, or an unlinked token's actor on the viewed scene). */
export function resolveActorByKey(key) {
  if (!key) return null;
  return game.actors.get(key) ?? canvas?.scene?.tokens?.get(key)?.actor ?? null;
}

// ── Player HUD registry (one PlayerHUD per hudKey) ───────────────────────────
// Lives here (not in player-hud.js) so bonus-manager.js can reach it without
// importing player-hud.js, which itself imports bonus-manager.js.
/** @type {Map<string, object>} */
export const playerHudRegistry = new Map();

/** Open HUDs showing any token of this world actor (linked, or unlinked copies of it). */
export function hudsForActorId(actorId) {
  return [...playerHudRegistry.values()].filter(hud => hud.actor?.id === actorId);
}

/**
 * The actor that holds help/hurt bonuses for `actor`. Bonuses are granted to a
 * character (the system's juice items target world-actor ids, and the GM writes
 * the flag on the world actor), so an unlinked token reads its base actor.
 */
export function bonusActorFor(actor) {
  return game.actors.get(actor?.id) ?? actor;
}

// ── System bridges ───────────────────────────────────────────────────────────

/** Same test as the system's CitySettings.isOtherscapeBurn(). */
export function isOtherscapeBurn() {
  try {
    return game.settings.get("city-of-mist", "tagBurn") === "mist-engine";
  } catch {
    return false;
  }
}

/**
 * Same test as the system's CityItem.isBurned(): a tag is burned only when
 * `burned` is true AND `burn_state` is not 0 (burn_state 1 = "to burn",
 * 2 = burned, 0 = unburned).
 */
export function isTagBurned(tag) {
  return !!tag?.system?.burned && tag.system.burn_state !== 0;
}

// ── Help / Hurt (City of Mist juice) ─────────────────────────────────────────
// The system's model: the giver owns juice items (subtype "help"/"hurt",
// system.targetCharacterId, system.amount points). A roll carries one row per
// juice item used (type "juice", subtype help/hurt, id = juice id, ownerId =
// giver, amount ±points); after the roll CityRoll spends those points itself
// (#spendHelpHurt). The HUD only records the giver's offer in a GM-written
// flag on the target, keyed per giver and type, until the target rolls.

/** Key of one offer in the target's `received-bonuses` flag (no dots: it is a flag path). */
export function bonusOfferKey(giverId, type) {
  return `${giverId}_${type}`;
}

/** The giver's juice items of `type` toward `targetId` that still have points (system's helpPoints/hurtPoints). */
export function juiceFor(giver, type, targetId) {
  const items = type === "hurt" ? giver?.hurtPoints : giver?.helpPoints;
  return (items ?? []).filter(j => j.targets(targetId) && (Number(j.system.amount) || 0) > 0);
}

/**
 * Take `amount` points from `items` in order, like the system's roll dialog
 * (RollDialog.activateHelpHurt).
 * @returns {{id: string, name: string, used: number}[]}
 */
export function splitJuice(items, amount) {
  const out = [];
  let left = Math.max(0, Number(amount) || 0);
  for (const item of items) {
    if (left <= 0) break;
    const used = Math.min(left, Number(item.system.amount) || 0);
    if (used <= 0) continue;
    left -= used;
    out.push({ id: item.id, name: item.displayedName ?? item.name, used });
  }
  return out;
}

/** One juice row in the format of SelectedTagsAndStatus.toActivatedTagFormat(). */
function _juiceRow(giverId, hurt, { id, name, used }) {
  return {
    name, id,
    amount:      hurt ? -used : used,
    ownerId:     giverId,
    tagId:       undefined,
    type:        "juice",
    description: "",
    subtype:     hurt ? "hurt" : "help",
    strikeout:   false,
    review:      "approved",
    tokenId:     "",
    crispy:      false,
  };
}

/**
 * Help/hurt other players offered this actor (GM-written flag), as the
 * system's juice rows, so CityRoll adds them and spends the points.
 * @returns {object[]}
 */
export function getReceivedBonusRows(actor) {
  const target = bonusActorFor(actor);
  const offers = target?.getFlag(MODULE_ID, FLAG_KEYS.RECEIVED_BONUSES) || {};
  const rows = [];
  for (const [key, offer] of Object.entries(offers)) {
    const giverId = offer?.giverId ?? key; // older flags were keyed by giver id
    const hurt    = offer?.type === "hurt";
    const giver   = game.actors.get(giverId);
    // Split the offer over the giver's juice as it is now; a player who cannot
    // see the giver uses the split the GM saved with the offer.
    const parts = giver
      ? splitJuice(juiceFor(giver, offer?.type, target.id), offer?.amount)
      : (offer?.juice ?? []);
    for (const part of parts) rows.push(_juiceRow(giverId, hurt, part));
  }
  return rows;
}

// ── Picked tags and statuses ─────────────────────────────────────────────────
// Every window reads and sets them here; the system's selection is the same
// picks (picks.js). `forActor`: the character using a crew's or an extra
// theme's tag.

/** -1, 0 or 1: how `item` (tag or status) is picked. */
export const getSelectionDirection = (item, forActor = null) => pickDirection(item, forActor);

/**
 * Pick `item` in `direction` (1 or -1), or clear it (0), under the system's rules.
 * @returns {boolean} true when it now has that direction (false if the system
 *   refused it, this user may not decide it, or an open roll / review dialog
 *   took the item instead)
 */
export function setSelectionDirection(item, direction, forActor = null) {
  if (!item?.parent) return false;
  const sts = globalThis.SelectedTagsAndStatus;
  if (direction && pickDirection(item, forActor) !== direction
      && sts && !sts.checkValidityForSelect(item, direction)) return false;
  return setPick(item, direction, forActor);
}

/**
 * A click on an NPC's story tag (the NPC HUD and the NPC card): neutral →
 * negative → positive → burned → neutral, through the system's selection and
 * tag.burnTag(), so the token tooltip, the sheets and the influence viewer
 * all show the same state. Burning writes the tag: a user who doesn't own
 * it skips the burned step.
 */
export async function cycleNpcTag(tag) {
  if (!tag) return;
  const canBurn = tag.isOwner;
  try {
    if (tag.isBurned()) {
      if (canBurn) await tag.burnTag(0);
    } else {
      const direction = getSelectionDirection(tag);
      if (direction === 0) setSelectionDirection(tag, -1);
      else if (direction < 0) setSelectionDirection(tag, 1);
      else {
        setSelectionDirection(tag, 0);
        if (canBurn) await tag.burnTag(1);
      }
    }
  } catch (error) {
    console.error("mist-hud | Error updating tag state:", error);
  }
}

/** A click on an NPC's status: neutral → negative → positive → neutral (the system's selection). */
export function cycleNpcStatus(status) {
  if (!status) return;
  const direction = getSelectionDirection(status);
  setSelectionDirection(status, direction === 0 ? -1 : direction < 0 ? 1 : 0);
}

/**
 * Influence of one threat: the sum of its picked tags (±1) and statuses
 * (±tier), as the system will put them in the roll.
 * @returns {{tagInfluence: number, statusInfluence: number, totalInfluence: number}}
 */
export function selectionInfluence(actor) {
  const out = { tagInfluence: 0, statusInfluence: 0, totalInfluence: 0 };
  if (!actor) return out;
  for (const { item, direction } of picksHeldBy(actor)) {
    if (item.type === "tag") out.tagInfluence += direction;
    else out.statusInfluence += direction * (Number(item.system.tier) || 0);
  }
  out.totalInfluence = out.tagInfluence + out.statusInfluence;
  return out;
}

/** A weakness hinders, any other tag helps, unless the player inverted it. */
const defaultDirection = tag => (tag.system.subtype === "weakness" ? -1 : 1);

export class HUDState {
  /** @type {Set<string>} tags to pick the other way round (weakness ↔ power); kept here while they are off */
  invertedTags   = new Set();

  /** @type {number} flat modifier (+/-) */
  modifier       = 0;

  // ─── Tags ─────────────────────────────────────────────────────────────────
  // `actor` is the HUD's character: crew and extra themes' tags are picked for it.

  /** How the HUD draws a tag. */
  tagState(tag, actor) {
    const direction = tag ? getSelectionDirection(tag, actor) : 0;
    return {
      selected: direction !== 0,
      inverted: direction ? direction !== defaultDirection(tag) : this.invertedTags.has(tag?.id),
    };
  }

  setTag(tag, on, actor) {
    const { inverted } = this.tagState(tag, actor);
    setSelectionDirection(tag, on ? defaultDirection(tag) * (inverted ? -1 : 1) : 0, actor);
  }

  toggleInverted(tag, actor) {
    const { selected, inverted } = this.tagState(tag, actor);
    if (inverted) this.invertedTags.delete(tag.id);
    else this.invertedTags.add(tag.id);
    if (selected) setSelectionDirection(tag, -getSelectionDirection(tag, actor), actor);
  }

  // ─── Full roll list ───────────────────────────────────────────────────────

  /**
   * Everything a roll uses, in CityRoll's selectedList format: what is picked
   * for this character, for the scene and for the dangers in it and, when
   * `modifiers` is true, received help/hurt.
   *
   * Burn: the first to-burn tag is CityRoll's `burnTag` (it gives it +3 and
   * burns it). Under Otherscape/LitM burn rules several tags can be burned at
   * once; CityRoll only handles one, so the extra ones get amount 3 here and
   * are returned in `extraBurn` for the caller to burn after the roll.
   *
   * @param {CityActor} actor
   * @param {{modifiers?: boolean}} [opts]
   * @returns {{list: object[], burnIds: string[], extraBurn: string[], usedBonuses: boolean}}
   */
  buildRollList(actor, { modifiers = true } = {}) {
    const list    = rollRows(actor);
    // "To burn": the HUD's mark on a tag of the character (burn_state 1, not yet burned).
    const burnIds = rollPicks(actor)
      .filter(({ item, holder }) => holder?.type === "character" && item.type === "tag" && item.system.burn_state === 1)
      .map(({ item }) => item.id);
    const multi   = isOtherscapeBurn();

    burnIds.forEach((id, i) => {
      if (i > 0 && !multi) return;
      const row = list.find(x => x.tagId === id);
      if (row) row.amount = 3;
    });
    const extraBurn = multi ? burnIds.slice(1) : [];

    let usedBonuses = false;
    if (modifiers) {
      const bonusRows = getReceivedBonusRows(actor);
      // Clear every offer after the roll, also one whose juice is gone by now.
      usedBonuses = bonusRows.length > 0
        || !foundry.utils.isEmpty(bonusActorFor(actor)?.getFlag(MODULE_ID, FLAG_KEYS.RECEIVED_BONUSES) ?? {});
      list.push(...bonusRows);
    }

    return { list, burnIds, extraBurn, usedBonuses };
  }

  // ─── Preview power (informational, not authoritative) ─────────────────────

  /**
   * Power of a standard roll with the current selection, summed the way
   * CityRoll does it: all tags (only the burnt one under classic burn rules),
   * the best positive and the worst negative status, every other modifier,
   * and the flat modifier. Caps and grit mode are applied by CityRoll only.
   *
   * @param {CityActor} actor
   * @returns {number}
   */
  previewPower(actor) {
    if (!actor) return this.modifier;
    return HUDState.#sum(this.buildRollList(actor)) + this.modifier;
  }

  /**
   * The same for the picked tags and statuses alone.
   * @param {CityActor|null} actor  null: only what counts in everyone's roll,
   *   the scene's and the dangers'
   */
  static pickedPower(actor) {
    return HUDState.#sum(new HUDState().buildRollList(actor, { modifiers: false }));
  }

  static #sum({ list, burnIds }) {
    let tags = list.filter(x => x.type === "tag");
    if (burnIds.length && !isOtherscapeBurn()) tags = tags.filter(x => x.tagId === burnIds[0]);

    const statuses = list.filter(x => x.type === "status").map(x => x.amount);
    const best     = Math.max(0, ...statuses);
    const worst    = Math.min(0, ...statuses);

    const others = list.filter(x => x.type !== "tag" && x.type !== "status");
    const sum    = rows => rows.reduce((acc, x) => acc + (Number(x.amount) || 0), 0);

    return sum(tags) + best + worst + sum(others);
  }

  clear() {
    this.invertedTags.clear();
    this.modifier = 0;
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  /**
   * Find a tag item by ID, checking the main actor, all accessible crew actors
   * and the danger behind the active extra theme.
   *
   * @param {string}     id
   * @param {CityActor}  actor
   * @returns {CityItem|null}
   */
  _resolveTag(id, actor) {
    // Own items first
    const own = actor.items.get(id);
    if (own) return own;

    // Crew actors owned by the same non-GM users
    const nonGMOwners = game.users.filter(u => !u.isGM && actor.testUserPermission(u, "OWNER"));
    for (const crew of game.actors.filter(a => a.type === "crew")) {
      if (nonGMOwners.some(u => crew.testUserPermission(u, "OWNER"))) {
        const crewTag = crew.items.get(id);
        if (crewTag) return crewTag;
      }
    }

    // The active extra (danger) theme's tags live on the danger
    const extraTag = actor.activeExtra?.parent?.items.get(id);
    if (extraTag) return extraTag;
    return null;
  }
}

// ─── Module-level registry (one HUDState per hudKey) ──────────────────────────

/** @type {Map<string, HUDState>} */
export const hudStateRegistry = new Map();

/**
 * Get the HUDState for a HUD key (see hudKey()), creating it if necessary.
 *
 * @param {string} key
 * @returns {HUDState}
 */
export function getOrCreateState(key) {
  if (!hudStateRegistry.has(key)) {
    hudStateRegistry.set(key, new HUDState());
  }
  return hudStateRegistry.get(key);
}
