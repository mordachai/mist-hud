// npc-card-sheet.js — MistNpcCardSheet, the alternative sheet for threats
// (NPCs, dangers, challenges): one flip card, play front / story back
// (docs/npc-card-plan.md).
//
// The frameless floating window (styles/floating-sheet.css) with the header
// strip (lock, ⋮ menu with "Open system sheet", ×) and one card that flips.
// Phase 1: the read-only faces (npc-card-context.js): the front for play
// (spectrums / limits, collective, Tags & Statuses, the moves, the Themes
// accordion) and the back for the story (portrait, identity lines,
// description, biography, GM notes). The card's height fits the taller face,
// up to 640 px at the reference width.
//
// The system stays the source of truth: reads through its documents and
// npc-moves.js, writes through document methods, everything else through
// card-sheet/system-adapter.js.

import { getActiveSystem } from "../constants.js";
import { openSystemSheet } from "../card-sheet/system-adapter.js";
import { toggleLock } from "../card-sheet/edit-actions.js";
import { readUiState, writeUiState } from "../card-sheet/ui-state.js";
import { watchFit } from "../card-sheet/card-fit.js";
import { buildBackContext, buildFrontContext, npcPortrait } from "./npc-card-context.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

const TEMPLATE_DIR = "modules/mist-hud/templates/npc-card";

/** Every NPC card template, preloaded in init.js. */
export const NPC_CARD_TEMPLATES = [
  `${TEMPLATE_DIR}/npc-front.hbs`,
  `${TEMPLATE_DIR}/npc-back.hbs`,
  `${TEMPLATE_DIR}/npc-theme.hbs`,
];

/** The card's key in the card sheet's UI state (cardSheetState, per actor uuid). */
const CARD_ID = "npc";

/** The Themes accordion's key in the UI state's `open` map. */
const THEMES_KEY = "npcThemes";

/** The card's reference width and its height range, in px (plan § 10, "Card height"). */
const REF_W = 340;
const MAX_H = 640;
const MIN_H = 360;

/** The scrolling areas whose position is kept across a re-render. */
const SCROLLERS = "[data-scroll-key]";

export class MistNpcCardSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["mh-floating-sheet", "mh-npc-card"],
    // The card (340 px wide at most) with 6 px each side and 12 px below
    // for its shadow; the height follows the card (plan § 4).
    position: { width: 352, height: "auto" },
    window: { resizable: false },
    // Every write goes through its own handler; a form submit writes nothing.
    form: { handler: MistNpcCardSheet.#onSubmitForm, submitOnChange: false, closeOnSubmit: false },
    actions: {
      flipCard:        MistNpcCardSheet.#onFlipCard,
      toggleThemes:    MistNpcCardSheet.#onToggleThemes,
      refreshDefaults: MistNpcCardSheet.#onRefreshDefaults,
      openSystemSheet: MistNpcCardSheet.#onOpenSystemSheet,
      toggleLock,
    },
  };

  static PARTS = {
    front: { template: NPC_CARD_TEMPLATES[0] },
    back:  { template: NPC_CARD_TEMPLATES[1] },
  };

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
    const who = { game: context.game, isGM: context.isGM };
    if (partId === "front") {
      Object.assign(context, buildFrontContext(actor, who));
      context.themesOpen = readUiState(actor).open?.[THEMES_KEY] === true;
    } else if (partId === "back") {
      Object.assign(context, await buildBackContext(actor, who));
    }
    return context;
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
  }

  _syncPartState(partId, newElement, priorElement, state) {
    super._syncPartState(partId, newElement, priorElement, state);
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

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    // Enter / Space on a face's band flips the card (the click is the
    // flipCard action), on the Themes heading opens or closes it.
    this.element.addEventListener("keydown", event => {
      if ((event.key !== "Enter" && event.key !== " ") || event.repeat) return;
      const action = event.target.closest?.('[data-action="flipCard"], [data-action="toggleThemes"]')?.dataset.action;
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      if (action === "flipCard") this.#flipCard({ focus: true });
      else this.#toggleThemes();
    });
    // A web font changes the text's height: fit the card again.
    this.#onFontsLoaded = () => requestAnimationFrame(() => this.#fitHeight());
    document.fonts?.addEventListener?.("loadingdone", this.#onFontsLoaded);
    document.fonts?.ready?.then(() => this.#onFontsLoaded?.());
  }

  /** The header strip: the lock before ×. */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);
    frame.dataset.mode = this.editMode ? "edit" : "play";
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

  /** The ⋮ menu: "Open system sheet". */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    if (this.document.isOwner || game.user.isGM) {
      controls.push({
        icon:   "fa-solid fa-book-open",
        label:  "MistHUD.cardSheet.openSystemSheet",
        action: "openSystemSheet",
      });
    }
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

  // ── Drops (phases 2–3) ──────────────────────────────────────────────────────
  // Nothing is copied onto the actor raw until the card handles drops itself.

  async _onDropItem() { return null; }

  async _onDropActor() { return null; }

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
