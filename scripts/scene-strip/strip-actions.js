// strip-actions.js — what can be done to a tag, a status, a limit or a group
// on the scene strip (plan § 6) and the token card. The
// state is the system's own, written through its helpers; nothing is kept
// here, and no DOM: the menu and the text field are in group-controls.js.
//
// A "group" is a character's row, { actor, token, scene: false }, or the
// scene's, { scene: true }, as strip-data.js makes them.

import { FLAG_KEYS, MODULE_ID } from "../constants.js";
import { getSelectionDirection, setSelectionDirection } from "../hud-state.js";
import { dropOnActor } from "../drop-relay.js";
import { deleteTagItem, editTagItem, once } from "../card-sheet/edit-actions.js";
import {
  MAX_STATUS_TIER, currentSystemDraggable, itemEditDialog, logModification,
  parseTagOrStatus, setRollDirection, setStatusTier, statusDrop,
} from "../card-sheet/system-adapter.js";
import { sceneTagsReady } from "./strip-data.js";

const L = (key, data) => game.i18n.format(`MistHUD.sceneStrip.${key}`, data);

// ── Picking ──────────────────────────────────────────────────────────────────

/**
 * Click on a chip: characters and the scene go +, −, off; threats −, +, off.
 * Who may, and whose rolls it counts in: picks.js.
 * When the system refuses a direction (linked tags), a picked chip is cleared
 * instead of staying stuck halfway.
 * @param {Item} item  a tag or a status
 */
export function cyclePick(item) {
  const owner = item?.parent;
  if (!owner) return;
  const first   = owner.type === "threat" && !owner.is_scene_container?.() ? -1 : 1;
  const current = getSelectionDirection(item);
  // setRollDirection clears the item when it already has that direction.
  const refused = setRollDirection(item, current === 0 ? first : -first) === null;
  if (refused && current !== 0) setSelectionDirection(item, 0);
}

// ── One tag or status ────────────────────────────────────────────────────────

/** As the system's log writes a status: "wounded-2", "wounded-2.1" with pips. */
const statusString = s => `${s.name}-${s.system.tier}${+s.system.pips ? `.${s.system.pips}` : ""}`;

const logStatusEdit = (status, before) =>
  logModification(status.parent, "Edited", status, `${before} edited --> ${statusString(status)})`);

/** Put a status at `tier`; below 1 it is deleted. */
async function changeTier(status, tier) {
  if (tier < 1) return deleteItem(status);
  const before = statusString(status);
  await setStatusTier(status, tier);
  await logStatusEdit(status, before);
}

/** Burn a tag, or unburn a burned one (HTMLHandlers.burnTag / unburnTag). */
async function burn(tag, on) {
  await tag.parent.burnTag(tag.id, on ? 1 : 0);
  await logModification(tag.parent, on ? "Burned" : "Unburned", tag);
}

async function deleteItem(item) {
  const owner = item.parent;
  if (item.type === "status") {
    await logModification(owner, "Deleted", item, `tier ${item.system.tier}`);
    await owner.deleteStatus(item.id);
  } else {
    // The system's checks (subtags), then owner.deleteTag, which logs it.
    await deleteTagItem(owner, owner, item, { skipConfirm: true });
  }
}

/**
 * The entries of a chip's menu; none for who doesn't own the item. `edit` has
 * no `run`: it opens the text field.
 * @param {Item} item
 * @returns {{id: string, run?: () => Promise}[]}
 */
export function menuEntries(item) {
  if (!item?.isOwner) return [];
  const entries = [];
  const add = (id, run) => entries.push({ id, run: run && (() => once(item, run)) });
  // The collective status follows the collective size: the system keeps it.
  const fixed = item.type === "status" && !!item.system.specialType;
  if (item.type === "status" && !fixed) {
    const tier = Number(item.system.tier) || 0;
    if (tier < MAX_STATUS_TIER) add("tierUp", () => changeTier(item, tier + 1));
    add("tierDown", () => changeTier(item, tier - 1));
  }
  if (item.type === "tag") {
    if (Number(item.system.burn_state) > 0) add("unburn", () => burn(item, false));
    else if (item.isBurnable) add("burn", () => burn(item, true));
  }
  if (game.user.isGM) {
    if (item.system.hidden) add("show", () => item.setHidden(false));
    else add("hide", () => item.setHidden(true));
  }
  if (!fixed) {
    add("edit");
    add("delete", () => deleteItem(item));
  }
  return entries;
}

/** Middle click: the system's own edit dialog, for owners. */
export function openEditDialog(item) {
  if (!item?.isOwner) return;
  return once(item, async () => {
    if (item.type === "tag") return editTagItem(item);
    const before = statusString(item);
    await itemEditDialog(item);
    if (item.parent.items.has(item.id) && statusString(item) !== before) await logStatusEdit(item, before);
  });
}

// ── Adding and renaming ──────────────────────────────────────────────────────

function warnTwice(name) {
  ui.notifications.warn(L("tagExists", { name }));
  return false;
}

/** Whose items a group shows: its actor, or the scene's hidden one. */
async function ownerOf(group) {
  return group.scene ? (await sceneTagsReady)?.getSceneContainer() : group.actor;
}

const hasTag = (owner, name) => !!owner?.getStoryTags().some(t => t.name === name);

/**
 * The "+" field: "wounded-2" or "wounded 2" adds a status, which stacks on one
 * of the same name by the game's rules; anything else a story tag, once.
 * @returns {Promise<boolean>} false when refused: the field stays open
 */
export async function addTyped(group, text) {
  const { name, tier } = await parseTagOrStatus(text);
  const SceneTags = await sceneTagsReady;
  const owner = await ownerOf(group);
  if (!owner?.isOwner) return false;
  if (tier) {
    const stacks = !!owner.hasStatus(name);
    const status = group.scene
      ? await SceneTags.createSceneStatus(name, { tier })
      : await owner.addOrCreateStatus(name, { tier });
    // A status that stacks is logged by the system.
    if (status && !stacks) await logModification(owner, "Created", status, `tier  ${status.system.tier}`);
    return !!status;
  }
  const tag = group.scene ? await SceneTags.createSceneTag(name, true) : await owner.createStoryTag(name, true);
  if (!tag) return warnTwice(name);
  await logModification(owner, "Created", tag);
  return true;
}

/** What the field starts with to edit an item. */
export const typedForm = item => (item.type === "status" ? `${item.name}-${item.system.tier}` : item.name);

/**
 * The field on an existing tag or status: its new name and tier. Typing the
 * other form makes the other kind, which keeps its marks.
 * @returns {Promise<boolean>} false when refused
 */
export async function editTyped(item, text) {
  if (text.trim() === typedForm(item)) return true;
  const { name, tier } = await parseTagOrStatus(text);
  const owner = item.parent;
  if (!item.isOwner) return false;
  const status = item.type === "status";
  if (!tier && (status || item.name !== name) && hasTag(owner, name)) return warnTwice(name);

  if (status && tier) {
    const before = statusString(item);
    if (item.name !== name) await item.update({ name });
    if (Number(item.system.tier) !== tier) await setStatusTier(item, tier);
    await logStatusEdit(item, before);
    return true;
  }
  if (!status && !tier) {
    await item.update({ name });
    return true;
  }
  if (item.subtags?.length) {
    ui.notifications.warn(game.i18n.localize("MistHUD.cardSheet.deleteSubtagsFirst"));
    return false;
  }
  const { hidden, temporary, permanent, showcased, sceneId } = item.system;
  const marks = { hidden, temporary, permanent, showcased, sceneId };
  const created = tier
    ? await owner.createNewStatus(name, tier, 0, marks)
    : await owner.createStoryTag(name, false, marks);
  if (!created) return false;
  await logModification(owner, "Created", created, tier ? `tier  ${tier}` : undefined);
  await deleteItem(item);
  return true;
}

// ── Limits (GM) ──────────────────────────────────────────────────────────────

/** Show a danger's limit to the players, or hide it again (plan § 4.3). */
export function toggleLimit(actor, limitId) {
  if (!game.user.isGM || !actor) return;
  return once(actor, async () => {
    const shown = new Set(actor.getFlag(MODULE_ID, FLAG_KEYS.SHOWN_LIMITS) ?? []);
    if (!shown.delete(limitId)) shown.add(limitId);
    // Limits the danger no longer has are forgotten.
    const ids = actor.getSpectrums().map(limit => limit.id).filter(id => shown.has(id));
    await actor.setFlag(MODULE_ID, FLAG_KEYS.SHOWN_LIMITS, ids);
  });
}

// ── Names ────────────────────────────────────────────────────────────────────

/** Select a group's token and pan to it, if it is on the scene in view (owners, as in the system's window). */
export async function centreOn({ actor, token }) {
  const object = token?.object;
  if (!actor?.isOwner || !object?.center) return;
  // Foundry only selects tokens while a tool that can is in use.
  if (!canvas.tokens.active || !ui.controls.tool?.control) canvas.tokens.activate({ tool: "select" });
  object.control({ releaseOthers: true });
  await canvas.animatePan(object.center);
}

export async function openSheet({ actor }) {
  if (actor?.isOwner) await actor.sheet.render(true);
}

// ── Drops ────────────────────────────────────────────────────────────────────

const DROP_KINDS = { tag: "tag", "story-tag": "tag", status: "status" };

/**
 * What is being dropped, from any of the three kinds of drag: the system's
 * draggables (chat, the cards), our HUDs' and the status screen's chips, an
 * Item (the sidebar, a compendium). Null when it is no tag or status.
 * The event is read before the first await: it is empty after.
 */
async function readDrop(event) {
  const dragging = currentSystemDraggable();
  if (dragging) {
    const kind = DROP_KINDS[dragging.data("draggableType")];
    return kind && { kind, dragging, name: String(dragging.data("name") ?? ""), options: { ...dragging.data("options") } };
  }
  const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
  if (data?.type === "Item") {
    const item = await Item.implementation.fromDropData(data);
    const kind = DROP_KINDS[item?.type];
    return kind && { kind, name: item.name, source: item.parent, options: kind === "status" ? { tier: item.system.tier } : {} };
  }
  const kind = DROP_KINDS[data?.type];
  if (!kind) return null;
  const { name, tier, temporary, permanent } = data;
  return {
    kind, name: String(name ?? ""), sourceId: data.actorId,
    options: { ...(kind === "status" && { tier }), temporary: !!temporary, permanent: !!permanent },
  };
}

/** Drop a tag or a status on a group: a tag is added, a status goes through the system's drop dialog. */
export async function dropOnGroup(group, event) {
  const drop = await readDrop(event);
  const owner = await ownerOf(group);
  if (!drop?.name || !owner?.isOwner) return;
  // Back on the actor it came from. Unlinked tokens share their actor's id.
  if (drop.source === owner || (drop.sourceId === owner.id && !owner.isToken)) return;
  if (drop.kind === "tag" && hasTag(owner, drop.name)) return warnTwice(drop.name);
  if (drop.dragging && !group.scene) return dropOnActor(drop.dragging, owner);

  const options = drop.options;
  if (drop.kind === "status") {
    options.tier = Math.max(1, Number(options.tier) || 1);
    if (group.scene) await (await sceneTagsReady).statusDrop(drop.name, options);
    else await statusDrop(owner, drop.name, options);
  } else if (group.scene) await (await sceneTagsReady).createSceneTag(drop.name, true, options);
  else await owner.createStoryTag(drop.name, true, options);
}
