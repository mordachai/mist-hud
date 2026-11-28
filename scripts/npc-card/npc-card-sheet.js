// npc-card-sheet.js — MistNpcCardSheet, the alternative sheet for threats
// (NPCs, dangers, challenges): one flip card, play front / story back
// (docs/npc-card-plan.md).
//
// Phase 0 (spike): the frameless floating window (styles/floating-sheet.css)
// with the header strip (lock, ⋮ menu with "Open system sheet", ×), one card
// that flips, and a dump of the actor's data on its two faces. The move
// groups come from npc-moves.js, the same code the NPC HUD uses.
//
// The system stays the source of truth: reads through its documents and
// npc-moves.js, writes through document methods, everything else through
// card-sheet/system-adapter.js.

import { getActiveSystem } from "../constants.js";
import { groupNpcMoves } from "../npc-moves.js";
import { openSystemSheet } from "../card-sheet/system-adapter.js";
import { toggleLock } from "../card-sheet/edit-actions.js";
import { readUiState, writeUiState } from "../card-sheet/ui-state.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

const TEMPLATE_DIR = "modules/mist-hud/templates/npc-card";

/** Every NPC card template, preloaded in init.js. */
export const NPC_CARD_TEMPLATES = [
  `${TEMPLATE_DIR}/npc-front.hbs`,
  `${TEMPLATE_DIR}/npc-back.hbs`,
];

/** The card's key in the card sheet's UI state (cardSheetState, per actor uuid). */
const CARD_ID = "npc";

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
    context.img = actor.img || actor.prototypeToken?.texture?.src || "icons/svg/mystery-man.svg";
    context.isGM = game.user.isGM;
    context.flipLabel = game.i18n.format("MistHUD.cardSheet.flip", { name: actor.name });
    return context;
  }

  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    const actor = this.actor;
    const sys = actor.system;
    if (partId === "front") {
      context.fields = [
        ["game", context.game],
        ["type", actor.type],
        ["locked", String(sys.locked)],
        ["token name", actor.prototypeToken?.name ?? ""],
        ["short_description", sys.short_description],
        ["collectiveSize", sys.collectiveSize],
        ["is_template", String(sys.is_template)],
        ["templates", (actor.getAttachedTemplates?.() ?? []).map(t => t?.name).join(", ")],
      ];
      context.spectrums = (actor.getSpectrums?.() ?? []).map(s => ({
        name: s.name,
        tier: s.system.maxTier >= 999 ? "–" : s.system.maxTier,
        inherited: s.parent !== actor,
      }));
      context.defaults = [
        ...(sys.defaultTags ?? []).map(t => ({ label: t.name, hidden: t.hidden })),
        ...(sys.defaultStatuses ?? []).map(s => ({ label: `${s.name}-${s.tier}`, hidden: s.hidden })),
      ];
      context.assigned = actor.items
        .filter(i => (i.type === "tag" && i.system.subtype === "story") || i.type === "status")
        .map(i => (i.type === "status" ? `${i.name}-${i.system.tier}` : i.name));
      context.moveGroups = dumpMoveGroups(groupNpcMoves(actor, context.game), actor);
    } else if (partId === "back") {
      context.fields = [
        ["mythos", sys.mythos],
        ["logos", sys.logos],
        ["pronouns", sys.pronouns],
        ["img", actor.img],
      ];
      // The rest of the system data, without the long HTML fields.
      const data = foundry.utils.deepClone(sys.toObject?.() ?? sys);
      for (const key of ["description", "biography", "gmnotes"]) {
        if (typeof data[key] === "string") data[key] = `(${data[key].length} chars)`;
      }
      if (!context.isGM) delete data.gmnotes;
      context.systemJson = JSON.stringify(data, null, 1);
      context.itemCounts = Object.entries(actor.items.contents.reduce((counts, i) => {
        counts[i.type] = (counts[i.type] ?? 0) + 1;
        return counts;
      }, {})).map(([type, n]) => `${type}: ${n}`).join(" · ");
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
  }

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    // Enter / Space on a face's band flips the card (the click is the flipCard action).
    this.element.addEventListener("keydown", event => {
      if ((event.key !== "Enter" && event.key !== " ") || event.repeat) return;
      if (!event.target.closest?.('[data-action="flipCard"]')) return;
      event.preventDefault();
      event.stopPropagation();
      this.#flipCard({ focus: true });
    });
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

/** The move groups as plain lists for the dump: [{ label, moves: [{ name, subtype, inherited, consequences }] }]. */
function dumpMoveGroups(groups, actor) {
  // A threat is a copy of its soft move (npc-moves.js): ask the actor by id.
  const own = move => actor.ownsMove?.(move._id ?? move.id) ?? true;
  const row = move => ({
    name: move.name,
    subtype: move.system?.subtype ?? "",
    hidden: !!move.system?.hideName,
    inherited: !own(move),
    consequences: (move.consequences ?? []).map(c => c.name),
  });
  return Object.entries(groups)
    .filter(([, moves]) => moves?.length)
    .map(([label, moves]) => ({ label, moves: moves.map(row) }));
}
