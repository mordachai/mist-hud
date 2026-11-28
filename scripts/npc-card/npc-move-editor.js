// npc-move-editor.js — the NPC card's move editor (docs/npc-card-plan.md
// § 3.2, phase 3). In edit mode each of the NPC's own moves is an editable
// block in place: name + hide-name eye, the kind pick list in the game's
// words, the header pick list, the text (a preview rendered through
// parseMoveText; a click turns it into a textarea that grows with the text),
// a "?" with the notation cheat sheet, trash ("Sure?"), a drag handle for the
// order (`sort`) and, on a threat, "+ consequence". Each group ends with a
// "+ move" of its kind. A new move starts with its name selected; left
// untouched and empty, it is deleted again (the deck's rule).
//
// The writes are the system's (§ 3.1.1): createNewGMMove(name, { subtype }),
// move.createSubMove(), move.update(...), deleteGMMove(id) after the
// threat sheet's ownsMove check; the order is the core's sort. A template's
// moves are never written here (§ 3.4): their edit button opens the template.
//
// Every action is an ApplicationV2 action: `this` is the MistNpcCardSheet.

import { getActiveSystem } from "../constants.js";
import { singleChoiceBox } from "../card-sheet/system-adapter.js";
import { once } from "../card-sheet/edit-actions.js";
import { moveKindOf } from "./npc-card-context.js";
import { NEW_NAMES, ownedNpc, sure } from "./npc-card-actions.js";

const L = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

export const MOVE_HELP_TEMPLATE = "modules/mist-hud/templates/npc-card/npc-move-help.hbs";

/** The drag type of a move being reordered. */
const DRAG_TYPE = "application/x-mist-hud-npc-move";

/** One of the NPC's own moves, from a control inside its block. */
function ownMoveAt(sheet, target) {
  const id = target.closest("[data-move-id]")?.dataset.moveId;
  const move = id ? sheet.actor.items.get(id) : null;
  return move?.type === "gmmove" ? move : null;
}

// ── Actions ──────────────────────────────────────────────────────────────────

/** "+ move" at the end of a group: a new move of that group's kind (CityThreatSheet._createGMMove, no dialog). */
async function addMove(event, target) {
  const actor = ownedNpc(this);
  const subtype = target.dataset.subtype;
  if (!actor || !game.user.isGM || !subtype) return;
  await once(this, async () => {
    const created = await actor.createNewGMMove("Unnamed Move", { subtype });
    if (created?.id) this.markNew(created.id);
  });
}

/** "+ consequence" on a threat (CityThreatSheet.#addSubMove). */
async function addConsequence(event, target) {
  const threat = ownMoveAt(this, target);
  if (!threat || !ownedNpc(this) || !game.user.isGM) return;
  await once(this, async () => {
    const created = await threat.createSubMove();
    if (created?.id) this.markNew(created.id);
  });
}

/** Trash, after "Sure?" (a right click: at once); its consequences go too (CityThreatSheet._deleteGMMove). */
async function deleteMove(event, target) {
  const actor = ownedNpc(this);
  const move = ownMoveAt(this, target);
  if (!actor || !move) return;
  if (!actor.ownsMove(move.id)) {
    ui.notifications.warn(L("MistHUD.npcCard.notOwnMove"));
    return;
  }
  if (!sure(event, target)) return;
  await once(this, () => actor.deleteGMMove(move.id));
}

/** The eye: show or hide the move's name. */
async function toggleMoveName(event, target) {
  const move = ownMoveAt(this, target);
  if (!move || !ownedNpc(this)) return;
  await move.update({ "system.hideName": !move.system.hideName });
}

/** The preview: write the text (the textarea takes its place). */
function editMoveText(event, target) {
  const box = target.closest(".mh-npc-move-text-edit");
  const area = box?.querySelector("textarea");
  if (!area) return;
  box.classList.add("editing");
  growTextarea(area);
  area.focus();
  area.setSelectionRange(area.value.length, area.value.length);
}

/** "?": the notation cheat sheet (en / pt-br), in a small window that stays open. */
async function moveHelp() {
  const game = getActiveSystem();
  const content = await foundry.applications.handlebars.renderTemplate(MOVE_HELP_TEMPLATE, {
    legend: game === "legend",
  });
  const id = "mh-npc-move-help";
  const open = foundry.applications.instances.get(id);
  if (open) {
    open.bringToTop?.();
    return;
  }
  await new foundry.applications.api.DialogV2({
    id,
    window: { title: L("MistHUD.npcCard.help.title"), icon: "fa-solid fa-circle-question" },
    classes: ["mh-cs-dialog", "mh-npc-help-dialog"],
    position: { width: 460 },
    content,
    buttons: [{ action: "close", label: L("Close"), icon: "fa-solid fa-xmark", default: true }],
  }).render({ force: true });
}

export const MOVE_EDIT_ACTIONS = {
  addMove,
  addConsequence,
  deleteMove: { handler: deleteMove, buttons: [0, 2] },
  toggleMoveName,
  editMoveText,
  moveHelp,
};

// ── Fields ───────────────────────────────────────────────────────────────────

/**
 * A move field changed: name, kind, header, text.
 * @returns {Promise<boolean>} whether the field was a move field
 */
export async function changeMoveField(sheet, el) {
  const field = el.dataset.npcField;
  if (!["moveName", "moveKind", "moveHeader", "moveText"].includes(field)) return false;
  const move = ownMoveAt(sheet, el);
  if (!move || !sheet.actor.isOwner) return true;
  switch (field) {
    case "moveName": {
      const name = el.value.trim();
      if (!name) {
        el.value = move.name;
        return true;
      }
      if (name !== move.name) await move.update({ name });
      return true;
    }
    case "moveHeader":
      if (el.value !== (move.system.header || "default")) await move.update({ "system.header": el.value });
      return true;
    case "moveText":
      if (el.value !== (move.system.description ?? "")) await move.update({ "system.description": el.value });
      else el.closest(".mh-npc-move-text-edit")?.classList.remove("editing");
      return true;
    case "moveKind":
      await changeMoveKind(sheet, move, el);
      return true;
  }
  return true;
}

/**
 * The kind pick list. City of Mist: the subtype. Otherscape / Legend: a
 * consequence is a hard move under a threat (superMoveId; the threat is
 * asked for when there are several), any other kind is not under one.
 */
async function changeMoveKind(sheet, move, select) {
  const game = getActiveSystem();
  const kind = select.value;
  const revert = () => { select.value = moveKindOf(move, game); };
  if (kind === moveKindOf(move, game)) return;
  if (game === "city-of-mist") {
    await move.update({ "system.subtype": kind });
    return;
  }
  if (kind !== "consequence") {
    await move.update({ "system.subtype": kind, "system.superMoveId": "" });
    return;
  }
  const threats = sheet.actor.items.filter(i => i.type === "gmmove" && i.id !== move.id
    && i.system.subtype === "soft" && !i.system.superMoveId);
  if (!threats.length) {
    ui.notifications.warn(L("MistHUD.npcCard.noThreatForConsequence"));
    revert();
    return;
  }
  const strip = html => String(html ?? "").replace(/<[^>]*>/g, "").trim();
  const parent = threats.length === 1 ? threats[0].id : await once(sheet, () => singleChoiceBox(
    threats.map(t => ({ id: t.id, data: [t.system.hideName ? strip(t.system.description).slice(0, 60) || t.name : t.name] })),
    L("MistHUD.npcCard.chooseThreat")));
  if (!parent) {
    revert();
    return;
  }
  await move.update({ "system.subtype": "hard", "system.superMoveId": parent });
}

// ── New moves and spectrums ──────────────────────────────────────────────────

/**
 * Focus left a new move or spectrum (`data-new`): left with its first name
 * and, for a move, no text, it goes away again; named, it is kept.
 */
export async function leaveNewItem(sheet, block) {
  const id = block?.dataset.moveId ?? block?.dataset.spectrumId;
  if (!id || id !== sheet.newId) return;
  const item = sheet.actor.items.get(id);
  sheet.newId = null;
  if (!item) return;
  const input = block.querySelector('input[data-npc-field="moveName"], input[data-npc-field="spectrumName"]');
  const typed = input?.value.trim() ?? "";
  const untouched = (!typed || NEW_NAMES.has(typed)) && NEW_NAMES.has(item.name);
  const empty = item.type !== "gmmove" || !String(item.system.description ?? "").trim();
  if (untouched && empty) await item.delete();
}

// ── Textareas that grow with their text ──────────────────────────────────────

/** Chromium sizes them in CSS (field-sizing: content): the script is the fallback. */
const CSS_SIZING = globalThis.CSS?.supports?.("field-sizing", "content") ?? false;

export function growTextarea(area) {
  if (CSS_SIZING || !area || !area.isConnected || !area.offsetParent) return;
  area.style.height = "auto";
  area.style.height = `${area.scrollHeight + 2}px`;
}

// ── Drag to reorder ──────────────────────────────────────────────────────────

/**
 * The drag handles of the own moves: a move dropped on another of the same
 * kind goes before or after it (the core's integer sort); a consequence
 * dropped on another threat's consequence, or on the threat itself, moves
 * under that threat (superMoveId). Bound once per window.
 */
export function bindMoveDrag(sheet) {
  const el = sheet.element;
  let dragging = null;
  const clear = () => {
    for (const m of el.querySelectorAll(".mh-npc-drop-before, .mh-npc-drop-after, .mh-npc-drop-into")) {
      m.classList.remove("mh-npc-drop-before", "mh-npc-drop-after", "mh-npc-drop-into");
    }
  };
  /** The drop target and where it goes, or null when it can't go there. */
  const placeOf = event => {
    const block = event.target.closest?.(".mh-npc-move-edit[data-sortable]");
    if (!block || !dragging || block.dataset.moveId === dragging) return null;
    if (block.querySelector(`[data-move-id="${CSS.escape(dragging)}"]`)) return null;
    const actor = sheet.actor;
    const moved = actor.items.get(dragging);
    const target = actor.items.get(block.dataset.moveId);
    if (!moved || !target) return null;
    const game = getActiveSystem();
    const movedKind = moveKindOf(moved, game);
    const targetKind = moveKindOf(target, game);
    const rect = block.getBoundingClientRect();
    const before = event.clientY < rect.top + Math.min(rect.height / 2, 24);
    if (movedKind === "consequence") {
      if (targetKind === "consequence") return { block, target, before, parent: target.system.superMoveId };
      if (targetKind === "soft") return { block, target: null, before: false, parent: target.id, into: true };
      return null;
    }
    if (movedKind !== targetKind) return null;
    // City of Mist sub-moves sort with their own subtype.
    return { block, target, before, parent: null };
  };

  el.addEventListener("dragstart", event => {
    const handle = event.target.closest?.(".mh-npc-drag");
    if (!handle) return;
    const block = handle.closest(".mh-npc-move-edit");
    dragging = block?.dataset.moveId ?? null;
    if (!dragging || !event.dataTransfer) return;
    event.stopPropagation();
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(DRAG_TYPE, dragging);
    event.dataTransfer.setData("text/plain", "");
    event.dataTransfer.setDragImage(block, 12, 12);
    block.classList.add("mh-npc-dragging");
  });
  el.addEventListener("dragend", () => {
    el.querySelector(".mh-npc-dragging")?.classList.remove("mh-npc-dragging");
    dragging = null;
    clear();
  });
  el.addEventListener("dragover", event => {
    if (!dragging) return;
    const place = placeOf(event);
    clear();
    if (!place) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    place.block.classList.add(place.into ? "mh-npc-drop-into" : place.before ? "mh-npc-drop-before" : "mh-npc-drop-after");
  });
  el.addEventListener("drop", event => {
    if (!dragging) return;
    const place = placeOf(event);
    const id = dragging;
    clear();
    if (!place) return;
    event.preventDefault();
    event.stopPropagation();
    void reorderMove(sheet, id, place);
  });
}

/** Write the new order (and the new threat of a consequence) in one update. */
async function reorderMove(sheet, id, { target, before, parent }) {
  const actor = sheet.actor;
  const moved = actor.items.get(id);
  if (!moved || !actor.isOwner) return;
  const game = getActiveSystem();
  const kind = moveKindOf(moved, game);
  const siblings = actor.items.filter(i => i.type === "gmmove" && i.id !== id && (parent
    ? i.system.subtype === "hard" && i.system.superMoveId === parent
    : moveKindOf(i, game) === kind));
  const updates = new Map();
  if (target || siblings.length) {
    const sorted = foundry.utils.performIntegerSort(moved, {
      target: target ?? siblings.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)).at(-1),
      siblings,
      sortBefore: target ? before : false,
    });
    for (const { target: doc, update } of sorted) updates.set(doc.id, { _id: doc.id, ...update });
  }
  if (parent && moved.system.superMoveId !== parent) {
    updates.set(id, { ...(updates.get(id) ?? { _id: id }), "system.superMoveId": parent });
  }
  if (updates.size) await actor.updateEmbeddedDocuments("Item", [...updates.values()]);
}
