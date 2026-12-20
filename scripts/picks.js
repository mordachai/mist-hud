// picks.js — which tags and statuses are on for the next roll, and whether
// they help (1) or hinder (-1). Shared: every user sees the same.
//
// A pick is kept in a flag of its "holder", so Foundry sends it to every
// client, keeps it over a reload and lets only who owns the holder change it:
//
//   a character's tag or status   the character. Counts in its rolls only, and
//                                 goes off after its roll.
//   a crew's, or the danger's     the character using it: another character may
//   behind an extra theme         use the same one.
//   the scene's, a danger's       their own actor. Only a GM sets them; they
//                                 count in every roll until a GM turns them off.
//
// The system keeps its own selection (SelectedTagsAndStatus) in a list in each
// client. installPicks() makes that class read and write these picks, so the
// system's sheets, windows and roll dialog show and use them too.

import { FLAG_KEYS, MODULE_ID } from "./constants.js";

const isCharacter = actor => actor?.type === "character";
const same = (a, b) => !!a && !!b && a.uuid === b.uuid;

/** The system's class; a global it sets itself. */
const system = () => globalThis.SelectedTagsAndStatus ?? null;

// ── Who holds a pick ─────────────────────────────────────────────────────────

/** The character whose system sheet is being clicked. */
let acting = null;

/**
 * @param {Item}   item
 * @param {Actor} [forActor]  the character whose sheet or HUD shows it; tells
 *   apart the characters that share a crew
 * @returns {Actor|null} null: nobody to keep it, it stays in this client
 */
function holderOf(item, forActor = null) {
  const owner = item?.parent;
  if (owner?.documentName !== "Actor" || owner.pack) return null;
  if (isCharacter(owner)) return owner;
  const user = forActor ?? acting;
  if (isCharacter(user)) return user;
  const own = game.user.character;
  if (owner.type === "threat") {
    return !game.user.isGM && isCharacter(own) && own.activeExtra?.parent === owner ? own : owner;
  }
  return isCharacter(own) ? own : null;
}

const mayWrite = holder => !holder || (holder.type === "threat" ? game.user.isGM : holder.isOwner);

/** Whether this user decides if `item` is on. */
export const canPick = (item, forActor = null) => mayWrite(holderOf(item, forActor));

/** An item's name in its holder's flag. */
const keyOf = (item, holder) => (item.parent === holder ? item.id : `${item.parent.id}-${item.id}`);

function itemOf(key, holder) {
  const [first, second] = key.split("-");
  return second ? game.actors.get(first)?.items.get(second) : holder.items.get(first);
}

// ── Reading ──────────────────────────────────────────────────────────────────

/** Picks this client has set and the server has not confirmed yet, by holder uuid and key. @type {Map<string, Map<string, number>>} */
const pending = new Map();

/** Picks with no holder, by item uuid: { item, direction }. */
const unshared = new Map();

const flagOf = holder => holder.flags?.[MODULE_ID]?.[FLAG_KEYS.PICKS] ?? {};

const directionAt = (holder, key) =>
  Math.sign(pending.get(holder.uuid)?.get(key) ?? (Number(flagOf(holder)[key]) || 0));

const isOut = item => item.type === "tag" && !!item.isBurned?.();

/** -1, 0 or 1: how a tag or status is picked. */
export function pickDirection(item, forActor = null) {
  if (!item?.parent || isOut(item)) return 0;
  const holder = holderOf(item, forActor);
  return holder ? directionAt(holder, keyOf(item, holder)) : unshared.get(item.uuid)?.direction ?? 0;
}

/** What one actor holds: { item, direction, holder }. */
export function picksHeldBy(holder) {
  const keys = new Set([...Object.keys(flagOf(holder)), ...(pending.get(holder.uuid)?.keys() ?? [])]);
  const picks = [];
  for (const key of keys) {
    const direction = directionAt(holder, key);
    const item = direction ? itemOf(key, holder) : null;
    if (item && !isOut(item)) picks.push({ item, direction, holder });
  }
  return picks;
}

function unsharedPicks() {
  for (const [uuid, { item }] of unshared) if (!item.parent?.items.has(item.id)) unshared.delete(uuid);
  return [...unshared.values()].filter(({ item }) => !isOut(item)).map(pick => ({ ...pick, holder: null }));
}

/** Every pick this client knows of: the world's actors and the viewed scene's unlinked tokens. */
function allPicks() {
  const copies = (game.scenes.current?.tokens ?? []).filter(t => !t.actorLink && t.actor).map(t => t.actor);
  // This user's character first: the system asks by item alone, and a crew's may be picked by several.
  const own = game.user.character;
  const actors = [...(own ? [own] : []), ...game.actors.filter(a => a !== own), ...copies];
  return [...actors.flatMap(picksHeldBy), ...unsharedPicks()];
}

/**
 * Whether a scene's or a danger's pick counts here and now: what this user can
 * see on the viewed scene. Anything hidden from them would show in the roll.
 */
function inPlay({ item, holder }) {
  const scene = game.scenes.current;
  if (!scene || !item.visible) return false;
  if (holder.is_scene_container?.()) return item.system.sceneId === scene.id;
  return item.isShowcased
    || scene.tokens.some(t => (game.user.isGM || !t.hidden) && t.actorId === holder.id && same(t.actor, holder));
}

/** The picks a roll of this character uses: its own, then the scene's and the dangers'. */
export function rollPicks(actor) {
  const mine = [], others = [];
  for (const pick of allPicks()) {
    if (!pick.holder || same(pick.holder, actor)) mine.push(pick);
    else if (pick.holder.type === "threat" && inPlay(pick)) others.push(pick);
  }
  // An unlinked token of the character may not be on the viewed scene.
  if (actor && !mine.some(p => p.holder)) mine.push(...picksHeldBy(actor));
  return [...mine, ...others];
}

const toRow = ({ item, direction }) => system().toActivatedTagFormat(item, direction);

/** rollPicks() as CityRoll's selectedList rows. */
export const rollRows = actor => (system() ? rollPicks(actor).map(toRow) : []);

// ── Writing ──────────────────────────────────────────────────────────────────

const announce = () => Hooks.callAll("TagOrStatusSelectChange");

/** Holders being saved, by uuid. */
const saving = new Set();

/**
 * Save what is pending for a holder. One write at a time: Foundry leaves out
 * what equals its current data, so a quick "on, off" would lose the "off".
 */
async function save(holder) {
  const { uuid } = holder;
  if (saving.has(uuid)) return;
  saving.add(uuid);
  const mine = pending.get(uuid);
  try {
    while (mine.size) {
      const batch = [...mine];
      // An unlinked token's data can't take out what its actor has: 0 says off.
      const picks = Object.fromEntries(batch.map(([key, direction]) => [key, direction || (holder.isToken ? 0 : _del)]));
      await holder.update({ flags: { [MODULE_ID]: { [FLAG_KEYS.PICKS]: picks } } }, { render: false });
      for (const [key, direction] of batch) if (mine.get(key) === direction) mine.delete(key);
    }
  } catch (error) {
    console.error("Mist HUD | Could not save the picked tags:", error);
  } finally {
    pending.delete(uuid);
    saving.delete(uuid);
    announce();
  }
}

function put(holder, changes) {
  if (!pending.has(holder.uuid)) pending.set(holder.uuid, new Map());
  const mine = pending.get(holder.uuid);
  for (const [key, direction] of changes) mine.set(key, direction);
  void save(holder);
}

/**
 * Turn a tag or status on (1, -1) or off (0). An open roll or review dialog of
 * the system may take it instead.
 * @returns {boolean} whether it is now so; false when this user may not decide it
 */
export function setPick(item, direction, forActor = null) {
  const now = pickDirection(item, forActor);
  if (now === direction) return true;
  if (direction && !now && Hooks.call("preTagOrStatusSelected", item, direction, 1) === false) return false;
  const holder = holderOf(item, forActor);
  if (!mayWrite(holder)) return false;
  if (holder) put(holder, [[keyOf(item, holder), direction]]);
  else if (direction) unshared.set(item.uuid, { item, direction });
  else unshared.delete(item.uuid);
  if (direction) Hooks.callAll("TagOrStatusSelected", item, direction, 1);
  announce();
  return true;
}

/** After a character's roll: all it holds goes off. The scene's and the dangers' stay. */
export function clearPicks(actor) {
  unshared.clear();
  lastRoller = null;
  if (isCharacter(actor) && mayWrite(actor)) {
    const keys = Object.keys(flagOf(actor)).concat([...(pending.get(actor.uuid)?.keys() ?? [])]);
    if (keys.length) put(actor, keys.map(key => [key, 0]));
  }
  announce();
}

// ── The system's side ────────────────────────────────────────────────────────

/** The character the system is building a roll for: its class then lists rollPicks(). */
let scope = null;

/** The character the system rolled last, whose picks it is about to clear. */
let lastRoller = null;

function withScope(actor, run) {
  const before = scope;
  scope = actor;
  try { return run(); } finally { scope = before; }
}

/** The class's methods that touch its list, on the picks instead. */
const OVERRIDES = {
  getPlayerActivatedTagsAndStatus() {
    return (scope ? rollPicks(scope) : allPicks()).map(toRow);
  },
  getActivatedDirection(id, tokenId) {
    return allPicks().find(({ item }) => item.id === id && (item.parent.tokenId || "") === (tokenId || ""))?.direction ?? 0;
  },
  activateSelectedItem(item, direction = 1) {
    return setPick(item, direction);
  },
  /** The same direction again turns it off, the other one switches it; null: refused. */
  toggleSelectedItem(item, direction = 1) {
    const target = pickDirection(item) === direction ? 0 : direction;
    return setPick(item, target) ? target : null;
  },
  removeSelectedItem(id, tokenId) {
    const pick = allPicks().find(({ item }) => item.id === id && (item.parent.tokenId || "") === (tokenId || ""));
    if (pick) setPick(pick.item, 0, pick.holder);
  },
  clearAllActivatedItems() {
    clearPicks(lastRoller);
  },
};

/** Replace `target[name]` by what `wrap` makes of it. */
function wrapMethod(target, name, wrap) {
  const original = target?.[name];
  if (typeof original !== "function") return console.warn(`Mist HUD | The system has no ${name} any more: its rolls may miss picked tags`);
  target[name] = wrap(original);
}

/** Once, at init. */
export function installPicks() {
  const sts = system();
  if (!sts) return console.warn("Mist HUD | The system's tag selection was not found");
  Object.assign(sts, OVERRIDES);
  // Linked tags only exclude each other in one character's roll.
  wrapMethod(sts, "checkValidityForSelect", original => function (item, direction) {
    const holder = holderOf(item);
    return withScope(isCharacter(holder) ? holder : null, () => original.call(this, item, direction));
  });
  // A crew's tag clicked on a character's sheet is for that character.
  wrapMethod(sts, "_selectTagHandler", original => function (event, invert) {
    const appId = event.currentTarget?.closest?.(".app[data-appid]")?.dataset.appid;
    acting = ui.windows[appId]?.actor ?? null;
    try { return original.call(this, event, invert); } finally { acting = null; }
  });
  const load = async (file, name) => (await import(foundry.utils.getRoute(`systems/city-of-mist/module/${file}`)))[name];
  // The dialog lists the selection as it opens.
  load("roll-dialog.js", "RollDialog").then(RollDialog => {
    dialog = RollDialog;
    wrapMethod(RollDialog, "create", original => function (roll, moveId, actor) {
      return withScope(actor, () => original.call(this, roll, moveId, actor));
    });
  }).catch(error => console.error("Mist HUD | Roll dialog:", error));
  // Locking or unlocking a sheet clears the selection: that actor's. Not from
  // CONFIG.Actor.documentClass: the system sets that later, in its own init.
  load("city-actor.js", "CityActor").then(CityActor => {
    wrapMethod(CityActor.prototype, "toggleLockState", original => function (...args) {
      lastRoller = this;
      return original.apply(this, args);
    });
  }).catch(error => console.error("Mist HUD | Sheet lock:", error));
  load("city-roll.js", "CityRoll").then(CityRoll => {
    wrapMethod(CityRoll, "execMove", original => async function (moveId, actor, ...rest) {
      const roll = await original.call(this, moveId, actor, ...rest);
      lastRoller = roll ? actor : null;
      return roll;
    });
  }).catch(error => console.error("Mist HUD | Rolls:", error));
}

// ── Following the other clients ──────────────────────────────────────────────

/** The system's RollDialog class. */
let dialog = null;

/** A tag turned on while this user has the roll dialog open joins that roll. */
function addToOpenRoll(holder, changed) {
  const open = dialog?.instance?.();
  if (!open) return;
  for (const [key, value] of Object.entries(changed)) {
    const direction = Math.sign(Number(value) || 0);
    const item = direction ? itemOf(key, holder) : null;
    if (!item || isOut(item)) continue;
    if (!same(holder, open.actor) && !(holder.type === "threat" && inPlay({ item, holder }))) continue;
    void open.addReviewableItem(item, direction * (item.type === "status" ? Number(item.system.tier) || 0 : 1));
  }
}

/** The system's own sheets of an actor draw its picks. Not while something is typed in them. */
function redrawSystemSheets(actor) {
  for (const app of Object.values(ui.windows)) {
    if (same(app.actor, actor) && !app.element?.[0]?.contains(document.activeElement)) app.render(false);
  }
}

/** An actor's flags changed, by any user. */
export function onPicksUpdate(actor, flags) {
  const changed = flags?.[MODULE_ID]?.[FLAG_KEYS.PICKS];
  if (!actor || !changed) return;
  announce();
  redrawSystemSheets(actor);
  addToOpenRoll(actor, changed);
}

/** Whether a change of an actor is nothing but its picks, which are drawn on their own. */
export function onlyPicks(change) {
  const keys = Object.keys(change ?? {}).filter(key => key !== "_id" && key !== "_stats");
  const flags = change?.flags ?? {};
  return keys.join() === "flags" && Object.keys(flags).join() === MODULE_ID
    && Object.keys(flags[MODULE_ID] ?? {}).join() === FLAG_KEYS.PICKS;
}

/** A burned tag goes off for good, not until it is unburned. */
export function dropBurned(item) {
  const holder = item.type === "tag" && isOut(item) ? holderOf(item) : null;
  if (holder && mayWrite(holder) && directionAt(holder, keyOf(item, holder))) put(holder, [[keyOf(item, holder), 0]]);
}
