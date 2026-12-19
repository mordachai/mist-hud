// system-adapter.js — the card sheet's ONLY door into city-of-mist internals.
//
// Everything the card sheet needs from the system that is not a document
// method (CityRoll, CityDialogs, CityHelpers, SelectedTagsAndStatus, the
// system character sheet) goes through this file. When the system renames or
// moves something, this is the one place to fix (plan § 9).
//
// The files are imported dynamically, from the same URL the system serves
// them from, so we get the system's own class instances; a static import of a
// missing file would stop the whole module from loading. A failure is
// reported once, the card sheet itself keeps working (the move bar does not).

import { getSelectionDirection, setSelectionDirection } from "../hud-state.js";
import { getActiveSystem } from "../constants.js";

const SYSTEM_FILES = {
  CityRoll:              "city-roll.js",
  CityHelpers:           "city-helpers.js",
  CityDialogs:           "city-dialogs.js",
  SelectedTagsAndStatus: "selected-tags.js",
  CityCharacterSheet:    "city-character-sheet.js",
  CityThreatSheet:       "city-threat-sheet.js",
  HTMLTools:             "tools/HTMLTools.js",
  CitySettings:          "settings.js",
  DragAndDrop:           "dragAndDrop.js",
  DocumentTools:         "tools/foundry-document-helpers.js",
};

const api = {};
const failures = [];

const ready = Promise.all(Object.entries(SYSTEM_FILES).map(async ([name, file]) => {
  try {
    const mod = await import(foundry.utils.getRoute(`systems/city-of-mist/module/${file}`));
    if (!mod[name]) throw new Error(`${file} has no export named ${name}`);
    api[name] = mod[name];
  } catch (e) {
    console.error(`Mist HUD | Card sheet: failed to load system file ${file}:`, e);
    failures.push(file);
  }
}));

/** The loaded system classes, once they are all in. */
async function systemApi() {
  await ready;
  if (failures.length) {
    ui.notifications.error(game.i18n.format("MistHUD.notify.systemLoadFailed", { files: failures.join(", ") }));
    return null;
  }
  return api;
}

// ── Moves ────────────────────────────────────────────────────────────────────

/** The system's move list for the active game (CityHelpers.getMoves()). */
export async function getMoves() {
  const sys = await systemApi();
  return sys?.CityHelpers.getMoves() ?? [];
}

/**
 * Roll a move exactly as the system character sheet does
 * (CityCharacterSheet._executeMove, system 4.5.3):
 *   1. Stop Holding Back: SHBDialog (City of Mist) / BlazeDialog (Otherscape, Legend)
 *   2. CityRoll.execMove with the system's selection → the system roll dialog
 *   3. clear the system's selection
 *   4. the move's effect_classes (MONOLOGUE, SESSION_END, FLASHBACK, DOWNTIME)
 *
 * @param {Actor}  actor
 * @param {string} moveId
 * @param {string} activeSystem  getActiveSystem()
 * @returns {Promise<boolean>} true when the roll went through
 */
export async function rollMove(actor, moveId, activeSystem) {
  const sys = await systemApi();
  if (!sys) return false;
  const { CityHelpers, CityDialogs, CityRoll, SelectedTagsAndStatus } = sys;

  const move = CityHelpers.getMoves().find(m => m.id === moveId);
  if (!move) throw new Error(`Mist HUD | Card sheet: move ${moveId} not found`);

  let options = {};
  if (move.system.subtype === "SHB") {
    if (activeSystem === "city-of-mist") {
      const newtype = await CityDialogs.SHBDialog(actor);
      if (!newtype) return false;
      options = { newtype };
    } else {
      const theme = await CityDialogs.BlazeDialog(actor);
      if (!theme) return false;
      options = { newtype: theme.getThemeType(), BlazeThemeId: theme.id };
    }
  }

  const selected = SelectedTagsAndStatus.getPlayerActivatedTagsAndStatus();
  const roll = await CityRoll.execMove(moveId, actor, selected, options);
  if (roll == null) return false;

  SelectedTagsAndStatus.clearAllActivatedItems();
  await runMoveEffects(actor, move);
  return true;
}

/**
 * The move effects live as methods on the system character sheet
 * (monologue, sessionEnd, flashback, downtime). They only use `this.actor`
 * and each other, no private fields and no rendered sheet, so they are run
 * on a bare object built on that class's prototype, with `actor` set: the
 * system's own code runs, nothing is rendered and nothing is registered on
 * the actor's apps.
 */
async function runMoveEffects(actor, move) {
  const { CityCharacterSheet } = api;
  const host = Object.create(CityCharacterSheet.prototype, {
    actor: { value: actor, enumerable: true },
  });
  const methods = { DOWNTIME: "downtime", MONOLOGUE: "monologue", SESSION_END: "sessionEnd", FLASHBACK: "flashback" };
  for (const effect of move.effect_classes ?? []) {
    const method = methods[effect];
    if (method && typeof host[method] === "function") await host[method]();
  }
}

// ── Change log ───────────────────────────────────────────────────────────────

/**
 * Add an entry to the system's change log (the GM's modification log), as
 * the system sheet's handlers do after their writes.
 * @param {Actor}  actor
 * @param {string} message  already localized
 * @param {Item}   [object] the item the change is about
 * @param {string} [after]  the text the system adds after the item (amounts, tiers)
 */
export async function logModification(actor, message, object = null, after) {
  const sys = await systemApi();
  if (!sys) return;
  try {
    if (after === undefined) await sys.CityHelpers.modificationLog(actor, message, object);
    else await sys.CityHelpers.modificationLog(actor, message, object, after);
  } catch (e) {
    console.warn("Mist HUD | Card sheet: change log entry failed:", e);
  }
}

// ── The encounter ────────────────────────────────────────────────────────────

/**
 * Put a token in the encounter, or take it out, as the system's token tooltip
 * does (CityHelpers.toggleCombat). The system makes an encounter when there is none.
 * @param {Token} token
 */
export async function toggleEncounter(token) {
  const sys = await systemApi();
  if (!sys) return;
  await sys.CityHelpers.toggleTokensCombatState([token]);
  await (token.document.inCombat ? sys.CityHelpers.playTagOn() : sys.CityHelpers.playTagOff());
}

// ── Dialogs (edit mode, phase 3) ─────────────────────────────────────────────

/**
 * The system's yes/no box (HTMLTools.confirmBox).
 * @param {string} title
 * @param {string} text
 * @param {object} [options]
 * @param {"false"|"true"|"reject"} [options.onClose]  what closing the box means;
 *   "reject" (the system's choice for its weakness-improvement questions)
 *   makes this return null, so the caller aborts the whole action.
 * @returns {Promise<boolean|null>}
 */
export async function confirmBox(title, text, { onClose } = {}) {
  const sys = await systemApi();
  if (!sys) return false;
  try {
    return await sys.HTMLTools.confirmBox(title, text, onClose ? { onClose } : {});
  } catch {
    return null;
  }
}

/**
 * The system's single-choice list (HTMLTools.singleChoiceBox).
 * @param {{id: string, data: string[], description?: string}[]} list
 * @param {string} header
 * @returns {Promise<string|null|undefined>} the chosen id
 */
export async function singleChoiceBox(list, header) {
  const sys = await systemApi();
  if (!sys) return null;
  return sys.HTMLTools.singleChoiceBox(list, header);
}

/** Pick a themebook or theme kit for a new theme (CityDialogs.themeBookSelector). */
export async function themeBookSelector(actor) {
  const sys = await systemApi();
  if (!sys) return null;
  if (actor.type !== "threat") return sys.CityDialogs.themeBookSelector(actor);

  // The native themebook dialog doesn't settle when dismissed from its header.
  // Use the system's close-safe choice box and keep its book and kit rules.
  const used = new Set(actor.getThemes().map(theme => theme.getThemebookOrTK()?.name));
  const books = [...globalThis.CityDB.themebooks].sort((a, b) =>
    a.displayedName.localeCompare(b.displayedName) || Number(!!b.system.free_content) - Number(!!a.system.free_content));
  const choices = new Map();
  for (const book of books) {
    if (choices.has(book.name) || (used.has(book.name) && !book.name.includes("Crew"))) continue;
    choices.set(book.name, book);
  }
  const entries = [...choices].map(([name, book]) => ({ id: `book:${name}`, data: [book.displayedName] }));
  entries.push({ id: "kit", data: [game.i18n.localize("CityOfMist.dialog.themebook_select.themekit")] });
  const choice = await sys.HTMLTools.singleChoiceBox(entries, game.i18n.localize("MistHUD.npcCard.chooseThemebook"));
  if (choice === "kit") return sys.CityDialogs.createThemeKitDialog(actor);
  return choices.get(choice?.slice(5)) ?? null;
}

/**
 * The themebook's unanswered tag questions, or its unchosen improvements
 * (CityDialogs.improvementOrTagChoiceList).
 * @param {Actor}  owner     the theme's actor
 * @param {Item}   theme
 * @param {"tag"|"improvement"} itemType
 * @param {"power"|"weakness"} [subtype]  tags only
 * @returns {Promise<string|null>} the question letter or improvement number
 */
export async function tagOrImprovementChoice(owner, theme, itemType, subtype) {
  const sys = await systemApi();
  if (!sys) return null;
  return sys.CityDialogs.improvementOrTagChoiceList(owner, theme, itemType, subtype);
}

/** The system's item edit dialog (CityDialogs.itemEditDialog): tags, themebooks, kits. */
export async function itemEditDialog(item) {
  const sys = await systemApi();
  if (!sys) return null;
  return sys.CityDialogs.itemEditDialog(item);
}

/** The system's status addition/subtraction dialog, used by the NPC card. */
export async function adjustStatus(status, subtract) {
  const title = game.i18n.localize(subtract ? "MistHUD.npcCard.decreaseStatus" : "MistHUD.npcCard.increaseStatus");
  const html = await foundry.applications.handlebars.renderTemplate(
    "systems/city-of-mist/templates/dialogs/status-addition-dialog.html", { status, data: status.system });
  const template = document.createElement("template");
  template.innerHTML = html;
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title },
    classes: getActiveSystem() === "otherscape" ? ["mh-cs-dialog"] : [],
    content: template.content.querySelector("form").innerHTML,
    buttons: [
      ...Array.from({ length: 6 }, (_, index) => ({
        action: String(index + 1),
        label: String(index + 1),
        callback: (_event, button) => ({ name: button.form.querySelector(".status-name-input").value, tier: index + 1 }),
      })),
      { action: "cancel", label: "Cancel", default: true },
    ],
  });
  if (!result?.tier) return;
  const { name, tier } = result;
  if (subtract) await status.subtractStatus(tier, name);
  else await status.addStatus(tier, { newName: name, tier });
}

/** The system's item dialog for improvements (CityHelpers.itemDialog). */
export async function itemDialog(item) {
  const sys = await systemApi();
  if (!sys) return null;
  return sys.CityHelpers.itemDialog(item);
}

/**
 * The card sheet's improvement dialog (fixes phase 3): the fields the
 * system's improvement sheet (templates/items/improvement.html) shows for a
 * chosen improvement (description, choice, uses) in the module's look.
 * The choice is a core move for THEME_DYN_SELECT improvements (the system's
 * own list), free text otherwise; Save writes system.choice_item as the
 * system sheet does. An improvement not chosen from a themebook (a custom
 * one, with name, uses, flags and description to fill in) still opens the
 * system's sheet, which has every field.
 * @returns {Promise<Item|null>}
 */
export async function improvementDialog(imp) {
  const sys = await systemApi();
  if (!sys) return null;
  if (!imp.system.chosen) return sys.CityHelpers.itemDialog(imp);
  const moves = imp.choiceType === "core_move"
    ? Object.fromEntries(sys.CityHelpers.getMoves()
        .filter(m => m.system.category == "Core")
        .map(m => [m.name, m.name]))
    : null;
  const max = Number(imp.system.uses?.max) || 0;
  const content = await foundry.applications.handlebars.renderTemplate(
    "modules/mist-hud/templates/card-sheet/improvement-dialog.hbs", {
      uid:         `mh-cs-imp-${imp.id}`,
      description: imp.description ?? "",
      choiceLabel: game.i18n.localize("CityOfMist.terms.choice"),
      moves,
      choice:      imp.system.choice_item ?? "",
      uses:        max > 0 ? { current: imp.system.uses?.current ?? 0, max } : null,
    });
  const choice = await foundry.applications.api.DialogV2.wait({
    window:   { title: String(imp.displayedName ?? imp.name), icon: "fa-solid fa-up-long" },
    classes:  ["mh-cs-dialog", "mh-cs-imp-dialog"],
    position: { width: 420 },
    content,
    buttons: [
      {
        action: "save", label: game.i18n.localize("MistHUD.cardSheet.improvementDialog.save"),
        icon: "fa-solid fa-check", default: true,
        callback: (_event, button) => ({ choice: String(button.form.elements.choice?.value ?? "").trim() }),
      },
      { action: "cancel", label: game.i18n.localize("Cancel"), icon: "fa-solid fa-xmark" },
    ],
    rejectClose: false,
  });
  // Cancel and close give the action name or null: only Save gives an object.
  if (choice && typeof choice === "object" && choice.choice !== (imp.system.choice_item ?? "")) {
    await imp.update({ "system.choice_item": choice.choice });
  }
  return imp;
}

/** The system setting "award an improvement for a second weakness tag" (no question asked). */
export async function autoAwardImpForWeakness() {
  const sys = await systemApi();
  return !!sys?.CitySettings.autoAwardImpForWeakness();
}

/** Every build-up improvement the active game offers (CityHelpers.getBuildUpImprovements). */
export async function buildUpImprovementChoices() {
  const sys = await systemApi();
  return sys?.CityHelpers.getBuildUpImprovements() ?? [];
}

/**
 * Where a dropped themebook or theme kit goes, as the system sheet asks
 * (CitySheet.getCreationLocation): a main theme or an extra. Only player
 * characters are asked; anyone else gets a main theme.
 * @returns {Promise<"main"|"extra"|undefined>}
 */
export async function creationLocation(actor) {
  if (!actor.isPC?.()) return "main";
  const choices = [
    { id: "main",  data: [game.i18n.localize("CityOfMist.terms.mainTheme")] },
    { id: "extra", data: [game.i18n.localize("CityOfMist.terms.extra")] },
  ];
  const choice = await singleChoiceBox(choices, game.i18n.localize("MistHUD.cardSheet.chooseThemeLocation"));
  return choice === "main" || choice === "extra" ? choice : undefined;
}

/**
 * Post an improvement to chat with its "Use" button, as the system sheet's
 * improvement name does (CityActorSheet._sendImprovementToChat), and spend a
 * use when the player sends it. The question is the card sheet's own dialog
 * (.mh-cs-dialog, user 2026-11-21: the system's box showed its old
 * improvement CSS); the chat message is the system's (CityHelpers.sendToChat
 * with its improvement-chat-description template).
 * @param {Actor} speaker  the sheet's character
 * @param {Item}  imp
 */
export async function sendImprovementToChat(speaker, imp) {
  const sys = await systemApi();
  if (!sys) return false;
  const html = await foundry.applications.handlebars.renderTemplate(
    "systems/city-of-mist/templates/improvement-chat-description.html",
    { improvement: imp, data: imp.system });
  const uses = imp.getImprovementUses();
  const limited = uses < 9999;
  const esc = foundry.utils.escapeHTML ?? (s => s);
  const choice = imp.system.choice_item ? ` (${imp.system.choice_item})` : "";
  const content = `<div class="mh-cs-imp-dialog-body">
    <p class="mh-cs-imp-dialog-desc">${esc(String(imp.description ?? ""))}</p>
  </div>`;
  const label = limited
    ? game.i18n.format("MistHUD.cardSheet.improvementDialog.use", { uses })
    : game.i18n.localize("CityOfMist.command.use");
  const action = await foundry.applications.api.DialogV2.wait({
    window:   { title: `${imp.displayedName ?? imp.name}${choice}`, icon: "fa-solid fa-up-long" },
    classes:  ["mh-cs-dialog", "mh-cs-imp-dialog"],
    position: { width: 420 },
    content,
    buttons: [
      { action: "use", label, icon: "fa-solid fa-check", default: uses > 0, disabled: uses <= 0 },
      { action: "cancel", label: game.i18n.localize("Cancel"), icon: "fa-solid fa-xmark", default: uses <= 0 },
    ],
    rejectClose: false,
  });
  if (action !== "use") return false;
  const sender = { actor: speaker.id, alias: speaker.getDisplayedName?.() ?? speaker.name };
  await sys.CityHelpers.sendToChat(html, sender);
  if (limited) await imp.decrementImprovementUses();
  return true;
}

/** A status dropped on the sheet: merged into a status of the same name, as the system does. */
export async function statusDrop(actor, name, options) {
  const sys = await systemApi();
  if (!sys) return;
  return sys.DragAndDrop.statusDrop(actor, name, options);
}

// ── tags-deck (phase 5) ──────────────────────────────────────────────────────

/**
 * A click on box `box` (1-based) of a status card, in the system's status
 * model:
 *  - classic: the status gets that many boxes checked (the system's
 *    `status.setBoxesChecked`: tier and pips); clicking the last checked
 *    box unchecks it, but a status keeps at least one box (delete removes it);
 *  - mist-engine: only the boxes holding a tier number count; that tier's
 *    box is toggled (StatusMath.binaryToggle), unless it was the last one.
 *  - single (Legend, user 2026-11-20; Otherscape): the card shows only the
 *    current tier; a click sets the status to that box's tier, a click on the
 *    current tier lowers it by one (not below 1). The lower boxes, not shown,
 *    stay marked: they count when the next status stacks (user, 2026-12-19).
 * @param {Item}     status
 * @param {number}   box        1-based
 * @param {number[]} tierBoxes  the box holding each tier's number
 * @param {{single?: boolean}} [options]
 * @returns {Promise<boolean>} true when the status changed
 */
export async function setStatusBoxes(status, box, tierBoxes, { single = false } = {}) {
  const mistEngine = api.CitySettings?.isOtherscapeStatuses?.() ?? false;
  const math = globalThis.StatusMath;
  if (single) {
    const tier = tierBoxes.indexOf(box) + 1;
    if (tier < 1) return false;
    const current = Number(status.system.tier) || 0;
    const target = Math.max(1, tier === current ? tier - 1 : tier);
    if (target === current) return false;
    await setStatusTier(status, target);
    return true;
  }
  if (mistEngine && math?.binaryToggle) {
    const index = tierBoxes.indexOf(box);
    if (index < 0) return false;
    const { tier, pips } = math.binaryToggle(status.system, index);
    if (!tier) return false;
    await status.update({ "system.tier": tier, "system.pips": pips });
    return true;
  }
  const current = Number(status.boxesChecked) || 0;
  const target = Math.max(1, box === current ? box - 1 : box);
  if (target === current) return false;
  await status.setBoxesChecked(target);
  return true;
}

/** The highest tier a status card has a box for. */
export const MAX_STATUS_TIER = 6;

/**
 * Set a status to a tier and keep its boxes right, in the system's status
 * model. A bare setTier would clear the lower boxes. The scene strip
 * (docs/scene-strip-plan.md § 6) and the one-box status cards use it.
 *  - down: the system's own subtraction (mist-engine: every mark moves down);
 *  - up, mist-engine: the tier's box is marked, the lower ones stay;
 *  - up, classic: the boxes up to that tier's number.
 * @param {Item}   status
 * @param {number} tier  1 to MAX_STATUS_TIER
 */
export async function setStatusTier(status, tier) {
  await systemApi();
  const math = globalThis.StatusMath;
  const current = Number(status.system.tier) || 0;
  if (tier === current) return;
  let boxes;
  if (tier < current) boxes = math.subtract(status.system, current - tier);
  else if (api.CitySettings?.isOtherscapeStatuses?.()) boxes = math.binaryToggle(status.system, tier - 1);
  else return status.setBoxesChecked(1 + (tier * (tier - 1)) / 2);
  await status.update({ "system.tier": boxes.tier, "system.pips": boxes.pips });
}

/**
 * What a typed "wounded-2", "wounded 2" or "torch" means, by the system's own
 * rule (CityHelpers.isStatusParseable): a status has a tier, a tag none. The
 * rule also takes an X for a tier; typed here, that is part of a tag's name.
 * A status gets hyphens for its spaces, as the system's dialog and texts write it.
 * @returns {Promise<{name: string, tier: number|null}>}
 */
export async function parseTagOrStatus(text) {
  const typed = String(text ?? "").trim();
  const sys = await systemApi();
  const name = typed.slice(0, -2).trim();
  if (!name || !/\d$/.test(typed) || !sys?.CityHelpers.isStatusParseable(typed)) return { name: typed, tier: null };
  return { name: sys.CityHelpers.replaceSpaces(name), tier: Math.min(Math.max(Number(typed.at(-1)), 1), MAX_STATUS_TIER) };
}

/**
 * Which tier boxes of a status are checked, in the system's status model:
 *  - classic (City of Mist): the boxes fill in a row, `status.boxesChecked`
 *    of them (tier t = 1, 2, 4, 7, 11, 16 boxes, plus its pips);
 *  - mist-engine (the statusAdditionSystem setting): one box per tier, each
 *    on or off (StatusMath.statusBoxesME), shown in the box of that tier's
 *    number.
 *  - single (Legend): only the box of the current tier.
 * @param {Item}     status
 * @param {number[]} tierBoxes  the box (1-based) holding each tier's number, e.g. [1, 2, 4, 7, 11, 16]
 * @param {{single?: boolean}} [options]
 * @returns {boolean[]} one entry per box (tierBoxes.at(-1) boxes)
 */
export function statusBoxes(status, tierBoxes, { single = false } = {}) {
  const total = tierBoxes.at(-1) ?? 0;
  const boxes = new Array(total).fill(false);
  if (!status) return boxes;
  if (single) {
    const tier = Number(status.system?.tier) || 0;
    if (tier >= 1 && tierBoxes[tier - 1]) boxes[tierBoxes[tier - 1] - 1] = true;
    return boxes;
  }
  const mistEngine = api.CitySettings?.isOtherscapeStatuses?.() ?? false;
  const math = globalThis.StatusMath;
  if (mistEngine && math?.statusBoxesME) {
    math.statusBoxesME(status.system).forEach((on, i) => {
      if (on && tierBoxes[i]) boxes[tierBoxes[i] - 1] = true;
    });
    return boxes;
  }
  const checked = Math.min(total, Math.max(0, Number(status.boxesChecked) || 0));
  for (let i = 0; i < checked; i++) boxes[i] = true;
  return boxes;
}

/**
 * A deck card's + / − (fixes 2026-11-19, phase 2): select a status or a
 * story tag for the next roll in that direction, as the system's
 * SelectedTagsAndStatus does (system 4.5.3): the same direction again clears
 * it, the other one switches it. The system counts a selected status as
 * ±tier, a tag as ±1. The system's checks run first; an open roll or review
 * dialog may take the item instead. Burned tags can't be selected.
 * @param {Item}   doc        a status or a tag
 * @param {number} direction  1 or -1
 * @returns {number|null} the item's direction now (1, -1, 0), or null if refused
 */
export function setRollDirection(doc, direction) {
  const sts = selectionApi();
  if (!sts || !doc || (direction !== 1 && direction !== -1)) return null;
  if (doc.type === "tag" && !isTagSelectable(doc)) return null;
  const target = getSelectionDirection(doc) === direction ? 0 : direction;
  if (target !== 0 && !sts.checkValidityForSelect(doc, target)) return null;
  if (!setSelectionDirection(doc, target)) return null;
  playTagSound(target !== 0);
  return target;
}

/**
 * A selected status changed tier: the system keeps the amount it had when it
 * was selected (SelectedTagsAndStatus.toActivatedTagFormat, system 4.5.3), so
 * the totals and the roll would still count the old tier. Its entry in the
 * system's selection is set to ±(new tier), keeping its direction, and the
 * system's selection-change hook is fired so everything showing the
 * selection follows. Client-local, like the selection itself.
 * @param {Item} status
 * @returns {boolean} true when the selection changed
 */
export function syncSelectedStatusTier(status) {
  if (status?.type !== "status" || !status.parent) return false;
  const tokenId = status.parent.token?.id ?? status.parent.tokenId ?? "";
  const row = getSystemSelection().find(r => r.id === status.id && (r.tokenId || "") === (tokenId || ""));
  if (!row) return false;
  const sign = Number(row.amount) < 0 ? -1 : 1;
  const amount = sign * Math.max(0, Number(status.system?.tier) || 0);
  if (amount === Number(row.amount)) return false;
  row.amount = amount;
  Hooks.callAll("TagOrStatusSelectChange");
  return true;
}

/**
 * Draggable tags and statuses (chat cards, scene tags…; the system marks
 * them `.draggable` and adds `.dragging` while they move), as the system
 * sheet's DragAndDrop.addDragFunctionality(html): makes `.draggable`
 * elements inside `element` draggable the system's way.
 */
export async function addDragFunctionality(element) {
  const sys = await systemApi();
  if (!sys || !element) return;
  sys.DragAndDrop.addDragFunctionality($(element));
}

/** The system draggable being dragged right now (`.dragging`), if exactly one. */
export function currentSystemDraggable() {
  const dragging = $(document).find(".dragging");
  return dragging.length === 1 ? dragging : null;
}

/**
 * Drop a system draggable on the actor (CitySheet._dragDropEvent →
 * DragAndDrop.dropDraggableOnActor): a tag becomes a story tag, a status is
 * created or merged through the system's status drop dialog.
 */
export async function dropDraggableOnActor(dragging, actor) {
  const sys = await systemApi();
  if (!sys) return;
  return sys.DragAndDrop.dropDraggableOnActor(dragging, actor);
}

/**
 * Post a GM move for `actor` (the threat sheet's `.gmmove-select`): the
 * system's preview box, then the move in chat with its tags and statuses
 * applied (CityItem#GMMovePopUp → actor.executeGMMove). A template's move
 * is posted for this actor.
 */
export async function postGMMove(move, actor) {
  if (typeof move?.GMMovePopUp !== "function") return;
  return move.GMMovePopUp(actor);
}

/**
 * Apply an auto-apply status of a move text (`||name-N||`) to the actor, as
 * the system does when the move runs (CityHelpers.processTextTagsStatuses:
 * actor.addOrCreateStatus with `autoApply`).
 */
export async function applyAutoStatus(actor, name, tier) {
  if (typeof actor?.addOrCreateStatus !== "function") return;
  return actor.addOrCreateStatus(name, { autoApply: true, tier });
}

/**
 * The active game's own terms for the build-up track, localized
 * (SystemModule.active.gameTerms(): City of Mist "Moment of Evolution",
 * "Build Up Points"; Otherscape "Evolution Points"…).
 * @returns {{evolution: string, buildUpPoints: string}}
 */
export function gameTerms() {
  let terms = {};
  try { terms = globalThis.SystemModule?.active?.gameTerms?.() ?? {}; } catch { terms = {}; }
  const loc = key => (key ? game.i18n.localize(key) : "");
  return {
    evolution:     loc(terms.evolution) || game.i18n.localize("MistHUD.cardSheet.buildUpImprovements"),
    buildUpPoints: loc(terms.buildUpPoints) || game.i18n.localize("CityOfMist.terms.buildup"),
  };
}

/**
 * The system's delete / replace / cancel choice for a theme
 * (CitySheet.themeDeleteChoicePrompt, a V1 Dialog), rebuilt as a DialogV2
 * with the system's own labels. "replace" awards build-up points.
 * @returns {Promise<"delete"|"replace"|null>}
 */
export async function themeDeleteChoice(themeName) {
  const name = foundry.utils.escapeHTML?.(themeName) ?? Handlebars.escapeExpression(themeName);
  const loc = key => game.i18n.localize(`CityOfMist.dialog.actorSheet.deleteTheme.option.${key}`);
  const choice = await foundry.applications.api.DialogV2.wait({
    window:  { title: game.i18n.format("MistHUD.cardSheet.deleteThemeTitle", { name: themeName }) },
    classes: ["mh-cs-dialog"],
    content: `<p>${game.i18n.format("MistHUD.cardSheet.deleteThemeChoice", { name })}</p>`,
    buttons: [
      { action: "delete",  label: loc(0), icon: "fa-solid fa-trash" },
      { action: "replace", label: loc(1), icon: "fa-solid fa-arrows-rotate", default: true },
      { action: "cancel",  label: loc(2), icon: "fa-solid fa-xmark" },
    ],
    rejectClose: false,
  });
  return choice === "delete" || choice === "replace" ? choice : null;
}

// ── Selection ────────────────────────────────────────────────────────────────

/** The system's current tag/status selection (this client only). */
export function getSystemSelection() {
  return globalThis.SelectedTagsAndStatus?.getPlayerActivatedTagsAndStatus?.() ?? [];
}

/** The system's selection class: the loaded module, or the global it also sets. */
const selectionApi = () => api.SelectedTagsAndStatus ?? globalThis.SelectedTagsAndStatus ?? null;

/**
 * Whether the system lets this tag be selected at all: the system sheet binds
 * selection on `.name:not(.burned-tag)`, and `burned-tag` is any burn_state
 * above 0 (to burn or burned).
 */
export function isTagSelectable(tag) {
  return !!tag && !(Number(tag.system?.burn_state) > 0);
}

/**
 * Click on a tag name, as the system sheet's SelectedTagsAndStatus
 * ._selectTagHandler (system 4.5.3): the direction is the tag's default one
 * (power and the character's story tags +1, weakness −1), reversed on a right
 * click; the same direction again clears it, the other one switches it.
 * The system's checks run first (loadout not loaded, linked tags), so a
 * refused click leaves the selection as it was; an open roll or tag review
 * dialog may take the tag instead (preTagOrStatusSelected), as on the system
 * sheet. Plays the system's tag on / off sound.
 * @param {Item}    tag
 * @param {Actor}   owner     the tag's actor (the character, a crew, a danger)
 * @param {boolean} invert    right click
 * @returns {number|null} the tag's direction now (1, -1, 0), or null if refused
 */
export function toggleTagSelection(tag, owner, invert = false) {
  const sts = selectionApi();
  if (!sts || !isTagSelectable(tag)) return null;
  let direction = sts.getDefaultTagDirection(tag, owner) || -1;
  if (invert) direction *= -1;
  const target = getSelectionDirection(tag) === direction ? 0 : direction;
  if (target !== 0 && !sts.checkValidityForSelect(tag, target)) return null;
  if (!setSelectionDirection(tag, target)) return null;
  playTagSound(target !== 0);
  return target;
}

/** The system's tag on / off sound; not awaited (it waits for the browser's audio unlock). */
function playTagSound(on) {
  const helpers = api.CityHelpers;
  try { void (on ? helpers?.playTagOn?.() : helpers?.playTagOff?.())?.catch?.(() => {}); }
  catch { /* no sound */ }
}

// ── "Open system sheet" fallback (plan § 6.2, route 3) ───────────────────────

const systemSheets = new WeakMap();
const NO_FLIPS = Object.freeze([false, false, false, false, false, false, false, false]);

/**
 * The system's templates read `actor.sheet.flipped[n]` (setFlipped helper),
 * and `actor.sheet` is the card sheet when it is the actor's sheet. Give them
 * the flip state of the system sheet we opened, so its own flip buttons keep
 * working across re-renders.
 */
export function systemSheetFlips(actor) {
  return systemSheets.get(actor)?.flipped ?? NO_FLIPS;
}

/**
 * The actor's clue journal: the questions and answers of used clues, kept
 * by the system as "journal" items (actor.clueJournal, filled by
 * actor.addClueJournal, shown in the system sheet's Clues tab).
 * @param {Actor} actor
 * @returns {{id: string, question: string, answer: string}[]}
 */
export function clueJournal(actor) {
  return (actor?.clueJournal ?? []).map(j => ({
    id:       j.id,
    question: j.system?.question ?? "",
    answer:   j.system?.answer ?? "",
  }));
}

/** Whether an item is a clue journal entry. */
export function isClueJournalEntry(item) {
  return item?.type === "journal" || item?.system?.type === "journal";
}

/** Delete a clue journal entry, as the system sheet does (actor.deleteClue). */
export async function deleteClueJournalEntry(actor, id) {
  return actor?.deleteClue?.(id);
}

// ── NPC card edit mode (npc-card plan § 3.1) ─────────────────────────────────

/**
 * Change one starting tag or status of a threat (system.defaultTags /
 * system.defaultStatuses) in place, as the threat sheet does
 * (DocumentTools.arrayUpdate: #onDefaultHideToggle, #onDefaultTagChange).
 * @param {Actor}  actor
 * @param {"tag"|"status"} kind
 * @param {number} index
 * @param {object} changes  merged into the entry
 */
export async function updateDefaultEntry(actor, kind, index, changes) {
  const sys = await systemApi();
  if (!sys) return null;
  const path = kind === "status" ? "system.defaultStatuses" : "system.defaultTags";
  return sys.DocumentTools.arrayUpdate(actor, path, index, entry => {
    const plain = typeof entry?.toObject === "function" ? entry.toObject() : { ...entry };
    return { ...plain, ...changes };
  });
}

/**
 * The world's danger templates this threat can take: every template but
 * itself and those it has (CityThreatSheet._addTemplate, CityHelpers.dangerTemplates).
 * @returns {Promise<{id: string, data: string[], description: string}[]>}
 */
export async function dangerTemplateChoices(actor) {
  const sys = await systemApi();
  if (!sys) return [];
  let list = [];
  try { list = sys.CityHelpers.dangerTemplates ?? []; } catch { list = []; }
  return list
    .filter(t => t && t.id !== actor.id && !actor.hasTemplate?.(t.id))
    .map(t => ({ id: t.id, data: [t.name], description: t.system?.description ?? "" }));
}

/** A threat by id, as the system's "jump to template" finds it (CityThreatSheet._jumpToTemplate). */
export async function threatById(id) {
  const sys = await systemApi();
  if (!sys || !id) return null;
  try {
    return sys.CityHelpers.getAllActorsByType("threat").find(a => a.id === id) ?? null;
  } catch {
    return game.actors.get(id) ?? null;
  }
}

/** The system's own sheet class per actor type (the crew card: crews; the NPC card: threats). */
const SYSTEM_SHEET_CLASS = { character: "CityCharacterSheet", crew: "CityCrewSheet", threat: "CityThreatSheet" };

/** The system sheet class registered for this type, by name; else the one we imported. */
function systemSheetClass(sys, type) {
  const name = SYSTEM_SHEET_CLASS[type] ?? "CityCharacterSheet";
  const registered = Object.values(CONFIG.Actor.sheetClasses[type] ?? {}).find(s => s.cls?.name === name)?.cls;
  return registered ?? sys[name] ?? sys.CityCharacterSheet;
}

/**
 * Open the system's own sheet for this actor (character or threat), whatever
 * sheet is set as the actor's default. One instance per actor, reused.
 */
export async function openSystemSheet(actor) {
  const sys = await systemApi();
  if (!sys) return;
  actor = liveActor(actor);
  if (!actor) return;
  let sheet = systemSheets.get(actor);
  if (!sheet) {
    const SheetClass = systemSheetClass(sys, actor.type);
    sheet = new SheetClass(actor);
    systemSheets.set(actor, sheet);
  }
  // Already open: bring it forward. A first render has no element yet
  // (bringToTop would throw); it opens on top anyway.
  const open = !!sheet.rendered;
  sheet.render(true);
  if (open) sheet.bringToTop?.();
}

/**
 * The actor a sheet should work on now: a token actor whose token was since
 * linked to its actor (its delta gone) is stale, the world actor is the live one.
 */
export function liveActor(actor) {
  const token = actor?.parent;
  if (token?.documentName === "Token" && !token.delta) return game.actors.get(actor.id) ?? null;
  return actor;
}

// A token switched to "Link Actor Data" (or to another actor): Foundry closes
// the world actor's sheets but not the old token actor's. Those windows (the
// system's threat sheet, the cards) would save to a token that no longer has
// its own data when closed ("Cannot read properties of null (reading 'id')"
// in #adjustActorDeltaRequest). Close them without saving.
Hooks.on("updateToken", (token, changed) => {
  if (!("actorLink" in changed) && !("actorId" in changed)) return;
  const stale = app => {
    const doc = app.document ?? app.object;
    return doc?.documentName === "Actor" && doc.parent === token && doc !== token.actor;
  };
  for (const app of Object.values(ui.windows)) {
    if (stale(app)) app.close({ submit: false });
  }
  for (const app of foundry.applications.instances.values()) {
    if (stale(app)) app.close({ submit: false });
  }
});
