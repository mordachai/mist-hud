// token-card.js — the token card: a small card beside the token under the
// pointer, with its name, limits, tags and statuses (docs/scene-strip-plan.md
// § 8). It stands in for the system's token tooltip while the world setting
// tokenTooltipSource says so (system-override.js), and is on or off with the
// system's own tokenToolTip setting.
//
// One card for all tokens: drawn the first time a token is hovered, then only
// moved, redrawn and hidden. What it shows comes from strip-data.js, what can
// be done on it from group-controls.js, as on the scene strip.

import { once } from "../card-sheet/edit-actions.js";
import { toggleEncounter } from "../card-sheet/system-adapter.js";
import { GroupControls } from "./group-controls.js";
import { GROUP_TEMPLATES, highlightRow } from "./scene-strip.js";
import { rowKey, tokenGroup } from "./strip-data.js";
import { dockedStrip, placeCard } from "./strip-place.js";
import { loadStyles } from "./strip-style.js";
import { closeSystemTooltip, tokenCardOn, tokenTooltipOurs } from "./system-override.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const REDRAW_MS = 50;     // one action fires several hooks
const OPEN_MS   = 100;    // the pointer may only be passing over
const LEAVE_MS  = 300;    // time to go from the token to the card
const LINGER_MS = 1200;   // after the menu or the text field: time to see what it did

/** pointerleave: out of the window. */
const POINTER_EVENTS = ["pointerover", "pointermove", "pointerleave"];

const L = key => game.i18n.localize(`MistHUD.tokenCard.${key}`);

/** The token under the pointer. @type {TokenDocument|null} */
let hovered = null;

class TokenCard extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "mh-token-card",
    tag: "section",
    classes: ["mh-ss", "mh-token-card"],
    window: { frame: false, positioned: false },
    actions: { ...GroupControls.actions(app => app.controls), encounter: TokenCard.#onEncounter },
  };

  static PARTS = {
    body: {
      template: "modules/mist-hud/templates/scene-strip/token-card.hbs",
      templates: GROUP_TEMPLATES,
      scrollable: [""],
    },
  };

  /** The token it is for; null while it is out of use. @type {TokenDocument|null} */
  token = null;

  controls = new GroupControls(() => refreshTokenCard(), { prefix: "mh-tc", onIdle: () => this.settle(LINGER_MS) });

  /** Whether the pointer is on the card. */
  #pointerOn = false;
  #timer = null;
  /** The docked strip it keeps clear of, as it was when the card opened. */
  #strip = null;
  /** Where its token was when it was last put in place. */
  #at = "";
  /** Its own size, and the sidebar's. */
  #observer = new ResizeObserver(() => this.place());
  #follow = () => this.#onFrame();

  // ── Which token ────────────────────────────────────────────────────────────

  /** In use: it stays, whatever is hovered. */
  get #held() {
    return !!this.token && (this.#pointerOn || this.controls.busy);
  }

  /**
   * Go to the token under the pointer, or away when there is none, unless the
   * card is in use. Called at each change of either.
   * @param {number} [wait]  ms before it goes away
   */
  settle(wait = LEAVE_MS) {
    clearTimeout(this.#timer);
    if (hovered === this.token || this.#held) return;
    this.#timer = setTimeout(() => {
      if (!this.#held) void this.show(hovered);
    }, hovered ? OPEN_MS : wait);
  }

  /** @param {TokenDocument|null} token  null to put the card away, whatever it is in use for */
  async show(token) {
    clearTimeout(this.#timer);
    if (!tokenCardOn() || !this.#boxOf(token)) token = null;
    if (token === this.token) return;
    this.token = token;
    this.#pointerOn = false;
    this.controls.dismiss();
    highlight();
    canvas.app?.ticker.remove(this.#follow);
    if (!token) return this.#hide();
    this.#strip = dockedStrip();
    await this.render({ force: true });
  }

  #hide() {
    const el = this.element;
    if (!el) return;
    if (el.contains(game.tooltip.element)) game.tooltip.deactivate();
    el.classList.add("is-away");
  }

  static async #onEncounter() {
    const { token } = this;
    if (game.user.isGM && token?.object) await once(token, () => toggleEncounter(token.object));
  }

  // ── Where ──────────────────────────────────────────────────────────────────

  /** A token's box on the screen; null when this user doesn't see it there. */
  #boxOf(token) {
    const object = token?.object;
    if (!object || object.destroyed || !object.visible) return null;
    const { x: left, y: top } = canvas.clientCoordinatesFromCanvas(object.position);
    const { x: right, y: bottom } = canvas.clientCoordinatesFromCanvas({ x: object.x + object.w, y: object.y + object.h });
    if (right < 0 || bottom < 0 || left > window.innerWidth || top > window.innerHeight) return null;
    return { left, top, right, bottom };
  }

  /** Beside its token. */
  place() {
    const box = this.element && this.#boxOf(this.token);
    if (!box) return;
    placeCard(this.element, box, this.#strip);
    this.controls.placeMenu();
  }

  /** On each frame of the canvas while it is open: the token may move, or the view, by any hand. */
  #onFrame() {
    const box = this.#boxOf(this.token);
    // Scrolled out of view, the card waits at the edge while it is in use.
    if (!box) {
      const { object } = this.token;
      if (!object || object.destroyed || !object.visible || !this.#held) void this.show(null);
      return;
    }
    // Not in the way while the token is dragged.
    this.element.classList.toggle("is-away", this.token.object.hasPreview);
    const at = `${box.left} ${box.top} ${box.right}`;
    if (at === this.#at) return;
    this.#at = at;
    this.place();
  }

  // ── Drawing ────────────────────────────────────────────────────────────────

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const group = tokenGroup(this.token);
    this.controls.reset();
    context.group = group && this.controls.view(group, { card: true, hot: true });
    context.encounterLabel = game.user.isGM && this.token ? L(this.token.inCombat ? "leave" : "join") : null;
    return context;
  }

  /** @override The text field in use moves into the new drawing. */
  _syncPartState(partId, newElement, priorElement, state) {
    this.controls.carryField(newElement, () => super._syncPartState(partId, newElement, priorElement, state));
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const { element } = this;
    element.setAttribute("aria-label", L("title"));
    this.controls.bind(element);
    this.#observer.observe(element);
    const sidebar = document.getElementById("sidebar");
    if (sidebar) this.#observer.observe(sidebar);
    window.addEventListener("resize", this.#onResize);
    for (const type of POINTER_EVENTS) document.addEventListener(type, this.#onPointer, { capture: true, passive: true });
  }

  #onResize = () => this.place();

  /**
   * Whether the pointer is on the card. Asked of the page: the card's own
   * pointerleave is lost when a redraw replaces the button under the pointer.
   */
  #onPointer = ({ type, target }) => {
    if (!this.token || (type === "pointerleave" && target !== document.documentElement)) return;
    const on = type !== "pointerleave" && this.element.contains(target);
    if (on === this.#pointerOn) return;
    this.#pointerOn = on;
    this.settle();
  };

  async _onRender(context, options) {
    await super._onRender(context, options);
    if (!this.token) return this.#hide();   // gone while it was drawn
    if (!context.group) return void this.show(null);   // nothing this user may read
    this.controls.followChip();
    this.place();
    this.controls.revealTyping();
    const { ticker } = canvas.app;
    ticker.remove(this.#follow);
    // After the canvas is drawn: its positions are this frame's.
    ticker.add(this.#follow, undefined, PIXI.UPDATE_PRIORITY.UTILITY);
    this.element.classList.remove("is-away");
  }

  _onClose(options) {
    super._onClose(options);
    clearTimeout(this.#timer);
    this.token = null;
    this.#pointerOn = false;
    canvas.app?.ticker.remove(this.#follow);
    this.controls.close();
    this.#observer.disconnect();
    window.removeEventListener("resize", this.#onResize);
    for (const type of POINTER_EVENTS) document.removeEventListener(type, this.#onPointer, { capture: true });
  }
}

// ── Hovering and switching (init.js) ─────────────────────────────────────────

/** @type {TokenCard|null} */
let card = null;

/** The strip's row of the token under the pointer, or of the card in use. */
function highlight() {
  const token = hovered ?? card?.token;
  highlightRow(token?.actor ? rowKey(token) : null);
}

async function followHover() {
  highlight();
  if (!tokenCardOn()) return;
  if (!card) {
    if (!hovered) return;
    await loadStyles();
    card ??= new TokenCard();
  }
  card.settle();
}

const report = promise => void promise.catch(error => console.error("Mist HUD | Token card:", error));

/** The hook hoverToken. */
export function hoverToken({ document }, on) {
  if (on) hovered = document;
  else if (hovered === document) hovered = null;
  report(followHover());
}

/** A token is gone, or with no argument the whole canvas. */
export function forgetToken(token = null) {
  if (!token || hovered === token) hovered = null;
  if (card?.token && (!token || card.token === token)) report(card.show(null));
  highlight();
}

/** Redraw soon, if it is open. */
export const refreshTokenCard = foundry.utils.debounce(() => {
  if (card?.token && !card.controls.composing) report(card.render());
}, REDRAW_MS);

/** Which version the world uses, or whether it shows one, has changed. */
export function syncTokenTooltipSource() {
  if (tokenTooltipOurs()) closeSystemTooltip();
  if (card && !tokenCardOn()) report(card.show(null));
  report(followHover());
}
