// card-sheet.js — MistCardSheet, the alternative character sheet (docs/card-sheet-plan.md).
//
// ApplicationV2 actor sheet registered next to the system's sheet (init.js),
// picked per actor in the Sheet selector. The system stays the source of
// truth: reads go through getters.js, writes through document methods, and
// anything else through system-adapter.js.
//
// Move bar, layer 1 (the four main themes), layer 2 (character card, crew
// themes, every extra theme), flip cards, the layer swap, the active-extra
// switch, the "Open system sheet" entry of the header's menu, and edit mode (phase 3):
// the system's lock (`actor.system.locked`; unlocked = edit mode) toggled by
// a header control, inline inputs saved on change, and the edit actions of
// edit-actions.js. The window carries data-mode="play" | "edit". Play mode
// (phase 4): clicking a tag name selects it in the system's selection
// (play-actions.js), and a selection change re-renders both layers.
// The tags-deck (phase 5, tags-deck.js): the "deck" part, a stack of
// tracking cards at the right of the layers, which can be detached into its
// own window.
// Fixes phase 4 (portrait.js): the header bar spans the theme cards only,
// the Portrait button cycles a portrait / Hero Shot at the left (part
// "portrait"), the sheet cards are tilted a little, and the back layer is
// offset sideways from the front one (CSS).
// Polish (phase 8): the keyboard focus kept across re-renders
// (focus-keep.js), Shift+Enter selects a tag reversed, the arrow keys move
// between Otherscape's move tabs, and a Limited user gets the system's
// limited view (portrait, name, biography) instead of the cards.

import { buildLayer1Context, buildLayer2Context, buildBackpackContext, characterCardIcon, isEditMode } from "./card-sheet-context.js";
import { watchFit } from "./card-fit.js";
import { prepareMoveBar, executeMove } from "./move-bar.js";
import {
  openSystemSheet, systemSheetFlips, logModification, creationLocation, statusDrop,
} from "./system-adapter.js";
import { EDIT_ACTIONS, changeThemeField, changeActorField } from "./edit-actions.js";
import { CHARACTER_ACTIONS, changeHelpHurt } from "./character-actions.js";
import { PLAY_ACTIONS, selectTagReversedByKey } from "./play-actions.js";
import { LEGEND_ACTIONS, changeRelationshipTarget, toggleBackpack } from "./legend-actions.js";
import { OTHERSCAPE_ACTIONS } from "./otherscape-actions.js";
import { readUiState, writeUiState, cleanFlips, deckState, portraitMode, largeSheet, toggleLargeSheet } from "./ui-state.js";
import {
  PORTRAIT_COLUMN, PORTRAIT_FRAME, REF_CARD_W, nextPortraitMode, portraitContext, portraitBiography, applyPortraitMask,
  clearMaskChecks, portraitMaskPicker, setPortraitMask, applyLookFlags, applyCardTilts, applyCardDecor, barPosition,
} from "./portrait.js";
import { PortraitFrameEditor, frameStyle } from "../portrait-frame.js";
import { PORTRAIT_TOOL_ACTIONS, bindPortraitPaste, portraitToolsContext } from "../portrait-tools.js";
import { CharacterNotes } from "./notes.js";
import { focusSelector, restoreFocus } from "./focus-keep.js";
import {
  DECK_TEMPLATES, DECK_ACTIONS, buildDeckContext, bindDeckListeners, deckRendered, focusDeckView,
  openDeckWindow, deckWindowFor, refreshAllDeckWindows,
} from "./tags-deck.js";
import { SheetSettingsForm } from "../settings-forms.js";
import { FLAG_KEYS, MODULE_ID, getActiveSystem } from "../constants.js";
import { CompactSheetPositionMixin } from "../floating-sheet.js";

/**
 * Extra window height per game, over the reference size. Legend (user,
 * 2026-11-20): the cards 20 px taller at the same proportions. The height
 * sets the card size there: 20 px more card is 20 × 219/579 ≈ 7.6 px more
 * width, and the peek and backpack room (0.7 card widths) take ~5 px more.
 * Otherscape (phase 7.2): the loadout's room over the cards (--mh-cs-top-k
 * 0.8 × 229 px, five rows) keeps the cards at 229 px: 1208 × 787 with the
 * header bar at the top (less TOP_BAR_SAVED), 1208 × 845 at the bottom
 * (measured).
 */
const EXTRA_WINDOW_HEIGHT = { legend: 26, otherscape: 208 };

/**
 * Extra window width per game. Otherscape (user, 2026-11-20): every card
 * 10 % bigger. The width sets the card size there (208 → 229 px wide at
 * 1208 × 661 instead of 1098 × 637, measured).
 */
const EXTRA_WINDOW_WIDTH = { otherscape: 110 };

/** The ⋮ menu's "Larger sheet" (user, 2026-11-21): the window's scale. */
const LARGE_SCALE = 1.15;

/**
 * The header bar at the top, in the room over the cards (Legend: the
 * parchment beside the backpack, user 2026-11-20; Otherscape: the dark
 * panel beside the loadout, phase 7.2): the band's row and gap (56 + 8)
 * less the 6 px the stage starts down are not needed; the window opens
 * that much shorter and the cards keep their size. Legend (user,
 * 2026-11-26): the parchment is ~22 px taller for the page tabs
 * (--mh-cs-top-k 0.62 instead of 0.5), so 22 px less is saved. City of
 * Mist (user, 2026-11-26): its paper bar is 104 px tall instead of the
 * shared strip's 56, so the window opens 48 px taller (a negative saving).
 */
const TOP_BAR_SAVED = { legend: 36, otherscape: 58, "city-of-mist": -48 };

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

const TEMPLATE_DIR = "modules/mist-hud/templates/card-sheet";

/** Every card sheet template and partial, preloaded in init.js. */
export const CARD_SHEET_TEMPLATES = [
  `${TEMPLATE_DIR}/move-bar.hbs`,
  `${TEMPLATE_DIR}/layer1.hbs`,
  `${TEMPLATE_DIR}/layer2.hbs`,
  `${TEMPLATE_DIR}/theme-card.hbs`,
  `${TEMPLATE_DIR}/character-card.hbs`,
  `${TEMPLATE_DIR}/card-band.hbs`,
  `${TEMPLATE_DIR}/peek-tab.hbs`,
  `${TEMPLATE_DIR}/improvement.hbs`,
  `${TEMPLATE_DIR}/tag-name.hbs`,
  DECK_TEMPLATES.part,
  DECK_TEMPLATES.columns,
  DECK_TEMPLATES.card,
  `${TEMPLATE_DIR}/portrait.hbs`,
  `${TEMPLATE_DIR}/backpack.hbs`,
  "modules/mist-hud/templates/portrait-tools.hbs",
];

const PORTRAIT_TEMPLATE = `${TEMPLATE_DIR}/portrait.hbs`;
const BACKPACK_TEMPLATE = `${TEMPLATE_DIR}/backpack.hbs`;

const LAYER_PARTS = ["layer1", "layer2"];

/** What a selection change shows in: both layers, the deck, and the totals by the move bar. */
const SELECTION_PARTS = ["moves", "layer1", "layer2", "backpack", "deck"];

/** Everything inside a card that scrolls (and the deck's spread view); its position is kept across re-renders. */
const SCROLLERS = ".mh-cs-scroll, .mh-cs-weakness-tags, .mh-cs-motivation-text, .mh-cs-title-input, .mh-cs-short-desc, .mh-cs-bu-improvements, [data-scroll-key]";

/** Actor fields shown on layer 2 only (the character card): a change re-renders layer 2 alone
 *  (and the portrait, for the name). */
const LAYER2_ACTOR_FIELDS = new Set([
  "name", "system.mythos", "system.logos", "system.short_description", "system.biography",
  "system.buildup", "system.unspentBU",
  // Otherscape: the character card's Essence (phase 7.3).
  "system.essence.isBurned", "system.essence.systemName",
]);

/** Actor fields the portrait shows (the biography under the name since phase 6). */
const PORTRAIT_ACTOR_FIELDS = new Set(["name", "img", "system.biography"]);

/** The portrait's framing flag (portrait-frame.js): its changes show in the portrait only. */
const PORTRAIT_FRAME_FLAG = `flags.${MODULE_ID}.${FLAG_KEYS.PORTRAIT_FRAME}`;
const isPortraitField = key => PORTRAIT_ACTOR_FIELDS.has(key) || key === PORTRAIT_FRAME_FLAG || key.startsWith(`${PORTRAIT_FRAME_FLAG}.`);

/** Theme fields that change only that theme's card (not the layer order or art). */
const THEME_TEXT_FIELDS = new Set(["name", "system.mystery"]);

// The sheet's own UI state (flips, front layer, the deck) is in ui-state.js.

export class MistCardSheet extends CompactSheetPositionMixin(HandlebarsApplicationMixin(ActorSheetV2)) {
  static DEFAULT_OPTIONS = {
    classes: ["mh-floating-sheet", "mh-card-sheet"],
    // Reference size (user, 2026-11-18): four ~204 x 520 City of Mist cards
    // (art 473 x 1203) with 12px gaps, under the 56px band and the 8px gap,
    // plus the back layer's header bands peeking out above (0.2 card widths
    // = 41px) and 6/12px room for the shadows. The height sets the card size
    // (content height − 64 = card width × (1203/473 + 0.2)). A smaller window
    // scales the cards down (container queries on the window content).
    // Phase 5: the tags-deck takes 0.96 of a card width at the right of the
    // layers. Fixes phase 4: the back layer is offset 0.1 card width to the
    // left, and 8 px each side leave room for the tilted cards
    // (12 + 16 + 3 × 12 + 5.06 × 204 ≈ 1096). The portrait column widens
    // the window (_initializeApplicationOptions).
    position: { width: 1098, height: 637 },
    window: { resizable: true },
    // Every write goes through its own change handler or action; a form
    // submit (Enter in an input) writes nothing.
    form: { handler: MistCardSheet.#onSubmitForm, submitOnChange: false, closeOnSubmit: false },
    actions: {
      rollMove:        MistCardSheet.#onRollMove,
      nextMoveGroup:   MistCardSheet.#onNextMoveGroup,
      selectMoveGroup: MistCardSheet.#onSelectMoveGroup,
      openSystemSheet: MistCardSheet.#onOpenSystemSheet,
      openSheetSettings: () => SheetSettingsForm.open(),
      toggleLargeSheet,
      openNotes:       MistCardSheet.#onOpenNotes,
      openHud:         MistCardSheet.#onOpenHud,
      flipCard:        MistCardSheet.#onFlipCard,
      showLayer:       MistCardSheet.#onShowLayer,
      setActiveExtra:  MistCardSheet.#onSetActiveExtra,
      cyclePortrait:   MistCardSheet.#onCyclePortrait,
      ...EDIT_ACTIONS,
      ...PORTRAIT_TOOL_ACTIONS,
      ...CHARACTER_ACTIONS,
      ...PLAY_ACTIONS,
      ...DECK_ACTIONS,
      ...LEGEND_ACTIONS,
      ...OTHERSCAPE_ACTIONS,
    },
  };

  // Scroll positions are kept by _preSyncPartState for every list (not only
  // the first match of a selector, as PARTS.scrollable does).
  static PARTS = {
    moves:  { template: CARD_SHEET_TEMPLATES[0] },
    portrait: { template: PORTRAIT_TEMPLATE },
    layer1: { template: CARD_SHEET_TEMPLATES[1] },
    layer2: { template: CARD_SHEET_TEMPLATES[2] },
    // Legend's backpack card (phase 6), tucked behind the front layer; empty elsewhere.
    backpack: { template: BACKPACK_TEMPLATE },
    deck:   { template: DECK_TEMPLATES.part },
  };

  /** For tags-deck.js, which can't import this class (it is imported by it). */
  get isMistCardSheet() {
    return true;
  }

  /** The compact header uses the actor name, with the document prefix for crews. */
  get title() {
    if (this.actor?.type === "crew") return super.title;
    return this.actor?.name || this.actor?.id || super.title;
  }

  /**
   * A subclass's own default window size, including the portrait column.
   * Null uses this sheet's (DEFAULT_OPTIONS and the per-game
   * extras below).
   * @param {string} system  the active game
   * @param {Actor} actor    the sheet's actor
   * @returns {{width: number, height: number}|null}
   */
  static defaultWindowSize(system, actor) {
    return null;
  }

  /** The deck's view on this sheet: "stack", "focus" (one card forward) or "spread". */
  deckView = "stack";
  /** The card brought forward ("focus"). */
  deckFocus = null;
  /** A deck card just created (blank name, focused). */
  deckNew = null;
  /** Where deckNew's name field is: "deck" or "character" (a story tag made on the character card). */
  deckNewOrigin = "deck";
  /** A deck button asking "sure?": { key, until }. */
  deckArmed = null;
  /** The blank card forward (the toolbar's +, no item yet): { kind, name }. */
  deckDraft = null;

  renderDeck() {
    return this.render({ parts: ["deck"] });
  }

  // ── What the system expects of `actor.sheet` ────────────────────────────────
  // The system treats `actor.sheet` as its own V1 sheet in two places:
  //  - CityDB / CityHelpers refresh a character's sheet when its crew or
  //    extra changes, only if `actor.sheet._state > 0` (V1 render state);
  //  - the setFlipped template helper reads `actor.sheet.flipped[n]`.
  // The card sheet's own flip state is `cardFlips` (below), not `flipped`.

  get _state() {
    return this.state;
  }

  get flipped() {
    return systemSheetFlips(this.actor);
  }

  /** The card sheet's flipped cards: { [cardId]: true } (client setting). */
  get cardFlips() {
    return cleanFlips(readUiState(this.actor).flipped);
  }

  /** The portrait at the left: "hide", "portrait" or "hero" (client UI state, per actor). */
  get portraitMode() {
    return portraitMode(this.actor);
  }

  /**
   * Frame mode on the Portrait / Hero Shot, in place (portrait-frame.js,
   * docs/portrait-framing-plan.md § 2.3): the portrait tools sit on the
   * frame in edit mode; the framing is shared by both modes.
   */
  portraitFramer = new PortraitFrameEditor({
    actor: () => this.actor,
    root: () => this.element?.querySelector(".mh-cs-portrait-part > .mh-cs-portrait") ?? null,
    render: () => this.render({ parts: ["portrait"] }),
    defaults: PORTRAIT_FRAME,
  });

  /** Ctrl+V over the portrait (edit mode): unbinds it. */
  #unbindPaste = null;

  /** The layer in front: 1 (main themes) or 2 (character, crew, extras). */
  get frontLayer() {
    return readUiState(this.actor).front === 2 ? 2 : 1;
  }

  /** Ids of the other actors whose themes layer 2 shows (crew, dangers). */
  get linkedOwners() {
    return this.#linkedOwners;
  }

  /** Which move group the chevron is showing (client UI state, kept across renders). */
  #moveGroup = 0;
  #rolling = false;
  #switchingExtra = false;
  /** card-fit.js watchers, per layer part. */
  #unwatchFit = {};
  #linkedOwners = new Set();

  /**
   * Limited view (phase 8): a user with only Limited permission sees what the
   * system shows them (CityCharacterSheet's limited-actor template: portrait,
   * name and biography), not the cards, tags and deck the card sheet lays out.
   * The GM is never limited.
   */
  get limitedView() {
    return !game.user.isGM && !!this.actor?.limited;
  }

  /** A Limited user opening the sheet gets the system's limited view instead (see limitedView). */
  async render(options = {}, _options = {}) {
    if (this.limitedView) {
      const force = options === true || options?.force;
      if (force) await openSystemSheet(this.actor);
      if (this.rendered) await this.close();
      return this;
    }
    return super.render(options, _options);
  }

  /** Edit mode: the system's unlocked state (plan § 6.2, "Lock state"). */
  get editMode() {
    return isEditMode(this.actor);
  }

  /** The window opens wide enough for this actor's portrait column (at the reference card size). */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);
    const actor = options.document;
    const column = actor ? PORTRAIT_COLUMN[portraitMode(actor)] : null;
    const defaultWidth = options.position?.width === MistCardSheet.DEFAULT_OPTIONS.position.width;
    const defaultHeight = options.position?.height === MistCardSheet.DEFAULT_OPTIONS.position.height;
    const system = getActiveSystem();
    const own = this.constructor.defaultWindowSize(system, actor);
    if (own) {
      if (defaultWidth) options.position.width = own.width;
      if (defaultHeight) options.position.height = own.height;
    }
    if (!own && column?.k && defaultWidth) {
      options.position.width += Math.round(column.k * REF_CARD_W + column.gap);
    }
    const extraW = own ? 0 : EXTRA_WINDOW_WIDTH[system] ?? 0;
    if (extraW && defaultWidth) options.position.width += extraW;
    let extraH = own ? 0 : EXTRA_WINDOW_HEIGHT[system] ?? 0;
    if (!own && barPosition() === "top") extraH -= TOP_BAR_SAVED[system] ?? 0;
    if (extraH && defaultHeight) {
      options.position.height += extraH;
    }
    options.position.scale = largeSheet() ? LARGE_SCALE : 1;
    return options;
  }

  /** "Larger sheet" on or off: the window scales from its top left corner. */
  applySheetScale() {
    if (!this.rendered) return;
    this.setPosition({ scale: largeSheet() ? LARGE_SCALE : 1 });
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.actor = this.actor;
    // Prefix of the inputs' ids, so the focus survives a re-render.
    context.uid = this.id;
    return context;
  }

  // ── Re-rendering only what changed ──────────────────────────────────────────
  // A document update re-renders the whole sheet. For the changes the card
  // sheet makes itself (a theme's name or mystery, a tag, an improvement, a
  // character field), only the layer that shows them is rendered again.

  _configureRenderOptions(options) {
    if (!options.isFirstRender && !options.parts && options.renderContext) {
      const parts = this.#partsFor(options.renderContext, options.renderData);
      if (parts) options.parts = parts;
    }
    super._configureRenderOptions(options);
  }

  /** The parts a document change shows in, or null when unsure (render everything). */
  #partsFor(renderContext, renderData) {
    const match = /^(create|update|delete)(item|items)$/i.exec(renderContext);
    // The changed fields, without the id and the bookkeeping (_stats.modifiedTime…).
    const changedKeys = change => Object.keys(foundry.utils.flattenObject(change ?? {}))
      .filter(k => k !== "_id" && !k.startsWith("_stats"));
    if (renderContext === "updateActor") {
      const keys = changedKeys(renderData);
      if (!keys.length) return null;
      if (keys.every(k => LAYER2_ACTOR_FIELDS.has(k) || isPortraitField(k))) {
        const parts = [];
        if (keys.some(k => LAYER2_ACTOR_FIELDS.has(k))) parts.push("layer2");
        // The portrait, and the Portrait button's miniature in the move bar.
        if (keys.some(k => isPortraitField(k))) parts.push("portrait", "moves");
        return parts;
      }
      // The lock: the cards, the deck, and the Portrait button (it picks the image in edit mode).
      if (keys.every(k => k === "system.locked")) return [...LAYER_PARTS, "backpack", "deck", "moves", "portrait"];
      return null;
    }
    if (!match || match[1].toLowerCase() === "delete") return null;
    const changes = Array.isArray(renderData) ? renderData : [renderData];
    const main = new Set((this.actor.mainThemes ?? []).map(t => t.id));
    const parts = new Set();
    for (const change of changes) {
      const item = this.actor.items.get(change?._id);
      if (!item) return null;
      if (item.type === "theme") {
        // A rename or a new mystery: that card only. Anything else (type,
        // extra flag) may move it: both layers.
        const keys = changedKeys(change);
        if (match[1].toLowerCase() !== "update" || !keys.every(k => THEME_TEXT_FIELDS.has(k))) return null;
        parts.add(main.has(item.id) ? "layer1" : "layer2");
      } else if (item.type === "tag" && item.system?.theme_id && item.system.theme_id === this.actor.loadout?.id) {
        // A backpack (loadout) tag.
        parts.add("backpack");
      } else if (item.type === "tag" || item.type === "improvement") {
        const themeId = item.system?.theme_id;
        parts.add(themeId && main.has(themeId) ? "layer1" : "layer2");
        // Story tags are on the character card and in the deck.
        if (item.type === "tag" && item.system?.subtype === "story") parts.add("deck");
      } else if (item.type === "status" || item.type === "clue") {
        parts.add("deck");
      } else if (item.type === "juice") {
        // Help and Hurt are also summed per crewmate on the character card.
        parts.add("deck");
        parts.add("layer2");
      } else {
        return null;
      }
    }
    return parts.size ? [...parts] : null;
  }

  // ── Focus, typing and scroll positions across a re-render ──────────────────
  // The core keeps the focused element (by id) and the first match of each
  // PARTS.scrollable selector. The card sheet also keeps what was typed but
  // not yet saved in the focused input, its caret, and the scroll position of
  // every list in every card.

  _preSyncPartState(partId, newElement, priorElement, state) {
    super._preSyncPartState(partId, newElement, priorElement, state);
    const focus = priorElement.querySelector(":focus");
    if (focus?.id && (focus instanceof HTMLInputElement || focus instanceof HTMLTextAreaElement)) {
      state.mhTyped = {
        id:     focus.id,
        typed:  focus.value !== focus.defaultValue ? focus.value : null,
        start:  focus.selectionStart,
        end:    focus.selectionEnd,
      };
    }
    // A control without an id (a deck box, a move tab, a burn mark…): the
    // focus stays on it from the keyboard (phase 8, focus-keep.js).
    if (!state.focus) state.mhFocus = focusSelector(focus);
    state.mhScroll = [];
    for (const el of priorElement.querySelectorAll(SCROLLERS)) {
      if (!el.scrollTop && !el.scrollLeft) continue;
      const key = scrollKey(el);
      if (key) state.mhScroll.push([key, el.scrollTop, el.scrollLeft]);
    }
  }

  _syncPartState(partId, newElement, priorElement, state) {
    super._syncPartState(partId, newElement, priorElement, state);
    const typed = state.mhTyped;
    const input = typed && newElement.querySelector(`#${CSS.escape(typed.id)}`);
    if (input) {
      if (typed.typed != null) input.value = typed.typed;
      try { input.setSelectionRange(typed.start, typed.end); } catch { /* not a text field */ }
    }
    restoreFocus(newElement, state.mhFocus);
    if (!state.mhScroll?.length) return;
    const byKey = new Map([...newElement.querySelectorAll(SCROLLERS)].map(el => [scrollKey(el), el]));
    for (const [key, top, left] of state.mhScroll) {
      const el = byKey.get(key);
      if (el) Object.assign(el, { scrollTop: top, scrollLeft: left });
    }
  }

  // ── Inline inputs (edit mode) ───────────────────────────────────────────────

  /**
   * An inline input changed (on blur, or Enter): save it with the document
   * method. The theme's name and mystery go to the theme (which may belong
   * to a crew or a danger); the character card's fields and the biography
   * editor's save go to the actor.
   */
  _onChangeForm(formConfig, event) {
    const el = event.target;
    // The deck's card fields are saved by tags-deck.js (its own listener).
    if (el?.dataset?.deckField) return;
    switch (el?.dataset?.edit) {
      case "themeName":
      case "themeField":
        changeThemeField(this, el);
        return;
      case "actor":
        changeActorField(this, el);
        return;
      case "helpHurt":
        changeHelpHurt(this, el);
        return;
      case "relTarget":
        changeRelationshipTarget(this, el);
        return;
    }
    super._onChangeForm(formConfig, event);
  }

  static async #onSubmitForm() {}

  // ── Drops ───────────────────────────────────────────────────────────────────

  /**
   * An item dropped on a card, as the system sheet's _onDropItem: a
   * themebook or a theme kit becomes a new theme (main or extra, asked for
   * player characters), a tag a story tag, a status merges into one of the
   * same name. Anything else is ignored (no raw copy on the actor).
   */
  async _onDropItem(event, item) {
    if (!this.actor.isOwner || !item) return null;
    const type = item.system?.type ?? item.type;
    switch (type) {
      case "themekit": {
        const where = await creationLocation(this.actor);
        if (where) await this.actor.addThemeKit(item, where === "extra");
        return null;
      }
      case "themebook": {
        const tb = await super._onDropItem(event, item);
        if (!tb) return null;
        const where = await creationLocation(this.actor);
        if (where) await this.actor.createNewTheme(`Unnamed ${tb.displayedName ?? ""} Theme`, tb, where === "extra");
        return tb;
      }
      case "tag":
        await this.actor.createStoryTag(item.name, true);
        return null;
      case "status":
        await statusDrop(this.actor, item.name, { tier: item.tier });
        return null;
      default:
        console.log(`Mist HUD | Card sheet: unsupported drop type ${type}`);
        return null;
    }
  }

  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    switch (partId) {
      case "moves":
        await this._prepareBarContext(context);
        break;
      case "portrait": {
        const edit = this.editMode && this.actor.isOwner;
        context.portrait = portraitContext(this.actor);
        context.portrait.bio = await portraitBiography(this.actor, edit);
        // One framing for both modes (plan § 2.1); frame mode ends with its image or edit mode.
        const img = context.portrait.img;
        this.portraitFramer.validate(img, edit && context.portrait.shown);
        context.portrait.frame = frameStyle(this.portraitFramer.frameFor(img));
        context.portrait.pf = edit && context.portrait.shown ? portraitToolsContext(this.actor, this.portraitFramer, img) : null;
        if (context.portrait.pf && !context.portrait.pf.framing && context.portrait.mode === "hero") {
          context.portrait.pf.maskPicker = portraitMaskPicker();
        }
        break;
      }
      case "backpack":
        context.backpack = buildBackpackContext(this.actor);
        break;
      case "layer1":
        this._prepareLayer1Context(context);
        break;
      case "layer2": {
        const layer2 = await buildLayer2Context(this.actor, this.cardFlips, {
          newStoryTag: this.deckNewOrigin === "character" ? this.deckNew : null,
        });
        this.#linkedOwners = new Set(layer2.owners);
        Object.assign(context, layer2);
        context.back = this.frontLayer !== 2;
        break;
      }
      case "deck":
        context.deck = buildDeckContext(this.actor, {
          view:    this.deckView,
          focusId: this.deckFocus,
          newId:   this.deckNew,
          armed:   this.deckArmed?.until > Date.now() ? this.deckArmed.key : null,
          draft:   this.deckDraft,
        });
        // A card brought forward that is gone (deleted, spent): back to the stack.
        if (context.deck.view === "stack") {
          this.deckView = "stack";
          this.deckFocus = null;
          this.deckDraft = null;
        }
        break;
    }
    return context;
  }

  /** The header bar ("moves" part): the Portrait button, the move buttons, the notes button. */
  async _prepareBarContext(context) {
    context.moveBar = await prepareMoveBar(this.actor, this.#moveGroup);
    this.#moveGroup = context.moveBar.current;
    context.portrait = portraitContext(this.actor, this.editMode && this.actor.isOwner);
    context.notesLabel = game.i18n.localize(game.user.isGM ? "MistHUD.cardSheet.notes.buttonGM" : "MistHUD.cardSheet.notes.button");
    context.notesShort = game.i18n.localize("MistHUD.cardSheet.notes.short");
  }

  /** Layer 1: the four main themes. */
  _prepareLayer1Context(context) {
    Object.assign(context, buildLayer1Context(this.actor, this.cardFlips));
    context.back = this.frontLayer !== 1;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.element.dataset.front = String(this.frontLayer);
    this.element.dataset.deck = this.deckView;
    this.element.dataset.portrait = this.portraitMode;
    this.element.dataset.backpack ??= "closed";
    // The core tooltip takes this class over the sheet: small (card-sheet.css).
    this.element.dataset.tooltipClass = "mh-cs-tooltip";
    applyLookFlags(this.element);
    this.#syncLockControl();
    if (!options.parts || options.parts.some(p => LAYER_PARTS.includes(p))) {
      applyCardTilts(this.element);
      applyCardDecor(this.element, this.document.id);
    }
    if (!options.parts || options.parts.includes("portrait")) {
      void applyPortraitMask(this.element);
      // Frame mode survives a re-render: the draft is drawn again, with its ghost.
      if (this.portraitFramer.active) this.portraitFramer.paint();
    }
    // The bar at the bottom: the move pages are a selector (user, 2026-11-26).
    const moveSelect = this.element.querySelector(".mh-cs-move-select:not([data-bound])");
    if (moveSelect) {
      moveSelect.dataset.bound = "";
      moveSelect.addEventListener("change", event => {
        const i = Number(event.currentTarget.value);
        if (!Number.isInteger(i) || i === this.#moveGroup) return;
        this.#moveGroup = i;
        this.render({ parts: ["moves"] });
      });
    }
    if (!options.parts || options.parts.includes("deck")) {
      deckRendered(this);
      focusDeckView(this);
    }
    // Fitted text: the theme titles, the deck cards' names (fixes phase 2)
    // and the name under the portrait (fixes phase 4).
    const fitRoots = { deck: ".mh-cs-deck-part", portrait: ".mh-cs-portrait-part" };
    for (const part of [...LAYER_PARTS, "deck", "portrait"]) {
      if (options.parts && !options.parts.includes(part)) continue;
      this.#unwatchFit[part]?.();
      this.#unwatchFit[part] = watchFit(this.element.querySelector(fitRoots[part] ?? `.mh-cs-${part}`));
    }
  }

  /** Once per window: Enter / Space on a card's header band flips it (the
   *  click goes through the flipCard action). */
  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    this.element.addEventListener("focusin", event => {
      if (event.target.matches(".mh-cs-total")) game.tooltip.activate(event.target);
    });
    this.element.addEventListener("focusout", event => {
      if (event.target.matches(".mh-cs-total")) game.tooltip.deactivate();
    });
    // The deck: Esc / a click beside the cards closes its focus or spread
    // view; system draggables dropped on the sheet go to the actor.
    bindDeckListeners(this);
    // The portrait tools (edit mode): frame mode's drag / wheel, Ctrl+V.
    this.portraitFramer.bind(this.element);
    this.element.addEventListener("change", event => {
      if (!event.target.matches(".mh-cs-mask-select") || !this.editMode || !this.actor.isOwner) return;
      void setPortraitMask(event.target.value);
    });
    this.#unbindPaste = bindPortraitPaste(() => this.actor, () => this.#overPortrait());
    // A deck left detached opens its window again with the sheet.
    if (deckState(this.actor).detached) openDeckWindow(this.actor);
    // The backpack card (Legend): Enter / Space on its band brings it
    // forward or tucks it back; Esc tucks it back.
    this.element.addEventListener("keydown", event => {
      if (event.key === "Escape" && this.element.dataset.backpack === "open"
        && !event.target.closest?.("input, textarea, select, prose-mirror")) {
        event.preventDefault();
        event.stopPropagation();
        toggleBackpack(this, false);
        return;
      }
      if ((event.key !== "Enter" && event.key !== " ") || event.repeat) return;
      if (!event.target.closest?.('[data-action="toggleBackpack"]')) return;
      event.preventDefault();
      event.stopPropagation();
      toggleBackpack(this);
    });
    // Keyboard access (phase 8): Shift+Enter (or the context-menu key) on a
    // tag name selects it reversed, as a right-click does; the arrow keys
    // move between Otherscape's move tabs.
    this.element.addEventListener("keydown", event => {
      if (selectTagReversedByKey(this, event)) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const tab = event.target.closest?.(".mh-cs-move-tab");
      if (!tab) return;
      const tabs = [...tab.parentElement.querySelectorAll(".mh-cs-move-tab")];
      const next = tabs[(tabs.indexOf(tab) + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
      if (!next || next === tab) return;
      event.preventDefault();
      event.stopPropagation();
      next.focus();
      next.click();
    });
    this.element.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const band = event.target.closest?.('[data-action="flipCard"]');
      if (!band || event.repeat) return;
      // Keep Space from reaching the core keybindings (pause).
      event.preventDefault();
      event.stopPropagation();
      this.#flipCard(band.closest(".mh-cs-card"), { focus: true });
    });
    // Inline inputs: Enter saves (blur fires "change"; Shift+Enter is a new
    // line in the mystery), Escape drops what was typed.
    this.element.addEventListener("keydown", event => {
      const input = event.target;
      if (!input?.dataset?.edit || !(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return;
      // A data-multiline field (a theme's notes) keeps Enter as a new line.
      if (event.key === "Enter" && !("multiline" in input.dataset)
        && !(event.shiftKey && input.dataset.edit === "themeField")) {
        event.preventDefault();
        input.blur();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        input.value = input.defaultValue;
        input.blur();
      }
    });
  }

  /** The header lock control and data-mode follow the system's lock. */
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

  /** The pointer is over the portrait tools, in edit mode, not framing. */
  #overPortrait() {
    if (!this.rendered || !this.editMode || this.portraitFramer.active) return false;
    return !!this.element.querySelector(".mh-cs-portrait > .mh-pf-tools")?.matches(":hover");
  }

  _onClose(options) {
    this.portraitFramer.destroy();
    this.#unbindPaste?.();
    this.#unbindPaste = null;
    for (const unwatch of Object.values(this.#unwatchFit)) unwatch?.();
    this.#unwatchFit = {};
    // The detached deck closes with its sheet, and stays detached for next time.
    void deckWindowFor(this.actor)?.close({ keepState: true });
    this.deckView = "stack";
    this.deckFocus = null;
    this.deckArmed = null;
    this.deckDraft = null;
    // A new deck card never named goes away, as if its name was left empty.
    const unnamed = this.deckNew && this.actor.items.get(this.deckNew);
    this.deckNew = null;
    this.deckNewOrigin = "deck";
    if (unnamed?.isOwner) void unnamed.delete();
    super._onClose(options);
  }

  /**
   * Minimise / restore: core animates the window's max-height and max-width,
   * waits for that (a transitionend or a 1 s timeout) and then sets the
   * size, clamped by the max-height and max-width it reads at that moment.
   * The wait could end with the animation still running (an early
   * transitionend, or a slow frame), and the sheet came back a strip
   * (200 x 52 to 1024 x 400). So when the wait ends, the window's own
   * transitions jump to their end before core reads them.
   */
  async _awaitTransition(element, timeout) {
    await super._awaitTransition(element, timeout);
    for (const animation of element.getAnimations?.() ?? []) {
      if (animation instanceof CSSTransition && animation.effect?.target === element) animation.finish();
    }
  }

  /** Header controls: the lock, the HUD and the Sheet Settings ("Open system sheet" is in the ⋮ menu). */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);
    // Which layer is in front, before the first paint (no swap animation on open).
    frame.dataset.front = String(this.frontLayer);
    frame.dataset.mode = this.editMode ? "edit" : "play";
    // The portrait column and the tilt, before the first paint (the layout depends on them).
    frame.dataset.portrait = this.portraitMode;
    applyLookFlags(frame);
    const header = frame.querySelector(".window-header");
    if (header && this.actor.type !== "crew") {
      const icon = document.createElement("i");
      icon.className = `mh-cs-compact-icon fa-solid ${characterCardIcon()}`;
      icon.setAttribute("aria-hidden", "true");
      header.prepend(icon);
    }
    const close = header?.querySelector('[data-action="close"]');
    const addControl = (className, action, label) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `header-control icon fa-solid ${className}`;
      button.dataset.action = action;
      button.dataset.tooltip = label;
      button.setAttribute("aria-label", label);
      if (close) close.before(button);
      else header?.append(button);
      return button;
    };
    // Play mode ⇄ edit mode: the system's lock (icon kept in sync by #syncLockControl).
    if (this.document.isOwner) {
      addControl("fa-lock mh-cs-lock", "toggleLock", game.i18n.localize("MistHUD.cardSheet.unlockSheet"));
    }
    // Fixes phase 5: the HUD (closes the sheet; the HUD's header has the
    // matching "open sheet" button) and the Sheet Settings form.
    if (this.document.isOwner) {
      addControl("fa-square-user mh-cs-open-hud", "openHud", game.i18n.localize("MistHUD.cardSheet.openHud"));
    }
    addControl("fa-gear mh-cs-sheet-settings", "openSheetSettings",
      game.i18n.localize("MistHUD.settingsForm.sheet.title"));
    return frame;
  }

  /**
   * The ⋮ menu: "Open system sheet" (user, 2026-11-19: the card sheet is the
   * sheet when chosen; the system's stays one click away, out of the header).
   */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    if (this.document.isOwner || game.user.isGM) {
      controls.push({
        icon:   "fa-solid fa-book-open",
        label:  "MistHUD.cardSheet.openSystemSheet",
        action: "openSystemSheet",
      });
    }
    // The whole sheet a bit bigger, for readability (user, 2026-11-21).
    const large = largeSheet();
    controls.push({
      icon:   large ? "fa-solid fa-magnifying-glass-minus" : "fa-solid fa-magnifying-glass-plus",
      label:  large ? "MistHUD.cardSheet.normalSheet" : "MistHUD.cardSheet.largeSheet",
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

  // ── Actions ─────────────────────────────────────────────────────────────────

  static async #onRollMove(event, target) {
    const moveId = target.dataset.moveId;
    if (!moveId || this.#rolling) return;
    this.#rolling = true;
    try {
      await executeMove(this.actor, moveId);
    } finally {
      this.#rolling = false;
      // The system clears its selection without a hook; show the empty selection.
      if (this.rendered) this.render({ parts: SELECTION_PARTS });
      refreshAllDeckWindows();
    }
  }

  static #onNextMoveGroup() {
    this.#moveGroup += 1;
    this.render({ parts: ["moves"] });
  }

  /** Otherscape's move tabs (phase 7.2): show that page. */
  static #onSelectMoveGroup(event, target) {
    const i = Number(target.dataset.index);
    if (!Number.isInteger(i) || i === this.#moveGroup) return;
    this.#moveGroup = i;
    this.render({ parts: ["moves"] });
  }

  static #onOpenSystemSheet() {
    openSystemSheet(this.actor);
  }

  /** Header button: close the sheet and show the actor's HUD (init.js opens it). */
  static async #onOpenHud() {
    const actor = this.actor;
    const token = this.token?.object ?? null;
    await this.close();
    Hooks.callAll("mistHudOpenHud", actor, token);
  }

  /** The move bar's notes button: the Description (and, for the GM, the MC Notes) window. */
  static #onOpenNotes() {
    CharacterNotes.open(this.actor);
  }

  /**
   * The header bar's Portrait button: Hide → Portrait → Hero Shot → Hide.
   * The cards keep their size (user, 2026-11-26: "the sheet" is the cards,
   * not the window): the window grows or shrinks by the column's room,
   * to the left, so the cards stay where they are on screen. At the
   * screen's left edge Foundry's clamp makes it grow to the right; past the
   * screen's width the cards shrink to fit.
   * Edit mode (owner): it picks the portrait image (actor.img) instead, as
   * the system sheet's profile image does.
   */
  static async #onCyclePortrait() {
    if (this.editMode && this.actor.isOwner) return this.#pickPortrait();
    const from = this.portraitMode;
    const to = nextPortraitMode(from);
    const before = this.#portraitRoom();
    await writeUiState(this.actor, { portrait: to });
    await this.render({ parts: ["moves", "portrait"] });
    // _onRender set data-portrait; measure and resize before the next paint.
    this.element.dataset.portrait = to;
    const after = this.#portraitRoom();
    if (!before || !after || this.minimized) return;
    // The new column's room at the old card width, less the old column's.
    const delta = Math.round(after.k * before.cardW + after.gap - (before.k * before.cardW + before.gap));
    if (!delta) return;
    const { left, width, scale = 1 } = this.position;
    this.setPosition({ left: left - delta * scale, width: width + delta });
  }

  /**
   * The portrait column as laid out now (unscaled px): the card width, the
   * column's width in card widths and its gap to the layers. Measured, not
   * taken from PORTRAIT_COLUMN, as each game's CSS sets its own (Legend and
   * Otherscape widen it, Otherscape's gap is negative).
   */
  #portraitRoom() {
    const el = this.element;
    const layer = el?.querySelector(".mh-cs-layer1");
    if (!layer?.offsetWidth) return null;
    const css = getComputedStyle(el);
    const gap = parseFloat(css.getPropertyValue("--mh-cs-gap")) || 0;
    const slots = parseInt(css.getPropertyValue("--mh-cs-slots"), 10) || 4;
    const cardW = (layer.offsetWidth - (slots - 1) * gap) / slots;
    if (!(cardW > 0)) return null;
    const part = el.querySelector(".mh-cs-portrait-part");
    const columnW = part?.offsetWidth ?? 0;
    return {
      cardW,
      k: columnW / cardW,
      gap: columnW ? parseFloat(css.getPropertyValue("--mh-cs-portrait-gap")) || 0 : 0,
    };
  }

  /** The core image picker for the actor's portrait (the same image as the system sheet's). */
  #pickPortrait() {
    const FP = foundry.applications.apps.FilePicker.implementation;
    const picker = new FP({
      type:     "image",
      current:  this.actor.img,
      callback: path => this.actor.update({ img: path }),
      position: { top: this.position.top + 40, left: this.position.left + 10 },
    });
    return picker.browse();
  }

  /**
   * A peek tab of the back layer: bring that layer to the front. The layers
   * swap in place (CSS transition on the root's data-front), no re-render.
   */
  static async #onShowLayer(event, target) {
    const layer = Number(target.dataset.layer) === 2 ? 2 : 1;
    if (this.element.dataset.front === String(layer)) return;
    this.element.dataset.front = String(layer);
    for (const n of [1, 2]) {
      for (const inner of this.element.querySelectorAll(`.mh-cs-layer${n} .mh-cs-card-inner`)) {
        inner.toggleAttribute("inert", n !== layer);
      }
    }
    // From the keyboard (detail 0), the focus follows to the same card's band.
    if (event.detail === 0) {
      const card = target.closest(".mh-cs-card");
      const face = card?.classList.contains("flipped") ? ".mh-cs-back" : ".mh-cs-front";
      card?.querySelector(`${face} [data-action="flipCard"]`)?.focus();
    }
    await writeUiState(this.actor, { front: layer });
  }

  /**
   * Make another extra theme the active one (the one the system rolls with),
   * the way the system sheet does: actor.setExtraThemeId, then the change log
   * entry (players only, like the system's extra selector).
   */
  static async #onSetActiveExtra(event, target) {
    const themeId = target.dataset.themeId;
    if (!themeId || this.#switchingExtra || !this.actor.isOwner) return;
    const theme = this.actor.allLinkedExtraThemes?.find(t => t.id === themeId);
    if (!theme) return;
    this.#switchingExtra = true;
    try {
      await this.actor.setExtraThemeId(themeId);
      if (!game.user.isGM) {
        await logModification(this.actor, game.i18n.localize("CityOfMist.logger.action.changeActiveExtra"), theme);
      }
    } finally {
      this.#switchingExtra = false;
    }
  }

  /** Click on a card's header band: flip that card. */
  static #onFlipCard(event, target) {
    return this.#flipCard(target.closest(".mh-cs-card"));
  }

  /**
   * Flip one card in place (no re-render) and remember it for this actor.
   * The face turned away is made inert (no clicks, no tab stop); from the
   * keyboard, the focus follows to the header band of the face now showing.
   */
  async #flipCard(card, { focus = false } = {}) {
    const cardId = card?.dataset.cardId;
    if (!cardId) return;
    const flipped = !card.classList.contains("flipped");
    // will-change only while the card turns (plan § 7)
    card.classList.add("flipping");
    card.classList.toggle("flipped", flipped);
    const front = card.querySelector(".mh-cs-front");
    const back = card.querySelector(".mh-cs-back");
    front?.toggleAttribute("inert", flipped);
    back?.toggleAttribute("inert", !flipped);
    if (focus) (flipped ? back : front)?.querySelector('[data-action="flipCard"]')?.focus();
    const inner = card.querySelector(".mh-cs-card-inner");
    const done = () => card.classList.remove("flipping");
    if (inner) inner.addEventListener("transitionend", done, { once: true });
    setTimeout(done, 1000);
    await writeUiState(this.actor, { flipped: { [cardId]: flipped } });
  }
}

/** Where a scrolling element sits: its card, its face and its place among the face's scrollers. */
function scrollKey(el) {
  if (el.dataset.scrollKey) return el.dataset.scrollKey;
  const card = el.closest("[data-card-id]");
  const face = el.closest(".mh-cs-face");
  if (!card || !face) return null;
  const index = [...face.querySelectorAll(SCROLLERS)].indexOf(el);
  return `${card.dataset.cardId}|${face.classList.contains("mh-cs-back") ? "back" : "front"}|${index}`;
}

/**
 * Re-render open card sheets when the system's tag/status selection changes
 * (TagOrStatusSelected / TagOrStatusSelectChange). One click can fire both
 * hooks (switching a tag's direction removes it, then selects it again), so
 * the renders are gathered into one.
 */
export const refreshCardSheets = foundry.utils.debounce(() => {
  for (const app of foundry.applications.instances.values()) {
    if (app instanceof MistCardSheet && app.rendered) app.render({ parts: SELECTION_PARTS });
  }
  refreshAllDeckWindows();
}, 20);

/** The modifier-total setting changed: re-render the move bar of open card sheets. */
export function refreshCardSheetTotals() {
  for (const app of foundry.applications.instances.values()) {
    if (app instanceof MistCardSheet && app.rendered) app.render({ parts: ["moves"] });
  }
}

/**
 * Re-render layer 2 of open card sheets that show a theme of this actor (a
 * crew or a danger). The system only refreshes a character's sheet for its
 * active crew and active extra; layer 2 shows all of them.
 * @param {Actor} owner
 */
export function refreshCardSheetsForOwner(owner) {
  if (!owner?.id) return;
  for (const app of foundry.applications.instances.values()) {
    if (app instanceof MistCardSheet && app.rendered && app.actor?.id !== owner.id
        && app.linkedOwners.has(owner.id)) {
      app.render({ parts: ["layer2"] });
    }
  }
}

/** Re-render open card sheets once the system's database is in (themebooks
 *  and moves): a sheet opened right after the world loads renders before
 *  CityDB has them, with no move bar and no theme types. */
export function refreshCardSheetsOnDBLoad() {
  for (const app of foundry.applications.instances.values()) {
    if (app instanceof MistCardSheet && app.rendered) app.render();
  }
}

/**
 * The card tilt or the Hero Shot mask setting changed: open card sheets
 * follow at once (the mask files are checked again, they may have been swapped).
 */
export function refreshCardSheetLook() {
  clearMaskChecks();
  for (const app of foundry.applications.instances.values()) {
    if (!(app instanceof MistCardSheet) || !app.rendered) continue;
    applyLookFlags(app.element);
    void applyPortraitMask(app.element);
  }
}
