// npc-card-actions.js — the NPC card's edit mode (docs/npc-card-plan.md § 3,
// phase 3): everything is edited on the card itself while it is unlocked.
//
// One handler per thing the system's threat sheet edits, doing what it does
// with the same document methods (§ 3.1, § 3.1.1, § 8): the fields, rank and
// role (the one module flag), the spectrums / limits, the starting and the
// assigned tags and statuses, and the back's alias, portrait and templates.
// The change log gets the entries the system (and the card
// sheet's deck) write for tags and statuses. The moves are in
// npc-move-editor.js.
//
// The rules (§ 3.4): what comes from a danger template is never written here;
// its edit button opens the template's own sheet. Delete buttons ask "Sure?"
// on the button itself (a right click deletes at once), as the deck does.
//
// Every action is an ApplicationV2 action: `this` is the MistNpcCardSheet.

import { MODULE_ID } from "../constants.js";
import {
  adjustStatus, dangerTemplateChoices, itemEditDialog, logModification, singleChoiceBox, threatById, updateDefaultEntry,
} from "../card-sheet/system-adapter.js";
import { editTagItem, once } from "../card-sheet/edit-actions.js";
import { NPC_CARD_FLAG, RANK_MAX, parseTieredName } from "./npc-card-context.js";
import {
  ZOOM_STEP, canReadClipboard, canUploadImages, pastePortrait as pasteImage, readClipboardImage,
  resetPortraitFrame as resetFrame, restorePreviousPortrait, setPortraitImage,
} from "../portrait-frame.js";
import { BRUSH_STEP, canMakeTokens } from "../token-maker.js";

const L = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

/** The names a new spectrum or move starts with: left unchanged, it goes away again. */
export const NEW_NAMES = new Set(["Unnamed Spectrum", "Unnamed Move", "Unnamed Sub-Move"]);

/** How long a "Sure?" button stays armed. */
const ARM_MS = 3000;

// ── Helpers ──────────────────────────────────────────────────────────────────

/** The NPC, if this user may change it; warns otherwise. */
export function ownedNpc(sheet) {
  if (!sheet.actor?.isOwner) {
    ui.notifications.warn(L("MistHUD.cardSheet.notOwner"));
    return null;
  }
  return sheet.actor;
}

/**
 * The on-card "Sure?" (the deck's rule, without a re-render): the first
 * click arms the button for three seconds, the second one goes through. A
 * right click goes through at once.
 * @returns {boolean} true when the action should run now
 */
export function sure(event, button) {
  if (event?.button === 2) return true;
  if (button.classList.contains("mh-npc-armed")) {
    button.classList.remove("mh-npc-armed");
    return true;
  }
  const tooltip = button.dataset.tooltip ?? "";
  button.classList.add("mh-npc-armed");
  button.dataset.tooltip = L("MistHUD.cardSheet.deck.sureHint", { action: tooltip });
  game.tooltip?.activate?.(button);
  setTimeout(() => {
    if (!button.isConnected) return;
    button.classList.remove("mh-npc-armed");
    button.dataset.tooltip = tooltip;
  }, ARM_MS);
  return false;
}

/** A tag or status row of the edit list: its item, its starting entry, its template. */
function rowOf(sheet, target) {
  const row = target.closest("[data-ts-key]");
  if (!row) return null;
  const { kind, itemId, templateId } = row.dataset;
  const startIndex = Number(row.dataset.startIndex);
  return {
    row,
    kind,
    item: itemId ? sheet.actor.items.get(itemId) ?? null : null,
    startIndex: Number.isInteger(startIndex) ? startIndex : -1,
    templateId: templateId ?? "",
  };
}

/** "Tier-pips" of a status, as the system's edit log writes it. */
const statusString = s => `${s.name}-${s.system.tier}${+s.system.pips ? `.${s.system.pips}` : ""}`;

/** A danger template by id, followed through the templates it uses (an inherited move's owner). */
export async function findTemplate(actor, id, depth = 0) {
  if (!id || depth > 3) return null;
  let templates = [];
  try { templates = actor.getAttachedTemplates?.() ?? []; } catch { templates = []; }
  for (const t of templates) {
    if (t?.id === id) return t;
    const deeper = await findTemplate(t, id, depth + 1);
    if (deeper) return deeper;
  }
  return depth === 0 ? (game.actors.get(id) ?? await threatById(id)) : null;
}

// ── Front: name band, rank and role ──────────────────────────────────────────

/** A star (City of Mist) or skull (Legend): that rank; the current one again clears it. */
async function setRank(event, target) {
  const actor = ownedNpc(this);
  if (!actor) return;
  const value = Math.max(0, Math.min(RANK_MAX, Number(target.dataset.value) || 0));
  const current = Number(actor.getFlag(MODULE_ID, NPC_CARD_FLAG)?.rank) || 0;
  await actor.update({ [`flags.${MODULE_ID}.${NPC_CARD_FLAG}.rank`]: value === current ? 0 : value });
}

// ── Spectrums / limits ───────────────────────────────────────────────────────

/** "+" by the heading: a new spectrum, its name field focused (CityThreatSheet._createSpectrum, no dialog). */
async function addSpectrum() {
  const actor = ownedNpc(this);
  if (!actor) return;
  await once(this, async () => {
    const created = await actor.createNewSpectrum("Unnamed Spectrum");
    if (created?.id) this.markNew(created.id);
  });
}

/** Trash on a spectrum chip, after "Sure?" (CityThreatSheet._deleteSpectrum). */
async function deleteSpectrum(event, target) {
  const actor = ownedNpc(this);
  const id = target.closest("[data-spectrum-id]")?.dataset.spectrumId;
  if (!actor || !id || !actor.items.get(id)) return;
  if (!sure(event, target)) return;
  await once(this, () => actor.deleteSpectrum(id));
}

/** The highest max tier the chevrons reach. */
const TIER_STEP_MAX = 9;

/**
 * A chevron by a spectrum / limit: its max tier one down or up. 0 is "–" (no
 * max; the system's 999). The number changes at once, so quick clicks add up.
 */
async function stepTier(event, target) {
  const actor = ownedNpc(this);
  const chip = target.closest("[data-spectrum-id]");
  const spectrum = actor?.items.get(chip?.dataset.spectrumId);
  const out = chip?.querySelector(".mh-npc-tier-value");
  if (!spectrum || !out) return;
  const current = Number(out.dataset.value) || 0;
  const next = Math.max(0, Math.min(TIER_STEP_MAX, current + Number(target.dataset.step || 0)));
  if (next === current) return;
  out.dataset.value = String(next);
  out.textContent = next ? String(next) : "–";
  await spectrum.update({ "system.maxTier": next || 999 });
}

// ── Tags & Statuses ──────────────────────────────────────────────────────────

/** "+" by the heading: a blank row (no item yet); typing "name" or "name-N" makes it. */
function addTagStatus() {
  if (!ownedNpc(this)) return;
  this.tsDraft = true;
  this.focusDraft = true;
  this.render({ parts: ["front"] });
}

/**
 * The blank row was named: a new story tag ("name") or status ("name-N"),
 * also a starting one (the NPC's design; the pin takes it off). Logged as
 * the deck does.
 * @param {boolean} keepOpen  Enter: a new blank row follows
 */
async function createFromDraft(sheet, value, { keepOpen = false } = {}) {
  const actor = sheet.actor;
  const { name, tier } = parseTieredName(value);
  sheet.tsDraft = keepOpen && !!name;
  sheet.focusDraft = sheet.tsDraft;
  if (!name || !actor.isOwner) {
    sheet.render({ parts: ["front"] });
    return;
  }
  await once(sheet, async () => {
    if (tier) {
      const created = await actor.createNewStatus(name, tier);
      if (created) await logModification(actor, "Created", created, `tier  ${created.system.tier}`);
      await actor.createNewDefaultStatus(name, tier);
    } else {
      const created = await actor.createStoryTag(name);
      if (created) await logModification(actor, "Created", created);
      await actor.createNewDefaultTag(name);
    }
  });
}

/**
 * A row's name field: rename. "name-N" is a status, "name" a tag (the
 * system's rule for starting entries, #onDefaultTagChange); typing the other
 * form turns one into the other. Both the starting entry and the item on the
 * NPC follow.
 */
async function changeTagStatus(sheet, input) {
  const ctx = rowOf(sheet, input);
  const actor = sheet.actor;
  if (!ctx || !actor.isOwner) return;
  const { name, tier } = parseTieredName(input.value);
  if (!name) {
    input.value = input.defaultValue;
    return;
  }
  if (input.value.trim() === input.defaultValue.trim()) return;
  const kind = tier ? "status" : "tag";
  await once(sheet, async () => {
    if (ctx.startIndex >= 0) await changeStartingEntry(actor, ctx.kind, ctx.startIndex, kind, name, tier);
    if (ctx.item) await changeAssigned(actor, ctx.item, kind, name, tier);
  });
}

/** A starting entry renamed; another kind: deleted and made again (as the system does), its hidden mark kept. */
async function changeStartingEntry(actor, kind, index, newKind, name, tier) {
  const list = kind === "status" ? actor.system.defaultStatuses : actor.system.defaultTags;
  const hidden = !!list?.[index]?.hidden;
  if (newKind === kind) {
    await updateDefaultEntry(actor, kind, index, kind === "status" ? { name, tier } : { name });
    return;
  }
  if (kind === "tag") await actor.deleteDefaultTag(index);
  else await actor.deleteDefaultStatus(index);
  if (newKind === "status") await actor.createNewDefaultStatus(name, tier);
  else await actor.createNewDefaultTag(name);
  if (hidden) {
    const after = newKind === "status" ? actor.system.defaultStatuses : actor.system.defaultTags;
    await updateDefaultEntry(actor, newKind, after.length - 1, { hidden: true });
  }
}

/** An assigned tag or status renamed (status: its tier too); another kind: replaced, its marks kept. */
async function changeAssigned(actor, item, newKind, name, tier) {
  const kind = item.type === "status" ? "status" : "tag";
  if (newKind === kind) {
    if (kind === "status") {
      const before = statusString(item);
      const update = { name };
      if (Number(item.system.tier) !== tier) Object.assign(update, { "system.tier": tier, "system.pips": 0 });
      await item.update(update);
      await logModification(actor, "Edited", item, `${before} edited --> ${statusString(item)})`);
    } else if (item.name !== name) {
      await item.update({ name });
    }
    return;
  }
  const marks = {
    hidden: !!item.system.hidden,
    temporary: !!item.system.temporary,
    permanent: !!item.system.permanent,
  };
  if (newKind === "status") {
    const created = await actor.createNewStatus(name, tier, 0, marks);
    if (created) await logModification(actor, "Created", created, `tier  ${created.system.tier}`);
    // actor.deleteTag logs it.
    await actor.deleteTag(item.id, { removeImprovement: false });
  } else {
    const created = await actor.createStoryTag(name, false, marks);
    if (created) await logModification(actor, "Created", created);
    await logModification(actor, "Deleted", item, `tier ${item.system.tier}`);
    await actor.deleteStatus(item.id);
  }
}

/** The pin: a starting entry or not. Off removes the entry (the item stays); on makes one from the item. */
async function toggleStarting(event, target) {
  const ctx = rowOf(this, target);
  const actor = ownedNpc(this);
  if (!ctx || !actor || ctx.templateId) return;
  await once(this, async () => {
    if (ctx.startIndex >= 0) {
      if (ctx.kind === "status") await actor.deleteDefaultStatus(ctx.startIndex);
      else await actor.deleteDefaultTag(ctx.startIndex);
      return;
    }
    const item = ctx.item;
    if (!item) return;
    if (item.type === "status") await actor.createNewDefaultStatus(item.name, Number(item.system.tier) || 1);
    else await actor.createNewDefaultTag(item.name);
    if (item.system.hidden) {
      const kind = item.type === "status" ? "status" : "tag";
      const list = kind === "status" ? actor.system.defaultStatuses : actor.system.defaultTags;
      await updateDefaultEntry(actor, kind, list.length - 1, { hidden: true });
    }
  });
}

/** The eye (GM): hidden from the players or not, on the starting entry and the item (#onDefaultHideToggle, setHidden). */
async function toggleHidden(event, target) {
  const ctx = rowOf(this, target);
  const actor = ownedNpc(this);
  if (!ctx || !actor || !game.user.isGM) return;
  const list = ctx.kind === "status" ? actor.system.defaultStatuses : actor.system.defaultTags;
  const current = ctx.item ? !!ctx.item.system.hidden : !!list?.[ctx.startIndex]?.hidden;
  const hidden = !current;
  await once(this, async () => {
    if (ctx.startIndex >= 0) await updateDefaultEntry(actor, ctx.kind, ctx.startIndex, { hidden });
    if (ctx.item) await ctx.item.setHidden(hidden);
  });
}

/** Hourglass / gem: temporary or permanent, on an assigned tag or status. */
async function toggleTagFlag(event, target) {
  const ctx = rowOf(this, target);
  const field = target.dataset.field;
  if (!ctx?.item || !ownedNpc(this) || (field !== "temporary" && field !== "permanent")) return;
  await ctx.item.update({ [`system.${field}`]: !ctx.item.system[field] });
}

/** Burn or unburn an assigned story tag, after "Sure?" (HTMLHandlers.burnTag / unburnTag). */
async function burnStoryTag(event, target) {
  const ctx = rowOf(this, target);
  const actor = ownedNpc(this);
  const tag = ctx?.item;
  if (tag?.type !== "tag" || !actor) return;
  if (!sure(event, target)) return;
  await once(this, async () => {
    if (Number(tag.system.burn_state) === 0) {
      if (!tag.isBurnable) return;
      await actor.burnTag(tag.id);
      await logModification(actor, "Burned", tag);
    } else {
      await actor.burnTag(tag.id, 0);
      await logModification(actor, "Unburned", tag);
    }
  });
}

/** Open the system's item editor for fields beyond the row's name and tier. */
async function editTagStatus(event, target) {
  const actor = ownedNpc(this);
  const item = rowOf(this, target)?.item;
  if (!actor || !item) return;
  await once(this, async () => {
    if (item.type === "tag") return editTagItem(item);
    const previous = statusString(item);
    if (await itemEditDialog(item)) {
      await logModification(actor, "Edited", item, `${previous} → ${statusString(item)}`);
    }
  });
}

async function stepStatus(event, target) {
  const actor = ownedNpc(this);
  const item = rowOf(this, target)?.item;
  if (!actor || item?.type !== "status") return;
  await once(this, () => adjustStatus(item, target.dataset.subtract === "true"));
}

/**
 * Trash on a row, after "Sure?" (a right click: at once): the tag or status
 * goes from the NPC, its starting entry too. One from a template stays
 * (faded): only the template can remove it.
 */
async function deleteTagStatus(event, target) {
  const ctx = rowOf(this, target);
  const actor = ownedNpc(this);
  if (!ctx || !actor || (!ctx.item && ctx.startIndex < 0)) return;
  if (ctx.item?.type === "status" && ctx.item.system.specialType) return;
  if (ctx.item?.subtags?.length) return;
  const keepStarting = target.dataset.assignedOnly === "true";
  if (!sure(event, target)) return;
  await once(this, async () => {
    const item = ctx.item;
    if (item?.type === "status") {
      await logModification(actor, "Deleted", item, `tier ${item.system.tier}`);
      await actor.deleteStatus(item.id);
    } else if (item) {
      // actor.deleteTag logs it.
      await actor.deleteTag(item.id, { removeImprovement: false });
    }
    if (!keepStarting && ctx.startIndex >= 0) {
      if (ctx.kind === "status") await actor.deleteDefaultStatus(ctx.startIndex);
      else await actor.deleteDefaultTag(ctx.startIndex);
    }
  });
}

// ── Back ─────────────────────────────────────────────────────────────────────

// The portrait tools, in place on the back's portrait (templates/portrait-tools.hbs,
// docs/portrait-framing-plan.md § 2.3). The framing itself is portrait-frame.js.

/** Change image: the core image picker (the system sheet's portrait). */
function pickPortrait() {
  const actor = ownedNpc(this);
  if (!actor) return;
  const FP = foundry.applications.apps.FilePicker.implementation;
  const picker = new FP({
    type: "image",
    current: actor.img,
    callback: path => (path && path !== actor.img ? setPortraitImage(actor, path) : null),
    position: { top: this.position.top + 40, left: this.position.left + 10 },
  });
  return picker.browse();
}

/** "Use the token image" as the portrait. */
async function useTokenImage() {
  const actor = ownedNpc(this);
  const src = actor?.token?.texture?.src ?? actor?.prototypeToken?.texture?.src;
  if (!src || src === actor.img) return;
  await setPortraitImage(actor, src);
}

/**
 * Paste: the clipboard's first image becomes the portrait (plan § 2.4).
 * Without file-upload permission, or a secure context for the Clipboard
 * API, it says why (Ctrl+V over the portrait still works in the latter).
 */
async function pastePortrait() {
  const actor = ownedNpc(this);
  if (!actor) return;
  if (!canUploadImages()) return ui.notifications.warn(L("MistHUD.portrait.noUpload"));
  if (!canReadClipboard()) return ui.notifications.info(L("MistHUD.portrait.pasteKeyOnly"));
  await once(this, async () => {
    let blob = null;
    try {
      blob = await readClipboardImage();
    } catch (err) {
      // Permission refused, or nothing readable.
      console.warn(`${MODULE_ID} | clipboard read`, err);
      ui.notifications.warn(L("MistHUD.portrait.clipboardDenied"));
      return;
    }
    await pasteImage(actor, blob);
  });
}

/** ↶ Restore previous: the image before the last paste. */
async function restorePortrait() {
  const actor = ownedNpc(this);
  if (actor) await restorePreviousPortrait(actor);
}

/** Frame: frame mode, in place on the portrait. */
function framePortrait() {
  if (!ownedNpc(this)) return;
  const img = this.element.querySelector(".mh-cs-back .mh-pf-window .mh-pf-img")?.getAttribute("src");
  return this.portraitFramer.start(img);
}

/** ↺ Reset framing (at rest): each view's defaults again. */
async function resetPortraitFrame() {
  const actor = ownedNpc(this);
  if (actor) await resetFrame(actor);
}

/** Frame mode: zoom − / +. */
function frameZoom(event, target) {
  this.portraitFramer.zoom(Number(target.dataset.step) < 0 ? 1 / ZOOM_STEP : ZOOM_STEP);
}

/** Frame mode: ↺ back to the defaults. */
function frameReset() {
  this.portraitFramer.reset();
}

/** Frame mode: ✓ Done (one update of the flag). */
function frameDone() {
  if (!ownedNpc(this)) return;
  return this.portraitFramer.done();
}

/** Frame mode: ✕ Cancel. */
function frameCancel() {
  return this.portraitFramer.cancel();
}

/**
 * Token: token mode, in place on the portrait (token-maker.js, plan § 3).
 * Saving writes files: the GM, or users allowed to upload files.
 */
function makeToken() {
  if (!ownedNpc(this)) return;
  if (!canMakeTokens()) return ui.notifications.warn(L("MistHUD.portrait.tokenNoUpload"));
  if (this.portraitFramer.active) return;
  const img = this.element.querySelector(".mh-cs-back .mh-pf-window .mh-pf-img")?.getAttribute("src");
  return this.tokenMaker.start(img);
}

/** Token mode: Move area / Reveal / Hide. */
function tokenTool(event, target) {
  this.tokenMaker.setTool(target.dataset.tool);
}

/** Token mode: brush size − / +. */
function tokenBrush(event, target) {
  this.tokenMaker.brushSize(Number(target.dataset.step) < 0 ? 1 / BRUSH_STEP : BRUSH_STEP);
}

/** Token mode: Undo. */
function tokenUndo() {
  this.tokenMaker.undo();
}

/** Token mode: Clear the paint. */
function tokenClear() {
  this.tokenMaker.clear();
}

/** Token mode: Fit to grid on / off. */
function tokenFit() {
  this.tokenMaker.toggleFit();
}

/** Token mode: the game's ring on / off (disabled without a ring file: only the tooltip). */
function tokenRing(event, target) {
  if (target.getAttribute("aria-disabled") === "true") return;
  this.tokenMaker.toggleRing();
}

/** Token mode: ✓ Save (the files, the flag, the token image). */
function tokenSave() {
  if (!ownedNpc(this)) return;
  return this.tokenMaker.save();
}

/** Token mode: ✕ Cancel. */
function tokenCancel() {
  return this.tokenMaker.cancel();
}

/**
 * The alias (token name), the threat sheet's two inputs in one (plan
 * § 3.1.1, not setTokenName, which writes a field v14 no longer has):
 * an unlinked token's actor renames its token; otherwise the prototype
 * token, then every linked token on the scenes.
 */
async function setAlias(actor, value) {
  const name = String(value ?? "").trim();
  if (actor.token) {
    if (name && actor.token.name !== name) await actor.token.update({ name });
    return;
  }
  if (actor.prototypeToken.name !== name) await actor.update({ "prototypeToken.name": name });
  if (!name) return;
  for (const token of actor.getLinkedTokens?.() ?? []) {
    if (token.name !== name) await token.update({ name });
  }
}

/** "+" on the templates list (GM): pick one of the world's danger templates (CityThreatSheet._addTemplate). */
async function addTemplate() {
  const actor = ownedNpc(this);
  if (!actor || !game.user.isGM) return;
  await once(this, async () => {
    const list = await dangerTemplateChoices(actor);
    if (!list.length) {
      ui.notifications.info(L("MistHUD.npcCard.noTemplates"));
      return;
    }
    const choice = await singleChoiceBox(list, L("MistHUD.npcCard.chooseTemplate"));
    if (choice && !actor.hasTemplate(choice)) await actor.addTemplate(choice);
  });
}

/** × on a template (CityThreatSheet._deleteTemplate). */
async function removeTemplate(event, target) {
  const actor = ownedNpc(this);
  const id = target.closest("[data-template-id]")?.dataset.templateId;
  if (!actor || !id || !game.user.isGM) return;
  await actor.removeTemplate(id);
}

/** A template's name, or the edit button of anything it gives: open the template's own sheet (§ 3.4). */
async function openTemplate(event, target) {
  const id = target.closest("[data-template-id]")?.dataset.templateId;
  const template = await findTemplate(this.actor, id);
  if (!template) {
    ui.notifications.warn(L("MistHUD.npcCard.templateMissing"));
    return;
  }
  await template.sheet?.render(true);
}

/**
 * A threat dropped on the card: it becomes one of the NPC's danger
 * templates (the threat sheet's _onDropActor, which gets the drop data; the
 * card gets the document).
 */
export async function dropTemplate(sheet, dropped) {
  const actor = sheet.actor;
  if (!game.user.isGM || !actor.isOwner || dropped?.type !== "threat") return null;
  if (dropped.id === actor.id || dropped.uuid === actor.uuid || actor.hasTemplate?.(dropped.id)) return null;
  await actor.addTemplate(dropped.id);
  return dropped;
}

// ── Fields ───────────────────────────────────────────────────────────────────

/** The plain actor fields the card writes (no system method exists for them). */
const ACTOR_FIELDS = new Set([
  "name", "system.short_description", "system.mythos", "system.logos", "system.pronouns",
]);

/** The core editors on the back. */
const EDITOR_FIELDS = new Set(["system.description", "system.biography", "system.gmnotes"]);

/**
 * A field of the card changed (Enter or leaving it; a pick list; a core
 * editor saved). Move fields are npc-move-editor.js's.
 * @returns {Promise<boolean>} whether the field was this file's
 */
export async function changeNpcField(sheet, el) {
  const actor = sheet.actor;
  const field = el.dataset.npcField;
  if (!actor.isOwner || !field) return false;
  const value = el.value ?? "";

  if (ACTOR_FIELDS.has(field)) {
    const current = foundry.utils.getProperty(actor, field) ?? "";
    if (field === "name" && !value.trim()) {
      el.value = actor.name;
      return true;
    }
    if (value !== current) await actor.update({ [field]: field === "name" ? value.trim() : value });
    return true;
  }
  if (EDITOR_FIELDS.has(field)) {
    if (field === "system.gmnotes" && !game.user.isGM) return true;
    if (value !== (foundry.utils.getProperty(actor, field) ?? "")) await actor.update({ [field]: value });
    return true;
  }

  switch (field) {
    case "role":
      if (value.trim() !== (actor.getFlag(MODULE_ID, NPC_CARD_FLAG)?.role ?? "")) {
        await actor.update({ [`flags.${MODULE_ID}.${NPC_CARD_FLAG}.role`]: value.trim() });
      }
      return true;
    case "alias":
      await setAlias(actor, value);
      return true;
    case "isTemplate":
      if (game.user.isGM) await actor.update({ "system.is_template": !!el.checked });
      return true;
    case "spectrumName": {
      const spectrum = actor.items.get(el.closest("[data-spectrum-id]")?.dataset.spectrumId);
      if (!spectrum) return true;
      const name = value.trim();
      if (!name) {
        el.value = spectrum.name;
        return true;
      }
      if (name !== spectrum.name) await spectrum.update({ name });
      return true;
    }
    case "spectrumTier": {
      const spectrum = actor.items.get(el.closest("[data-spectrum-id]")?.dataset.spectrumId);
      const tier = Number(value);
      if (spectrum && tier >= 1 && tier !== Number(spectrum.system.maxTier)) await spectrum.update({ "system.maxTier": tier });
      return true;
    }
    case "tagStatus":
      await changeTagStatus(sheet, el);
      return true;
    case "tsDraft":
      await createFromDraft(sheet, value);
      return true;
  }
  return false;
}

/**
 * Keys on the card's fields: Enter commits a one-line field (the blank tag
 * row: and opens the next one), Esc puts the field back (the blank row goes).
 */
export function onNpcFieldKey(sheet, event) {
  const input = event.target.closest?.("input[data-npc-field]");
  if (!input || input.type === "checkbox") return false;
  if (input.dataset.npcField === "tsDraft") {
    if (event.key === "Enter") {
      event.preventDefault();
      input.dataset.committed = "1";
      void createFromDraft(sheet, input.value, { keepOpen: true });
      return true;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      input.dataset.committed = "1";
      sheet.tsDraft = false;
      // The row goes; the focus goes back to the "+" that opened it.
      void sheet.render({ parts: ["front"] }).then(() => {
        sheet.element?.querySelector(".mh-npc-face [data-action='addTagStatus']")?.focus({ preventScroll: true });
      });
      return true;
    }
    return false;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    // The blur commits (change); the focus comes straight back, so a
    // keyboard user stays on the field (phase 7) and the re-render keeps it.
    input.blur();
    if (input.isConnected) input.focus({ preventScroll: true });
    return true;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    input.value = input.defaultValue;
    // As Enter: the blur ends the edit, the focus stays on the field.
    input.blur();
    if (input.isConnected) input.focus({ preventScroll: true });
    return true;
  }
  return false;
}

/** Every action above, for MistNpcCardSheet.DEFAULT_OPTIONS.actions. */
export const NPC_EDIT_ACTIONS = {
  setRank,
  addSpectrum,
  // Right click deletes at once, like the system sheet's context delete.
  deleteSpectrum: { handler: deleteSpectrum, buttons: [0, 2] },
  stepTier,
  addTagStatus,
  toggleStarting,
  toggleHidden,
  toggleTagFlag,
  burnStoryTag,
  editTagStatus,
  stepStatus,
  deleteTagStatus: { handler: deleteTagStatus, buttons: [0, 2] },
  pickPortrait,
  useTokenImage,
  pastePortrait,
  restorePortrait,
  framePortrait,
  resetPortraitFrame,
  frameZoom,
  frameReset,
  frameDone,
  frameCancel,
  makeToken,
  tokenTool,
  tokenBrush,
  tokenUndo,
  tokenClear,
  tokenFit,
  tokenRing,
  tokenSave,
  tokenCancel,
  addTemplate,
  removeTemplate,
  openTemplate,
};
