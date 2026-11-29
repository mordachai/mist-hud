// crew-card-sheet.js — MistCrewCardSheet, the card sheet for crew actors (user, 2026-11-29).
//
// The player characters' card sheet with only what a crew has: the header
// bar holds the Portrait button (the window controls are the header's own:
// lock, Sheet Settings, ⋮, close), the portrait column, and one layer of
// the crew's theme cards with empty "Add Theme" slots up to the system's
// three. No move bar, notes, back layer, backpack or tags-deck. Everything
// else (flips, edit mode, tags, improvements, drops) is MistCardSheet's.
// Each game's card-sheet-*.css slims its header bar for the crew
// (.mh-cs-crew-sheet).

import { MistCardSheet } from "./card-sheet.js";
import { buildCrewLayerContext, CREW_SLOTS } from "./card-sheet-context.js";
import { portraitContext, barPosition } from "./portrait.js";

const CREW_BAR_TEMPLATE = "modules/mist-hud/templates/card-sheet/crew-bar.hbs";

/** The card width the characters' sheet opens with, per game (px): the crew's cards keep it. */
const CARD_WIDTH = { "city-of-mist": 204, legend: 196, otherscape: 229 };

/**
 * The window width for that card width (card-sheet.css, the stage): the
 * content's 6 px side padding, the 8 px room each side for the tilted
 * cards, the cards and the 12 px gaps between them.
 */
const windowWidth = cardW => 2 * 6 + 2 * 8 + CREW_SLOTS * cardW + (CREW_SLOTS - 1) * 12;

/** Opened taller than needed, so the width sets the card size; then fitted (#fitHeight). */
const OPEN_HEIGHT = 1200;

/** The content's bottom padding (room for the card shadows), card-sheet.css. */
const BOTTOM_PAD = 12;

export class MistCrewCardSheet extends MistCardSheet {
  static DEFAULT_OPTIONS = {
    classes: ["mh-cs-crew-sheet"],
  };

  static PARTS = {
    moves:    { template: CREW_BAR_TEMPLATE },
    portrait: MistCardSheet.PARTS.portrait,
    layer1:   MistCardSheet.PARTS.layer1,
  };

  static CARD_SLOTS = CREW_SLOTS;

  static defaultWindowSize(system) {
    return { width: windowWidth(CARD_WIDTH[system] ?? CARD_WIDTH["city-of-mist"]), height: OPEN_HEIGHT };
  }

  /** One layer: always in front. */
  get frontLayer() {
    return 1;
  }

  /** Only the parts this sheet has (the character sheet's re-renders name the deck, layer 2…). */
  _configureRenderOptions(options) {
    super._configureRenderOptions(options);
    if (options.parts) options.parts = options.parts.filter(p => p in this.constructor.PARTS);
  }

  async _prepareBarContext(context) {
    context.portrait = portraitContext(this.actor, this.editMode && this.actor.isOwner);
  }

  _prepareLayer1Context(context) {
    Object.assign(context, buildCrewLayerContext(this.actor, this.cardFlips));
    context.back = false;
  }

  /** No HUD for a crew: the header keeps the lock, the Sheet Settings, ⋮ and close. */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);
    frame.querySelector(".window-header .mh-cs-open-hud")?.remove();
    return frame;
  }

  /** Fit the height once the first render's position is applied (it comes after _onRender). */
  #fitPending = false;

  async _onRender(context, options) {
    await super._onRender(context, options);
    if (options.isFirstRender) this.#fitPending = true;
  }

  _onPosition(position) {
    super._onPosition(position);
    if (!this.#fitPending || !this.rendered) return;
    this.#fitPending = false;
    this.#fitHeight();
  }

  /**
   * The window as tall as its cards (and the header bar, at the bottom)
   * need: it opened taller (OPEN_HEIGHT, or the screen's height), so the
   * width set the card size; each game's header bar and the room over the
   * cards differ, so the height is measured, not computed.
   */
  #fitHeight() {
    const el = this.element;
    const layer = el?.querySelector(".mh-cs-layer1");
    if (!layer || this.minimized) return;
    const scale = this.position.scale ?? 1;
    const top = el.getBoundingClientRect().top;
    let bottom = layer.getBoundingClientRect().bottom;
    if (barPosition() === "bottom") {
      bottom = Math.max(bottom, el.querySelector(".window-header")?.getBoundingClientRect().bottom ?? 0);
    }
    const height = Math.ceil((bottom - top) / scale) + BOTTOM_PAD;
    if (height > 0 && height < this.position.height) this.setPosition({ height });
  }
}
