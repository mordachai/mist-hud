// npc-card-sheet.js — MistNpcCardSheet, the alternative sheet for threats
// (NPCs, dangers, challenges): one flip card, play front / story back
// (docs/npc-card-plan.md).
//
// The frameless floating window (styles/floating-sheet.css) with the header
// controls (lock, ⋮ menu, ×) laid over the card's
// top area (npc-card.css), and one card that flips.
// Phase 1: the read-only faces (npc-card-context.js): the front for play
// (spectrums / limits, collective, Tags & Statuses, the moves; the themes on
// their own Themes tab) and the back for the story (portrait, identity lines,
// description, biography, GM notes). The card's height fits the taller face,
// up to 640 px at the reference width.
// Phase 2, play (plan § 3.3), the NPC HUD's behaviour: a chip cycles the
// system's selection (tags: −1, +1, burned), a faded starting chip comes
// back, chips and move-text spans drag onto tokens, an ||auto|| span gives
// its status to the NPC, a move's name or marker posts it, the pips set the
// collective, system draggables drop on the card. The faces re-render with
// the actor, its danger templates and the system's selection.
//
// Phase 3, edit mode (plan § 3, unlocked): everything is edited on the card
// itself (npc-card-actions.js, npc-move-editor.js). In edit mode the chips,
// the move names and the move text are editors, so the play clicks
// (selection cycle, restore, posting a move, ||auto|| spans) are off: play is
// the locked card. The pips (collective) and ↺ work in both.
//
// The system stays the source of truth: reads through its documents and
// npc-moves.js, writes through document methods, everything else through
// card-sheet/system-adapter.js.

import { FLAG_KEYS, MODULE_ID, getActiveSystem } from "../constants.js";
import { applyAutoStatus, postGMMove, statusDrop } from "../card-sheet/system-adapter.js";
import { cycleNpcStatus, cycleNpcTag } from "../hud-state.js";
import { bindNpcDragSources } from "../npc-helpers.js";
import { bindDropTarget } from "../drop-relay.js";
import { changeThemeField, EDIT_ACTIONS, once, toggleLock } from "../card-sheet/edit-actions.js";
import { PLAY_ACTIONS, selectTagReversedByKey } from "../card-sheet/play-actions.js";
import { cleanFlips, largeSheet, readUiState, toggleLargeSheet, writeUiState } from "../card-sheet/ui-state.js";
import { buildDangerThemeCards } from "../card-sheet/card-sheet-context.js";
import { fitCards, watchFit } from "../card-sheet/card-fit.js";
import { buildBackContext, buildFrontContext, npcPortrait } from "./npc-card-context.js";
import { NPC_EDIT_ACTIONS, changeNpcField, dropTemplate, onNpcFieldKey } from "./npc-card-actions.js";
import {
  MOVE_EDIT_ACTIONS, MOVE_HELP_TEMPLATE, bindMoveDrag, changeMoveField, growTextarea, leaveNewItem,
} from "./npc-move-editor.js";
import { focusSelector, restoreFocus } from "../card-sheet/focus-keep.js";
import {
  PortraitFrameEditor, canReadClipboard, canUploadImages, frameStyle, hasPortraitFrame, pastePortrait, pastedImage,
  portraitFrameStyle, previousPortrait,
} from "../portrait-frame.js";
import { TokenMaker, canMakeTokens } from "../token-maker.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

const TEMPLATE_DIR = "modules/mist-hud/templates/npc-card";

/** Every NPC card template, preloaded in init.js. */
export const NPC_CARD_TEMPLATES = [
  `${TEMPLATE_DIR}/npc-front.hbs`,
  `${TEMPLATE_DIR}/npc-back.hbs`,
  `${TEMPLATE_DIR}/npc-themes.hbs`,
  `${TEMPLATE_DIR}/npc-move-edit.hbs`,
  MOVE_HELP_TEMPLATE,
  "modules/mist-hud/templates/portrait-tools.hbs",
];

/** The card's key in the card sheet's UI state (cardSheetState, per actor uuid). */
const CARD_ID = "npc";

/** The Themes tab's key in the UI state's `open` map (true while it shows). */
const THEMES_KEY = "npcThemes";

/** The card's reference width and its height range, in px (plan § 10, "Card height"). */
const REF_W = 340;
const MAX_H = 640;
const MIN_H = 360;
const SHADOW_SPACE = 12;
const NORMAL_WIDTH = REF_W + SHADOW_SPACE;
const LARGE_WIDTH = Math.round(REF_W * 1.3) + SHADOW_SPACE;

/** The scrolling areas whose position is kept across a re-render. */
const SCROLLERS = "[data-scroll-key]";

/** Collective size / Scale goes 0–6. */
const COLLECTIVE_MAX = 6;

/** Actor fields shown on the back only: a change to them re-renders only the back (plan § 4). */
const BACK_ONLY = ["system.description", "system.biography", "system.gmnotes", "system.mythos", "system.logos", "system.is_template"];
/** Actor fields shown on both faces (the lock: edit mode changes both). */
const BOTH_FACES = [
  "name", "img", "system.short_description", "prototypeToken", "system.locked", "system.pronouns", "system.template_ids",
  `flags.${MODULE_ID}.${FLAG_KEYS.PORTRAIT_FRAME}`, `flags.${MODULE_ID}.${FLAG_KEYS.TOKEN_MAKER}`,
];

/**
 * The portrait's framing defaults (docs/portrait-framing-plan.md § 2.1): the
 * back's window shows the top of the image, the round avatar its centre.
 */
const BACK_FRAME = { x: 50, y: 20, z: 1 };
const AVATAR_FRAME = { x: 50, y: 50, z: 1 };

/** How deep danger templates are followed (the system's MAX_TEMPLATE_DEPTH). */
const TEMPLATE_DEPTH = 3;

export class MistNpcCardSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["mh-floating-sheet", "mh-npc-card"],
    // Six px each side and 12 px below the card for its shadow.
    position: { width: NORMAL_WIDTH, height: "auto" },
    window: { resizable: false },
    // Every write goes through its own handler; a form submit writes nothing.
    form: { handler: MistNpcCardSheet.#onSubmitForm, submitOnChange: false, closeOnSubmit: false },
    actions: {
      flipCard:        MistNpcCardSheet.#onFlipCard,
      showTab:         MistNpcCardSheet.#onShowTab,
      refreshDefaults: MistNpcCardSheet.#onRefreshDefaults,
      cycleSelection:  MistNpcCardSheet.#onCycleSelection,
      restoreStarting: MistNpcCardSheet.#onRestoreStarting,
      playMove:        MistNpcCardSheet.#onPlayMove,
      setCollective:   MistNpcCardSheet.#onSetCollective,
      resetCollective: MistNpcCardSheet.#onResetCollective,
      addTheme:        MistNpcCardSheet.#onAddTheme,
      openTutorial:   () => globalThis.CityDB?.openTutorial(),
      toggleLargeSheet,
      toggleLock,
      ...NPC_EDIT_ACTIONS,
      ...MOVE_EDIT_ACTIONS,
      ...PLAY_ACTIONS,
      deleteTheme: EDIT_ACTIONS.deleteTheme,
      editThemebook: EDIT_ACTIONS.editThemebook,
      editThemekit: EDIT_ACTIONS.editThemekit,
      toggleThemeType: EDIT_ACTIONS.toggleThemeType,
      addTag: EDIT_ACTIONS.addTag,
      addBonusTag: EDIT_ACTIONS.addBonusTag,
      editTag: EDIT_ACTIONS.editTag,
      deleteTag: EDIT_ACTIONS.deleteTag,
      burnTag: EDIT_ACTIONS.burnTag,
      addTrack: EDIT_ACTIONS.addTrack,
      removeTrack: EDIT_ACTIONS.removeTrack,
      resetFade: EDIT_ACTIONS.resetFade,
      addImprovement: EDIT_ACTIONS.addImprovement,
      editImprovement: EDIT_ACTIONS.editImprovement,
      deleteImprovement: EDIT_ACTIONS.deleteImprovement,
      sendImprovement: EDIT_ACTIONS.sendImprovement,
    },
  };

  static PARTS = {
    front: { template: NPC_CARD_TEMPLATES[0] },
    back:  { template: NPC_CARD_TEMPLATES[1] },
    themes: { template: NPC_CARD_TEMPLATES[2] },
  };

  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);
    if (largeSheet()) options.position.width = LARGE_WIDTH;
    return options;
  }

  /** Update both faces in place, keeping an open editor and its focus. */
  applySheetScale() {
    if (!this.rendered || this.minimized) return;
    const large = largeSheet();
    this.element.classList.toggle("mh-npc-large", large);
    this.setPosition({ width: large ? LARGE_WIDTH : NORMAL_WIDTH, height: "auto" });
    fitCards(this.element);
    this.#fitHeight();
    this.setPosition({ height: "auto" });
  }

  async maximize() {
    const wasMinimized = this.minimized;
    await super.maximize();
    if (wasMinimized) this.applySheetScale();
  }

  /** The window's title (shown only while minimised): just the NPC's name. */
  get title() {
    if (this.limitedView) return this.actor?.getDisplayedName?.() ?? this.actor?.name;
    return this.actor?.name ?? super.title;
  }

  /** The system treats `actor.sheet` as its V1 sheet in places (render state). */
  get _state() {
    return this.state;
  }

  /** The card shows its back (client UI state, per actor). */
  get cardFlipped() {
    return readUiState(this.actor).flipped?.[CARD_ID] === true;
  }

  /** Edit mode: the system's unlocked state, as on the character card sheet. */
  get editMode() {
    return this.actor.isOwner && !this.actor.system.locked;
  }

  /** Edit mode: a spectrum or move just made (its name field is focused once, plan § 3.2). */
  newId = null;
  /** Focus the new item's name on the next render. */
  focusNew = false;
  /** Edit mode: the blank tag / status row is open, and is focused on the next render. */
  tsDraft = false;
  focusDraft = false;

  /** A spectrum or move was just made: re-render the front with its name field focused. */
  markNew(id) {
    this.newId = id;
    this.focusNew = true;
    this.render({ parts: ["front"] });
  }

  /** Frame mode on the back's portrait (in place, portrait-frame.js). */
  portraitFramer = new PortraitFrameEditor({
    actor: () => this.actor,
    root: () => this.element?.querySelector(".mh-npc-face.mh-cs-back") ?? null,
    render: () => this.render({ parts: ["back"] }),
    defaults: BACK_FRAME,
  });

  /** Token mode on the back's portrait (in place, token-maker.js). */
  tokenMaker = new TokenMaker({
    actor: () => this.actor,
    root: () => this.element?.querySelector(".mh-npc-face.mh-cs-back") ?? null,
    render: () => this.render({ parts: ["back"] }),
    frame: src => this.portraitFramer.frameFor(src),
  });

  /** card-fit.js watcher for the names. */
  #unwatchFit = null;
  /** Ctrl+V over the back's portrait (edit mode). */
  #onPaste = null;
  #onPasteKey = null;
  /** Refits the height when a web font arrives. */
  #onFontsLoaded = null;

  /** Limited users see the alias, portrait and public story on the back. */
  get limitedView() {
    return !game.user.isGM && !!this.actor?.limited;
  }

  static async #onSubmitForm() {}

  // ── Context ─────────────────────────────────────────────────────────────────

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.actor;
    // An external module may encrypt the GM moves.
    if (game.user.isGM) {
      for (const gmmove of actor.gmmoves ?? []) {
        if ("decryptData" in gmmove) await gmmove.decryptData();
      }
    }
    context.actor = actor;
    context.game = getActiveSystem();
    context.limited = this.limitedView;
    context.name = this.title;
    context.img = context.limited ? actor.img : npcPortrait(actor);
    context.isGM = game.user.isGM;
    context.flipLabel = game.i18n.format("MistHUD.cardSheet.flip", { name: actor.name });
    // One framing for every view (plan § 2.1); frame mode ends with its image or edit mode.
    this.portraitFramer.validate(context.img, this.editMode);
    this.tokenMaker.validate(context.img, this.editMode);
    context.avatarFrame = portraitFrameStyle(actor, context.img, AVATAR_FRAME);
    return context;
  }

  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    const actor = this.actor;
    const who = { game: context.game, isGM: context.isGM, edit: this.editMode, limited: context.limited };
    if (partId === "front") {
      if (context.limited) return context;
      Object.assign(context, buildFrontContext(actor, { ...who, newId: this.newId, tsDraft: this.tsDraft }));
    } else if (partId === "back") {
      Object.assign(context, await buildBackContext(actor, who));
      context.portraitFrame = frameStyle(this.portraitFramer.frameFor(context.img));
      if (who.edit) context.pf = this.#portraitTools(context.img);
    } else if (partId === "themes") {
      // The players' theme cards (theme-card.hbs uses @root.uid in field ids).
      context.uid = this.id;
      context.edit = this.editMode;
      context.themeCards = context.limited ? [] : buildDangerThemeCards(actor, cleanFlips(readUiState(actor).flipped));
      const canAdd = this.editMode && (actor.mainThemes?.length ?? 0) < 4;
      context.addSlot = canAdd ? { id: "empty-add", empty: true, canAdd: true } : null;
    }
    return context;
  }

  /**
   * A change re-renders only the face that shows it (plan § 4): the
   * back-only fields re-render the back, the items and everything else the
   * front, the name / image / short description both.
   */
  _configureRenderOptions(options) {
    if (this.rendered && (this.element.dataset.limited === "true") !== this.limitedView) {
      options.parts = ["front", "back", "themes"];
    }
    if (this.rendered && !options.parts) {
      const parts = this.#partsForChange(options.renderContext, options.renderData);
      if (parts) options.parts = parts;
    }
    super._configureRenderOptions(options);
  }

  /** The faces a document change touches, or null for both. */
  #partsForChange(context, data) {
    if (!context) return null;
    if (/^(create|update|delete)items$/i.test(context)) return ["front", "themes"];
    if (context !== "updateActor" || !data || typeof data !== "object") return null;
    const keys = Object.keys(foundry.utils.flattenObject(data)).filter(k => k !== "_id" && !k.startsWith("_stats"));
    if (!keys.length) return null;
    const under = (key, list) => list.some(f => key === f || key.startsWith(`${f}.`));
    if (keys.some(k => under(k, BOTH_FACES))) return null;
    const back = keys.some(k => under(k, BACK_ONLY));
    const front = keys.some(k => !under(k, BACK_ONLY));
    if (back && front) return null;
    return back ? ["back"] : ["front"];
  }

  /** The portrait tools' state (templates/portrait-tools.hbs). */
  #portraitTools(img) {
    const upload = canUploadImages();
    const clipboard = canReadClipboard();
    let pasteHint = "MistHUD.portrait.pasteHint";
    if (!upload) pasteHint = "MistHUD.portrait.noUpload";
    else if (!clipboard) pasteHint = "MistHUD.portrait.pasteKeyOnly";
    return {
      framing: this.portraitFramer.active,
      framed: hasPortraitFrame(this.actor, img),
      canPaste: upload && clipboard,
      pasteHint: game.i18n.localize(pasteHint),
      canRestore: upload && !!previousPortrait(this.actor),
      token: this.tokenMaker.toolsContext(),
      canToken: canMakeTokens(),
      tokenHint: game.i18n.localize(canMakeTokens() ? "MistHUD.portrait.tokenHint" : "MistHUD.portrait.tokenNoUpload"),
    };
  }

  /** Whether this card's NPC uses `template` (a danger template), directly or through another template. */
  usesTemplate(template) {
    const seen = new Set();
    const walk = (actor, depth) => {
      if (!actor || depth > TEMPLATE_DEPTH || seen.has(actor.id)) return false;
      seen.add(actor.id);
      let templates = [];
      try { templates = actor.getAttachedTemplates?.() ?? []; } catch { templates = []; }
      return templates.some(t => t?.id === template.id || walk(t, depth + 1));
    };
    return !!template && this.actor?.id !== template.id && walk(this.actor, 1);
  }

  // ── The card ────────────────────────────────────────────────────────────────

  /**
   * The front and back are the card's faces: they go inside one flip card.
   * The Themes tab sits in the card beside them (not turned by the flip).
   */
  _replaceHTML(result, content, options) {
    let card = content.querySelector(":scope > .mh-cs-card");
    if (!card) {
      card = document.createElement("div");
      card.className = "mh-cs-card mh-npc-card-card";
      card.dataset.cardId = CARD_ID;
      const inner = document.createElement("div");
      inner.className = "mh-cs-card-inner";
      card.append(inner);
      content.append(card);
    }
    card.classList.toggle("flipped", this.limitedView || this.cardFlipped);
    const { themes, ...faces } = result;
    super._replaceHTML(faces, card.querySelector(":scope > .mh-cs-card-inner"), options);
    if (themes) super._replaceHTML({ themes }, card, options);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const card = this.element.querySelector(".mh-npc-card-card");
    const flipped = card?.classList.contains("flipped");
    card?.querySelector(":scope > .mh-cs-card-inner > .mh-cs-front")?.toggleAttribute("inert", !!flipped);
    card?.querySelector(":scope > .mh-cs-card-inner > .mh-cs-back")?.toggleAttribute("inert", !flipped);
    // The theme cards' turned-away faces, as on the character card sheet.
    for (const themeCard of card?.querySelectorAll(".mh-npc-themes-face .mh-cs-card") ?? []) {
      const turned = themeCard.classList.contains("flipped");
      themeCard.querySelector(":scope > .mh-cs-card-inner > .mh-cs-front")?.toggleAttribute("inert", turned);
      themeCard.querySelector(":scope > .mh-cs-card-inner > .mh-cs-back")?.toggleAttribute("inert", !turned);
    }
    this.element.dataset.face = flipped ? "back" : "front";
    this.element.dataset.game = context.game ?? "";
    this.element.dataset.limited = String(context.limited);
    this.element.dataset.tooltipClass = "mh-cs-tooltip";
    this.#syncLockControl();
    this.#syncTab();
    // The names are fitted, then the card takes the taller face's height.
    this.#unwatchFit?.();
    this.#unwatchFit = watchFit(card);
    this.#fitHeight();
    // An image in the story (enriched HTML) changes the back's height when it loads.
    for (const img of card?.querySelectorAll(".mh-npc-story img") ?? []) {
      if (!img.complete) img.addEventListener("load", () => this.#fitHeight(), { once: true });
    }
    this.#preparePlay();
    this.#prepareEdit();
    // Frame mode survives a re-render: the draft is drawn again, with its ghost.
    if (this.portraitFramer.active) this.portraitFramer.paint();
    // So does token mode (its box and paint live in the maker).
    if (this.tokenMaker.active) this.tokenMaker.paint();
  }

  /**
   * Edit mode: the textareas fit their text; a new spectrum or move gets its
   * name field focused and selected, the blank tag row its field.
   */
  #prepareEdit() {
    if (!this.editMode) return;
    for (const area of this.element.querySelectorAll("textarea.mh-npc-autogrow")) growTextarea(area);
    let focus = null;
    if (this.focusNew && this.newId) {
      focus = this.element.querySelector('[data-new="true"] :is(input[data-npc-field="moveName"], input[data-npc-field="spectrumName"])');
      if (focus) this.focusNew = false;
    } else if (this.focusDraft) {
      focus = this.element.querySelector('input[data-npc-field="tsDraft"]');
      if (focus) this.focusDraft = false;
    }
    if (focus) {
      focus.scrollIntoView({ block: "nearest" });
      focus.focus();
      focus.select?.();
    }
  }

  /**
   * Play on the front: chips and move-text spans drag onto tokens. Might
   * icons post their move, and owners can apply an ||auto|| status.
   */
  #preparePlay() {
    const front = this.element.querySelector(".mh-npc-face.mh-cs-front");
    if (!front) return;
    bindNpcDragSources(front, () => this.actor, { exclude: ".missing" });
    const postLabel = game.i18n.localize("MistHUD.npcCard.postMove");
    for (const icon of front.querySelectorAll(".mh-npc-might .mighty-icon")) {
      icon.dataset.action = "playMove";
      icon.setAttribute("role", "button");
      icon.setAttribute("aria-label", icon.closest("[data-move-id]")?.dataset.tooltip || postLabel);
      icon.tabIndex = 0;
    }
    if (!this.actor.isOwner || this.editMode) return;
    const label = game.i18n.localize("MistHUD.npcCard.applyAutoStatus");
    for (const span of front.querySelectorAll(".npc-status-moves.auto-status")) {
      span.dataset.tooltip = label;
      span.setAttribute("role", "button");
      span.tabIndex = 0;
    }
  }

  _onClose(options) {
    this.portraitFramer.destroy();
    this.tokenMaker.destroy();
    if (this.#onPaste) document.removeEventListener("paste", this.#onPaste);
    if (this.#onPasteKey) document.removeEventListener("keydown", this.#onPasteKey, true);
    this.#onPaste = this.#onPasteKey = null;
    this.#unwatchFit?.();
    this.#unwatchFit = null;
    if (this.#onFontsLoaded) document.fonts?.removeEventListener?.("loadingdone", this.#onFontsLoaded);
    this.#onFontsLoaded = null;
    super._onClose(options);
  }

  /**
   * The card fits its content (plan § 10, "Card height"): both faces take
   * the height of the taller one, between MIN_H and MAX_H at the reference
   * width, so the flip never changes the size. Past MAX_H the moves (front)
   * and the story (back) scroll. Measured with the faces in their natural
   * height (.mh-npc-measuring), then set as the card's aspect ratio, so it
   * scales with the window like everything else in cqw.
   */
  #fitHeight() {
    const card = this.element?.querySelector(".mh-npc-card-card");
    const width = card?.clientWidth;
    if (!width) return;
    card.classList.add("mh-npc-measuring");
    const sides = this.themesTab
      ? card.querySelectorAll(":scope > .mh-npc-themes-face")
      : card.querySelectorAll(":scope > .mh-cs-card-inner > .mh-npc-face");
    const natural = Math.max(0, ...[...sides].map(side => side.offsetHeight));
    card.classList.remove("mh-npc-measuring");
    const height = Math.min(MAX_H, Math.max(MIN_H, Math.ceil(natural * REF_W / width)));
    card.style.aspectRatio = `${REF_W} / ${height}`;
  }

  /** Keep the scroll position of the moves and the story across a re-render. */
  _preSyncPartState(partId, newElement, priorElement, state) {
    super._preSyncPartState(partId, newElement, priorElement, state);
    state.mhScroll = [...priorElement.querySelectorAll(SCROLLERS)]
      .filter(el => el.scrollTop)
      .map(el => [el.dataset.scrollKey, el.scrollTop]);
    // Edit mode: what is being typed in a field survives a re-render that
    // something else caused (the selection hooks, another user's change),
    // and a focused button without a name keeps the focus.
    const active = document.activeElement;
    if (!active || !priorElement.contains(active)) return;
    if (active.name && active.matches("input[type='text'], textarea")) {
      state.mhTyped = {
        name: active.name,
        value: active.value,
        dirty: active.value !== active.defaultValue,
        start: active.selectionStart,
        end: active.selectionEnd,
        editing: !!active.closest(".mh-npc-move-text-edit.editing"),
      };
    } else {
      state.mhFocus = focusSelector(active);
    }
  }

  _syncPartState(partId, newElement, priorElement, state) {
    super._syncPartState(partId, newElement, priorElement, state);
    this.#restoreTyping(newElement, state);
    if (!state.mhScroll?.length) return;
    // The card's height is fitted after the parts sync: restore again then.
    const restore = () => {
      for (const [key, top] of state.mhScroll) {
        const el = newElement.querySelector(`[data-scroll-key="${CSS.escape(key)}"]`);
        if (el) el.scrollTop = top;
      }
    };
    restore();
    requestAnimationFrame(restore);
  }

  /** Put back what was being typed (see _preSyncPartState). */
  #restoreTyping(root, state) {
    if (state.mhFocus) restoreFocus(root, state.mhFocus);
    const typed = state.mhTyped;
    if (!typed) return;
    const field = root.querySelector(`[name="${CSS.escape(typed.name)}"]`);
    if (!field) return;
    if (typed.editing) field.closest(".mh-npc-move-text-edit")?.classList.add("editing");
    if (typed.dirty) field.value = typed.value;
    if (field.tagName === "TEXTAREA") growTextarea(field);
    field.focus({ preventScroll: true });
    try { field.setSelectionRange(typed.start, typed.end); } catch { /* not a text field */ }
  }

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    this.#bindEditListeners();
    // Capture scrolls on either face, including after a part is replaced.
    const scrollIdleTimers = new WeakMap();
    this.element.addEventListener("scroll", event => {
      const area = event.target;
      if (!area.matches?.(`${SCROLLERS}, .mh-npc-tag-list`)) return;
      area.classList.add("mh-npc-scrolling");
      clearTimeout(scrollIdleTimers.get(area));
      scrollIdleTimers.set(area, setTimeout(() => {
        area.classList.remove("mh-npc-scrolling");
        scrollIdleTimers.delete(area);
      }, 600));
    }, { capture: true });
    // Enter / Space on a face's band flips the card (the click is the
    // flipCard action); on any
    // other action that isn't a real button (chips, move names, markers,
    // ||auto|| spans) it clicks it.
    this.element.addEventListener("keydown", event => {
      if (selectTagReversedByKey(this, event)) return;
      if ((event.key !== "Enter" && event.key !== " ") || event.repeat) return;
      const target = event.target.closest?.('[data-action][role="button"], .npc-status-moves.auto-status[role="button"]');
      if (!target || target.tagName === "BUTTON" || target.closest(".window-header")) return;
      event.preventDefault();
      event.stopPropagation();
      const action = target.dataset.action;
      const themeCard = target.closest(".mh-npc-themes-face .mh-cs-card");
      if (action === "flipCard" && themeCard) this.#flipThemeCard(themeCard, { focus: true });
      else if (action === "flipCard") this.#flipCard({ focus: true });
      else target.click();
    });
    // An ||auto|| span gives its status to the NPC.
    this.element.addEventListener("click", event => {
      if (this.editMode) return;
      const auto = event.target.closest?.(".mh-cs-front .npc-status-moves.auto-status");
      if (auto) {
        event.preventDefault();
        event.stopPropagation();
        void this.#applyAutoStatus(auto);
      }
    });
    // System draggables (chat, scene tags, deck cards) dropped on the card
    // go to the NPC, the system's way (the NPC HUD's drop target).
    bindDropTarget(this.element, () => this.actor);
    // A web font changes the text's height: fit the card again.
    this.#onFontsLoaded = () => requestAnimationFrame(() => this.#fitHeight());
    document.fonts?.addEventListener?.("loadingdone", this.#onFontsLoaded);
    document.fonts?.ready?.then(() => this.#onFontsLoaded?.());
  }

  /**
   * Edit mode's listeners, once per window: a field committed (change: Enter,
   * leaving it, a pick list, a core editor saved), the keys on the fields,
   * a textarea growing, leaving a new item or the blank tag row, and the
   * moves' drag handles.
   */
  #bindEditListeners() {
    const el = this.element;
    el.addEventListener("change", event => {
      const themeField = event.target.closest?.(".mh-npc-themes-face [data-edit]");
      if (themeField) {
        event.stopPropagation();
        void changeThemeField(this, themeField);
        return;
      }
      const field = event.target.closest?.("[data-npc-field]");
      if (!field || field.dataset.committed) return;
      event.stopPropagation();
      void (async () => {
        if (await changeMoveField(this, field)) return;
        await changeNpcField(this, field);
      })();
    });
    el.addEventListener("keydown", event => {
      if (onNpcFieldKey(this, event)) return;
      const themeField = event.target.closest?.(".mh-npc-themes-face [data-edit]");
      if (themeField) {
        // As on the character card sheet: Shift+Enter is a new line in the
        // motivation, a data-multiline field (the notes) keeps Enter.
        const commit = event.key === "Enter" && !("multiline" in themeField.dataset)
          && !(event.shiftKey && themeField.dataset.edit === "themeField");
        if (!commit && event.key !== "Escape") return;
        event.preventDefault();
        if (!commit) {
          event.stopPropagation();
          themeField.value = themeField.defaultValue;
        }
        themeField.blur();
        return;
      }
      // A move's text: Esc puts it back and closes it; Ctrl+Enter saves it.
      const area = event.target.closest?.('textarea[data-npc-field="moveText"]');
      if (!area) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        area.value = area.defaultValue;
        area.closest(".mh-npc-move-text-edit")?.classList.remove("editing");
        area.blur();
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        area.blur();
      }
    });
    el.addEventListener("input", event => {
      const area = event.target.closest?.("textarea.mh-npc-autogrow");
      if (area) growTextarea(area);
    });
    el.addEventListener("focusout", event => {
      const target = event.target;
      const next = event.relatedTarget;
      // A move's text left unchanged: back to the preview.
      if (target.matches?.('textarea[data-npc-field="moveText"]') && target.value === target.defaultValue) {
        target.closest(".mh-npc-move-text-edit")?.classList.remove("editing");
      }
      // The blank tag row left empty: it goes.
      if (target.matches?.('input[data-npc-field="tsDraft"]') && !target.value.trim() && !target.dataset.committed) {
        setTimeout(() => {
          if (!target.isConnected || document.activeElement === target) return;
          this.tsDraft = false;
          this.render({ parts: ["front"] });
        }, 0);
      }
      // A new spectrum or move left: kept when named, deleted otherwise.
      const block = target.closest?.("[data-new='true']");
      if (block && !(next && block.contains(next))) {
        setTimeout(() => {
          if (!block.isConnected || block.contains(document.activeElement)) return;
          void leaveNewItem(this, block);
        }, 0);
      }
    });
    bindMoveDrag(this);
    this.portraitFramer.bind(el);
    this.tokenMaker.bind(el);
    this.#bindPaste();
  }

  /** The pointer is over the back's portrait tools, in edit mode, and the back shows. */
  #overPortrait() {
    if (!this.rendered || !this.editMode || this.portraitFramer.active || this.tokenMaker.active) return false;
    if (this.element.dataset.face !== "back" || this.element.dataset.tab === "themes") return false;
    return !!this.element.querySelector(".mh-cs-back > .mh-pf-tools")?.matches(":hover");
  }

  /**
   * Ctrl+V over the portrait (edit mode) pastes the clipboard's image as
   * the portrait (plan § 2.4): the paste event works without a secure
   * context. Its keydown is kept from the core's canvas paste.
   */
  #bindPaste() {
    const editable = target => target?.closest?.("input, textarea, [contenteditable], prose-mirror");
    this.#onPasteKey = event => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "v" || editable(event.target)) return;
      if (this.#overPortrait()) event.stopPropagation();
    };
    this.#onPaste = event => {
      if (editable(event.target) || !this.#overPortrait()) return;
      event.preventDefault();
      if (!canUploadImages()) {
        ui.notifications.warn(game.i18n.localize("MistHUD.portrait.noUpload"));
        return;
      }
      void pastePortrait(this.actor, pastedImage(event));
    };
    document.addEventListener("keydown", this.#onPasteKey, true);
    document.addEventListener("paste", this.#onPaste);
  }

  /** The header strip: the card / Themes tabs before the controls, the lock before ×. */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);
    frame.dataset.mode = this.editMode ? "edit" : "play";
    frame.classList.toggle("mh-npc-large", largeSheet());
    const header = frame.querySelector(".window-header");
    if (header) {
      const tabs = document.createElement("div");
      tabs.className = "mh-npc-tabs";
      tabs.setAttribute("role", "tablist");
      tabs.setAttribute("aria-label", game.i18n.localize("MistHUD.npcCard.tabsLabel"));
      tabs.hidden = true;
      for (const [tab, label] of [["card", ""], ["themes", game.i18n.localize("MistHUD.npcCard.tabThemes")]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "mh-npc-tab";
        button.dataset.action = "showTab";
        button.dataset.tab = tab;
        button.setAttribute("role", "tab");
        button.textContent = label;
        tabs.append(button);
      }
      const first = header.querySelector(".header-control");
      if (first) first.before(tabs);
      else header.append(tabs);
    }
    if (this.document.isOwner) {
      const close = header?.querySelector('[data-action="close"]');
      const label = game.i18n.localize("MistHUD.cardSheet.unlockSheet");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "header-control icon fa-solid fa-lock mh-cs-lock";
      button.dataset.action = "toggleLock";
      button.dataset.tooltip = label;
      button.setAttribute("aria-label", label);
      if (close) close.before(button);
      else header?.append(button);
    }
    return frame;
  }

  /** The ⋮ menu, including the shared reading-size preference. */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    if (this.document.isOwner) {
      controls.push({
        icon:   "fa-solid fa-circle-info",
        label:  "General.info.openDocumentation",
        action: "openTutorial",
      });
    }
    const large = largeSheet();
    controls.push({
      icon: large ? "fa-solid fa-magnifying-glass-minus" : "fa-solid fa-magnifying-glass-plus",
      label: large ? "MistHUD.cardSheet.normalSheet" : "MistHUD.cardSheet.largeSheet",
      action: "toggleLargeSheet",
    });
    return controls;
  }

  *_headerControlContextEntries() {
    const otherscape = getActiveSystem() === "otherscape";
    for (const entry of super._headerControlContextEntries()) {
      if (otherscape) entry.classes = [entry.classes, "mh-os-card-menu-item"].filter(Boolean).join(" ");
      yield entry;
    }
  }

  /** The lock control and data-mode follow the system's lock. */
  #syncLockControl() {
    const edit = this.editMode;
    this.element.dataset.mode = edit ? "edit" : "play";
    const button = this.element.querySelector(".window-header .mh-cs-lock");
    if (!button) return;
    const label = game.i18n.localize(edit ? "MistHUD.cardSheet.lockSheet" : "MistHUD.cardSheet.unlockSheet");
    button.classList.toggle("fa-lock-open", edit);
    button.classList.toggle("fa-lock", !edit);
    button.classList.toggle("active", edit);
    button.dataset.tooltip = label;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(edit));
    // The tooltip of the hovered lock shows the new label at once.
    if (game.tooltip?.element === button) game.tooltip.activate(button);
  }

  // ── Drops ───────────────────────────────────────────────────────────────────
  async _onDropItem(event, item) {
    const actor = this.actor;
    if (!actor.isOwner || !item || item.parent?.uuid === actor.uuid) return null;
    const type = item.system?.type ?? item.type;
    if (type === "tag") return actor.createStoryTag(item.name, true);
    if (type === "status") return statusDrop(actor, item.name, { tier: item.tier });
    if (type !== "themekit" && type !== "themebook") return null;
    return once(this, async () => {
      if (actor.mainThemes.length >= 4) return null;
      if (type === "themekit") {
        await actor.addThemeKit(item);
      } else {
        const book = await super._onDropItem(event, item);
        if (!book) return null;
        await actor.createNewTheme(`Unnamed ${book.displayedName ?? ""} Theme`, book);
      }
      await this.#showTab("themes");
      return null;
    });
  }

  async _onDropActor(event, actor) {
    return dropTemplate(this, actor);
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  /** A band: a theme card of the Themes tab flips itself, otherwise the NPC card flips. */
  static #onFlipCard(event, target) {
    const themeCard = target?.closest?.(".mh-npc-themes-face .mh-cs-card");
    return themeCard ? this.#flipThemeCard(themeCard) : this.#flipCard();
  }

  /** The Themes tab's empty slot: pick a themebook and make the theme (four at most). */
  static async #onAddTheme() {
    if (!this.editMode || this.actor.mainThemes.length >= 4) return;
    if (await EDIT_ACTIONS.addTheme.call(this)) await this.#showTab("themes");
  }

  /** A tab button in the header row: the card or its themes. */
  static #onShowTab(event, target) {
    return this.#showTab(target.dataset.tab);
  }

  /** A chip: tags neutral → −1 → +1 → burned, statuses neutral → −1 → +1 (the system's selection). */
  static async #onCycleSelection(event, target) {
    const item = this.actor.items.get(target.dataset.itemId);
    if (!item) return;
    if (item.type === "status") cycleNpcStatus(item);
    else await cycleNpcTag(item);
    // The selection is client-local and the hooks may not fire for every
    // change: the NPC HUD's rule, re-render after it.
    refreshNpcCardSelection();
  }

  /** A faded starting chip: put that one entry back on the NPC (the system's refresh, for one). */
  static async #onRestoreStarting(event, target) {
    const actor = this.actor;
    if (!actor.isOwner) return;
    const { kind, statusName, tagName } = target.dataset;
    const name = kind === "status" ? statusName : tagName;
    const defaults = actor.allDefaultTagsAndStatuses?.() ?? [];
    const entry = defaults.find(d => ("tier" in d ? "status" : "tag") === kind && d.name === name);
    if (!entry) return;
    if (kind === "status") await actor.createNewStatus(entry.name, entry.tier, 0, { hidden: !!entry.hidden });
    else await actor.createStoryTag(entry.name, true, { hidden: !!entry.hidden });
  }

  /** A move's name (or its marker): the system's move box, then chat. */
  static async #onPlayMove(event, target) {
    await this.#playMove(target.closest("[data-move-id]")?.dataset.moveId);
  }

  async #playMove(id) {
    if (!id || !game.user.isGM) return;
    const actor = this.actor;
    let moves = [];
    try { moves = actor.getGMMoves?.() ?? []; } catch { moves = []; }
    const move = moves.find(m => m.id === id) ?? actor.items.get(id);
    if (move) await postGMMove(move, actor);
  }

  /** ||name-N|| in a move: give that status to the NPC (as the system does when the move runs). */
  async #applyAutoStatus(span) {
    if (!this.actor.isOwner) return;
    const name = span.dataset.statusName;
    const tier = Number(span.dataset.tier);
    if (!name || !Number.isFinite(tier)) return;
    await applyAutoStatus(this.actor, name, tier);
  }

  /** A pip: the collective size / Scale (the system keeps its collective status in step). */
  static async #onSetCollective(event, target) {
    if (!this.actor.isOwner) return;
    const value = Math.max(1, Math.min(COLLECTIVE_MAX, Number(target.dataset.value) || 1));
    await this.actor.update({ "system.collectiveSize": value });
  }

  /** The label: back to 0. */
  static async #onResetCollective() {
    if (!this.actor.isOwner) return;
    await this.actor.update({ "system.collectiveSize": 0 });
  }

  /** ↺ in the Tags & Statuses title: back to the starting tags and statuses (the system's refresh). */
  static async #onRefreshDefaults() {
    if (!this.actor.isOwner) return;
    await this.actor.refreshDefaultTagsAndStatus();
  }

  /**
   * Flip the card in place (no re-render) and remember it for this actor.
   * The face turned away is inert; from the keyboard, the focus follows to
   * the band of the face now showing.
   */
  async #flipCard({ focus = false } = {}) {
    if (this.limitedView) return;
    const card = this.element.querySelector(".mh-npc-card-card");
    if (!card) return;
    const flipped = !card.classList.contains("flipped");
    const animate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    card.classList.toggle("flipping", animate);
    card.classList.toggle("flipped", flipped);
    // The header controls (over the card's top) take the ink of the face showing.
    this.element.dataset.face = flipped ? "back" : "front";
    const front = card.querySelector(":scope > .mh-cs-card-inner > .mh-cs-front");
    const back = card.querySelector(":scope > .mh-cs-card-inner > .mh-cs-back");
    front?.toggleAttribute("inert", flipped);
    back?.toggleAttribute("inert", !flipped);
    if (focus) (flipped ? back : front)?.querySelector('[data-action="flipCard"]')?.focus();
    if (animate) {
      const inner = card.querySelector(":scope > .mh-cs-card-inner");
      const done = () => card.classList.remove("flipping");
      inner?.addEventListener("transitionend", event => { if (event.target === inner) done(); });
      setTimeout(done, 1000);
    }
    await writeUiState(this.actor, { flipped: { [CARD_ID]: flipped } });
  }

  /**
   * Flip one theme card of the Themes tab in place, as on the character
   * card sheet (its band, or Enter / Space on it), and remember it.
   */
  async #flipThemeCard(card, { focus = false } = {}) {
    const cardId = card?.dataset.cardId;
    if (!cardId) return;
    const flipped = !card.classList.contains("flipped");
    const animate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    card.classList.toggle("flipping", animate);
    card.classList.toggle("flipped", flipped);
    const front = card.querySelector(":scope > .mh-cs-card-inner > .mh-cs-front");
    const back = card.querySelector(":scope > .mh-cs-card-inner > .mh-cs-back");
    front?.toggleAttribute("inert", flipped);
    back?.toggleAttribute("inert", !flipped);
    if (focus) (flipped ? back : front)?.querySelector('[data-action="flipCard"]')?.focus();
    if (animate) {
      const done = () => card.classList.remove("flipping");
      card.querySelector(":scope > .mh-cs-card-inner")?.addEventListener("transitionend", done, { once: true });
      setTimeout(done, 1000);
    }
    await writeUiState(this.actor, { flipped: { [cardId]: flipped } });
  }

  // ── The Themes tab ────────────────────────────────────────────────────────

  /** The danger has a Themes tab: it has themes, or its owner is editing it. */
  get hasThemesTab() {
    if (this.limitedView) return false;
    return (this.actor.mainThemes?.length ?? 0) > 0 || this.editMode;
  }

  /** The Themes tab is showing (client UI state, per actor). */
  get themesTab() {
    return this.hasThemesTab && readUiState(this.actor).open?.[THEMES_KEY] === true;
  }

  /**
   * Show the card ("card") or the Themes tab ("themes") in place: the other
   * one is hidden and inert, the card fits the one showing, and the tab is
   * remembered for this actor.
   */
  async #showTab(tab, { focus = false } = {}) {
    const themes = tab === "themes" && this.hasThemesTab;
    await writeUiState(this.actor, { open: { [THEMES_KEY]: themes } });
    if (!this.rendered) return;
    this.#syncTab();
    this.#fitHeight();
    this.setPosition({ height: "auto" });
    if (focus) this.element.querySelector(`.window-header .mh-npc-tab[data-tab="${themes ? "themes" : "card"}"]`)?.focus();
  }

  /** The tab buttons, the window's data-tab and which side is inert follow the tab state. */
  #syncTab() {
    const themes = this.themesTab;
    this.element.dataset.tab = themes ? "themes" : "card";
    const card = this.element.querySelector(".mh-npc-card-card");
    // The header controls take the ink of what shows: the Themes tab is on the front's art.
    this.element.dataset.face = !themes && card?.classList.contains("flipped") ? "back" : "front";
    card?.querySelector(":scope > .mh-cs-card-inner")?.toggleAttribute("inert", themes);
    card?.querySelector(":scope > .mh-npc-themes-face")?.toggleAttribute("inert", !themes);
    const tabs = this.element.querySelector(".window-header .mh-npc-tabs");
    if (!tabs) return;
    tabs.hidden = !this.hasThemesTab;
    const system = getActiveSystem();
    for (const button of tabs.querySelectorAll(".mh-npc-tab")) {
      const active = (button.dataset.tab === "themes") === themes;
      if (button.dataset.tab === "card") button.textContent = game.i18n.localize(`MistHUD.npcCard.tabCard.${system}`);
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    }
  }
}

// ── Re-render hooks (init.js) ─────────────────────────────────────────────────
// The card's own actor and items re-render it through the core. These add
// what the core doesn't: the danger templates it uses, and the system's
// selection (influence, chip states), which is client-local.

/** Every open NPC card. */
function openNpcCards() {
  return [...foundry.applications.instances.values()]
    .filter(app => app instanceof MistNpcCardSheet && app.rendered);
}

/**
 * The system's selection changed (TagOrStatusSelected /
 * TagOrStatusSelectChange): re-render the fronts. One click can fire both
 * hooks, so the renders are gathered into one.
 */
export const refreshNpcCardSelection = foundry.utils.debounce(() => {
  for (const app of openNpcCards()) app.render({ parts: ["front", "themes"] });
}, 50);

/**
 * A threat changed (updateActor) or one of its items did: the cards of the
 * NPCs that use it as a danger template show its moves, limits and
 * starting tags, so their fronts follow.
 * @param {Actor} actor
 */
export function refreshNpcCardsForTemplate(actor) {
  if (actor?.type !== "threat") return;
  for (const app of openNpcCards()) {
    if (app.usesTemplate(actor)) app.render({ parts: ["front"] });
  }
}

/**
 * Phase 7, keyboard focus: an action that opens a dialog (status +/−, the
 * themebook and question pickers, Sure? boxes, the system's confirms) left
 * the focus on the page when the dialog closed, so a keyboard user had to Tab
 * through the whole card again. Once the action is done, a focus that fell
 * to the page goes back to the control, or the same control after a
 * re-render (the re-render's own focus keeping takes it from there).
 */
function returnFocus(handler) {
  return async function (event, target) {
    const selector = focusSelector(target);
    try {
      return await handler.call(this, event, target);
    } finally {
      if (selector) await refocus(this, selector);
    }
  };
}

/** How long a closing dialog may keep the focus before the card gives up on it, in ms. */
const DIALOG_CLOSE_MS = 1000;

async function refocus(app, selector) {
  // A dialog's promise settles before its window has closed: wait for the
  // focus to leave it. A window that stays open (an item sheet) keeps it.
  const held = document.activeElement;
  if (held && held !== document.body && !app.element?.contains(held)) {
    const until = performance.now() + DIALOG_CLOSE_MS;
    while (document.activeElement === held && held.isConnected && performance.now() < until) {
      await new Promise(resolve => setTimeout(resolve, 16));
    }
  }
  // Not `app.rendered`: it is false while the change's re-render runs.
  const active = document.activeElement;
  if (app.element?.isConnected && (!active || active === document.body)) restoreFocus(app.element, selector);
}

{
  const actions = MistNpcCardSheet.DEFAULT_OPTIONS.actions;
  for (const [name, action] of Object.entries(actions)) {
    if (typeof action === "function") actions[name] = returnFocus(action);
    else if (typeof action?.handler === "function") actions[name] = { ...action, handler: returnFocus(action.handler) };
  }
}

// The back's text editors (user, 2026-11-28): the card is narrow, so its
// editors keep the Format menu, lists, link, clear, save and HTML source.
const EDITOR_ITEMS = new Set(["bullet-list", "number-list", "link", "clear-formatting", "save", "source-code", "cancel-html"]);
const onCardEditor = menu => !!menu?.view?.dom?.closest?.(".mh-npc-card .mh-npc-editor");
Hooks.on("getProseMirrorMenuDropDowns", (menu, dropdowns) => {
  if (!onCardEditor(menu)) return;
  for (const key of Object.keys(dropdowns)) if (key !== "format") delete dropdowns[key];
  // Foundry clones the list into a popup attached to the body.
  if (getActiveSystem() === "otherscape") {
    for (const entry of dropdowns.format?.entries ?? []) {
      entry.class = [entry.class, "mh-os-card-menu-item"].filter(Boolean).join(" ");
    }
  }
});
Hooks.on("getProseMirrorMenuItems", (menu, items) => {
  if (!onCardEditor(menu)) return;
  for (let i = items.length - 1; i >= 0; i--) if (!EDITOR_ITEMS.has(items[i].action)) items.splice(i, 1);
});
