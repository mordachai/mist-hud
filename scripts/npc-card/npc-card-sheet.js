// npc-card-sheet.js — MistNpcCardSheet, the alternative sheet for threats
// (NPCs, dangers, challenges): one flip card, play front / story back
// (docs/npc-card-plan.md).
//
// The frameless floating window (styles/floating-sheet.css) with the header
// controls (lock, ⋮ menu with "Open system sheet", ×) laid over the card's
// top area (npc-card.css), and one card that flips.
// Phase 1: the read-only faces (npc-card-context.js): the front for play
// (spectrums / limits, collective, Tags & Statuses, the moves, the Themes
// accordion) and the back for the story (portrait, identity lines,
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

import { getActiveSystem } from "../constants.js";
import { applyAutoStatus, openSystemSheet, postGMMove } from "../card-sheet/system-adapter.js";
import { cycleNpcStatus, cycleNpcTag } from "../hud-state.js";
import { bindNpcDragSources } from "../npc-helpers.js";
import { bindDropTarget } from "../drop-relay.js";
import { toggleLock } from "../card-sheet/edit-actions.js";
import { largeSheet, readUiState, toggleLargeSheet, writeUiState } from "../card-sheet/ui-state.js";
import { fitCards, watchFit } from "../card-sheet/card-fit.js";
import { buildBackContext, buildFrontContext, npcPortrait } from "./npc-card-context.js";
import { NPC_EDIT_ACTIONS, changeNpcField, dropTemplate, onNpcFieldKey } from "./npc-card-actions.js";
import {
  MOVE_EDIT_ACTIONS, MOVE_HELP_TEMPLATE, bindMoveDrag, changeMoveField, growTextarea, leaveNewItem,
} from "./npc-move-editor.js";
import { focusSelector, restoreFocus } from "../card-sheet/focus-keep.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

const TEMPLATE_DIR = "modules/mist-hud/templates/npc-card";

/** Every NPC card template, preloaded in init.js. */
export const NPC_CARD_TEMPLATES = [
  `${TEMPLATE_DIR}/npc-front.hbs`,
  `${TEMPLATE_DIR}/npc-back.hbs`,
  `${TEMPLATE_DIR}/npc-theme.hbs`,
  `${TEMPLATE_DIR}/npc-move-edit.hbs`,
  MOVE_HELP_TEMPLATE,
];

/** The card's key in the card sheet's UI state (cardSheetState, per actor uuid). */
const CARD_ID = "npc";

/** The Themes accordion's key in the UI state's `open` map. */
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
const BOTH_FACES = ["name", "img", "system.short_description", "prototypeToken", "system.locked", "system.pronouns", "system.template_ids"];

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
      toggleThemes:    MistNpcCardSheet.#onToggleThemes,
      refreshDefaults: MistNpcCardSheet.#onRefreshDefaults,
      cycleSelection:  MistNpcCardSheet.#onCycleSelection,
      restoreStarting: MistNpcCardSheet.#onRestoreStarting,
      playMove:        MistNpcCardSheet.#onPlayMove,
      setCollective:   MistNpcCardSheet.#onSetCollective,
      resetCollective: MistNpcCardSheet.#onResetCollective,
      openSystemSheet: MistNpcCardSheet.#onOpenSystemSheet,
      toggleLargeSheet,
      toggleLock,
      ...NPC_EDIT_ACTIONS,
      ...MOVE_EDIT_ACTIONS,
    },
  };

  static PARTS = {
    front: { template: NPC_CARD_TEMPLATES[0] },
    back:  { template: NPC_CARD_TEMPLATES[1] },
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
    return !this.actor.system.locked;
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

  /** card-fit.js watcher for the names. */
  #unwatchFit = null;
  /** Refits the height when a web font arrives. */
  #onFontsLoaded = null;

  /**
   * Limited view (plan § 3.5): a user with only Limited permission gets the
   * system's limited sheet, as on the character card sheet. The GM is never
   * limited.
   */
  get limitedView() {
    return !game.user.isGM && !!this.actor?.limited;
  }

  async render(options = {}, _options = {}) {
    if (this.limitedView) {
      const force = options === true || options?.force;
      if (force) await openSystemSheet(this.actor);
      if (this.rendered) await this.close();
      return this;
    }
    return super.render(options, _options);
  }

  static async #onSubmitForm() {}

  // ── Context ─────────────────────────────────────────────────────────────────

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.actor;
    // An external module may encrypt the moves (the system's threat sheet getData).
    for (const gmmove of actor.gmmoves ?? []) {
      if ("decryptData" in gmmove) await gmmove.decryptData();
    }
    context.actor = actor;
    context.game = getActiveSystem();
    context.name = actor.name;
    context.img = npcPortrait(actor);
    context.isGM = game.user.isGM;
    context.flipLabel = game.i18n.format("MistHUD.cardSheet.flip", { name: actor.name });
    return context;
  }

  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    const actor = this.actor;
    const who = { game: context.game, isGM: context.isGM, edit: this.editMode };
    if (partId === "front") {
      Object.assign(context, buildFrontContext(actor, { ...who, newId: this.newId, tsDraft: this.tsDraft }));
      context.themesOpen = readUiState(actor).open?.[THEMES_KEY] === true;
    } else if (partId === "back") {
      Object.assign(context, await buildBackContext(actor, who));
    }
    return context;
  }

  /**
   * A change re-renders only the face that shows it (plan § 4): the
   * back-only fields re-render the back, the items and everything else the
   * front, the name / image / short description both.
   */
  _configureRenderOptions(options) {
    if (this.rendered && !options.parts) {
      const parts = this.#partsForChange(options.renderContext, options.renderData);
      if (parts) options.parts = parts;
    }
    super._configureRenderOptions(options);
  }

  /** The faces a document change touches, or null for both. */
  #partsForChange(context, data) {
    if (!context) return null;
    if (/^(create|update|delete)items$/i.test(context)) return ["front"];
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

  /** The two parts are the card's faces: render them inside one flip card. */
  _replaceHTML(result, content, options) {
    let card = content.querySelector(":scope > .mh-cs-card");
    if (!card) {
      card = document.createElement("div");
      card.className = "mh-cs-card mh-npc-card-card";
      card.dataset.cardId = CARD_ID;
      card.classList.toggle("flipped", this.cardFlipped);
      const inner = document.createElement("div");
      inner.className = "mh-cs-card-inner";
      card.append(inner);
      content.append(card);
    }
    super._replaceHTML(result, card.querySelector(".mh-cs-card-inner"), options);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const card = this.element.querySelector(".mh-cs-card");
    const flipped = card?.classList.contains("flipped");
    card?.querySelector(".mh-cs-front")?.toggleAttribute("inert", !!flipped);
    card?.querySelector(".mh-cs-back")?.toggleAttribute("inert", !flipped);
    this.element.dataset.face = flipped ? "back" : "front";
    this.element.dataset.game = context.game ?? "";
    this.element.dataset.tooltipClass = "mh-cs-tooltip";
    this.#syncLockControl();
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
   * Play on the front: the chips and the move-text spans drag onto tokens
   * (the NPC HUD's code); an owner can click an ||auto|| span to give its
   * status to the NPC.
   */
  #preparePlay() {
    const front = this.element.querySelector(".mh-cs-front");
    if (!front) return;
    bindNpcDragSources(front, () => this.actor, { exclude: ".missing" });
    if (!this.actor.isOwner || this.editMode) return;
    const label = game.i18n.localize("MistHUD.npcCard.applyAutoStatus");
    for (const span of front.querySelectorAll(".npc-status-moves.auto-status")) {
      span.dataset.tooltip = label;
      span.setAttribute("role", "button");
      span.tabIndex = 0;
    }
  }

  _onClose(options) {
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
    const card = this.element?.querySelector(".mh-cs-card");
    const width = card?.clientWidth;
    if (!width) return;
    card.classList.add("mh-npc-measuring");
    const natural = Math.max(...[...card.querySelectorAll(".mh-cs-face")].map(face => face.offsetHeight));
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
    // flipCard action), on the Themes heading opens or closes it; on any
    // other action that isn't a real button (chips, move names, markers,
    // ||auto|| spans) it clicks it.
    this.element.addEventListener("keydown", event => {
      if ((event.key !== "Enter" && event.key !== " ") || event.repeat) return;
      const target = event.target.closest?.('[data-action][role="button"], .npc-status-moves.auto-status[role="button"]');
      if (!target || target.tagName === "BUTTON" || target.closest(".window-header")) return;
      event.preventDefault();
      event.stopPropagation();
      const action = target.dataset.action;
      if (action === "flipCard") this.#flipCard({ focus: true });
      else if (action === "toggleThemes") this.#toggleThemes();
      else target.click();
    });
    // An ||auto|| span gives its status to the NPC; a Might line's icon posts its move.
    this.element.addEventListener("click", event => {
      if (this.editMode) return;
      const auto = event.target.closest?.(".mh-cs-front .npc-status-moves.auto-status");
      if (auto) {
        event.preventDefault();
        event.stopPropagation();
        void this.#applyAutoStatus(auto);
        return;
      }
      const might = event.target.closest?.(".mh-npc-might .mighty-icon");
      if (might) {
        event.preventDefault();
        void this.#playMove(might.closest("[data-move-id]")?.dataset.moveId);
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
  }

  /** The header strip: the lock before ×. */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);
    frame.dataset.mode = this.editMode ? "edit" : "play";
    frame.classList.toggle("mh-npc-large", largeSheet());
    if (this.document.isOwner) {
      const header = frame.querySelector(".window-header");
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
    if (this.document.isOwner || game.user.isGM) {
      controls.push({
        icon:   "fa-solid fa-book-open",
        label:  "MistHUD.cardSheet.openSystemSheet",
        action: "openSystemSheet",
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
  }

  // ── Drops ───────────────────────────────────────────────────────────────────
  // Items are never copied onto the NPC raw (system draggables go through
  // bindDropTarget); a threat dropped on the card becomes a danger template.

  async _onDropItem() { return null; }

  async _onDropActor(event, actor) {
    return dropTemplate(this, actor);
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  static #onFlipCard() {
    return this.#flipCard();
  }

  static #onOpenSystemSheet() {
    return openSystemSheet(this.actor);
  }

  static #onToggleThemes() {
    return this.#toggleThemes();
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

  /** Open or close the Themes accordion in place, refit the card and remember it. */
  async #toggleThemes() {
    const section = this.element.querySelector(".mh-npc-themes");
    if (!section) return;
    const open = section.classList.toggle("open");
    section.querySelector(".mh-npc-accordion")?.setAttribute("aria-expanded", String(open));
    this.#fitHeight();
    // Opened: scroll the moves so the themes come into view (only that list scrolls).
    const scroller = section.closest(".mh-npc-scroll");
    if (open && scroller) scroller.scrollTo({ top: section.offsetTop - scroller.offsetTop, behavior: "smooth" });
    await writeUiState(this.actor, { open: { [THEMES_KEY]: open } });
  }

  /**
   * Flip the card in place (no re-render) and remember it for this actor.
   * The face turned away is inert; from the keyboard, the focus follows to
   * the band of the face now showing.
   */
  async #flipCard({ focus = false } = {}) {
    const card = this.element.querySelector(".mh-cs-card");
    if (!card) return;
    const flipped = !card.classList.contains("flipped");
    card.classList.add("flipping");
    card.classList.toggle("flipped", flipped);
    // The header controls (over the card's top) take the ink of the face showing.
    this.element.dataset.face = flipped ? "back" : "front";
    const front = card.querySelector(".mh-cs-front");
    const back = card.querySelector(".mh-cs-back");
    front?.toggleAttribute("inert", flipped);
    back?.toggleAttribute("inert", !flipped);
    if (focus) (flipped ? back : front)?.querySelector('[data-action="flipCard"]')?.focus();
    const inner = card.querySelector(".mh-cs-card-inner");
    const done = () => card.classList.remove("flipping");
    inner?.addEventListener("transitionend", done, { once: true });
    setTimeout(done, 1000);
    await writeUiState(this.actor, { flipped: { [CARD_ID]: flipped } });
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
  for (const app of openNpcCards()) app.render({ parts: ["front"] });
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

// The back's text editors (user, 2026-11-28): the card is narrow, so its
// editors keep the Format menu, lists, link, clear, save and HTML source.
const EDITOR_ITEMS = new Set(["bullet-list", "number-list", "link", "clear-formatting", "save", "source-code", "cancel-html"]);
const onCardEditor = menu => !!menu?.view?.dom?.closest?.(".mh-npc-card .mh-npc-editor");
Hooks.on("getProseMirrorMenuDropDowns", (menu, dropdowns) => {
  if (!onCardEditor(menu)) return;
  for (const key of Object.keys(dropdowns)) if (key !== "format") delete dropdowns[key];
});
Hooks.on("getProseMirrorMenuItems", (menu, items) => {
  if (!onCardEditor(menu)) return;
  for (let i = items.length - 1; i >= 0; i--) if (!EDITOR_ITEMS.has(items[i].action)) items.splice(i, 1);
});
