// scene-strip.js — the scene strip: the scene's tags and statuses, and each
// character's, along the top of the screen, at a side, or floating
// (docs/scene-strip-plan.md). It stands in for the system's Scene Tags window
// while the world setting sceneTagsSource says so (system-override.js).
//
// Here: drawing, folding, dragging and this user's state. The groups' controls
// are in group-controls.js, the measuring in strip-place.js.

import { MODULE_ID, SETTINGS } from "../constants.js";
import { castGroups, sceneChips } from "./strip-data.js";
import { GroupControls } from "./group-controls.js";
import { PLACES, floatHold, placeStrip, releaseCards, spotAt } from "./strip-place.js";
import { closeSystemWindow, openSystemWindow, sceneTagsOurs } from "./system-override.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** What draws a group; the token card uses them too. */
export const GROUP_TEMPLATES = ["group", "name"].map(name => `modules/mist-hud/templates/scene-strip/${name}.hbs`);
const REDRAW_MS   = 50;    // one action fires several hooks
const DRAG_FROM   = 4;     // px a press moves before it is a drag
const DOUBLE_MS   = 250;   // a second click within this centres and doesn't fold

const L = (key, data) => game.i18n.format(`MistHUD.sceneStrip.${key}`, data);

// ── Stylesheet ───────────────────────────────────────────────────────────────
// Loaded here, not from module.json: without it the strip is a plain block in
// the page that pushes the whole interface aside, and the server keeps serving
// an old module.json until it reads it again. The strip waits for it, and so
// does the token card, whose layout is in the same file.

const STRIP_CSS = "/modules/mist-hud/styles/scene-strip.css";
let styles = null;

export function loadStyles() {
  return styles ??= new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel  = "stylesheet";
    link.href = foundry.utils.getRoute(STRIP_CSS);
    link.onload  = resolve;
    link.onerror = () => {
      styles = null;
      link.remove();
      reject(new Error(`${STRIP_CSS} could not be loaded`));
    };
    document.head.append(link);
  });
}

// ── This user's state (client setting sceneStrip, plan § 7) ──────────────────
// { place, edge, x, y, hidden, folded: { scene, cast, rows: { [group key]: true } } }

const state = () => game.settings.get(MODULE_ID, SETTINGS.SCENE_STRIP) ?? {};
const saveState = change => game.settings.set(MODULE_ID, SETTINGS.SCENE_STRIP, { ...state(), ...change });

/** Where this user keeps the strip; the top, the first time. */
function savedSpot() {
  const { place, edge, x, y } = state();
  return { place: Object.values(PLACES).includes(place) ? place : PLACES.TOP, edge: edge === "left" ? "left" : "right", x, y };
}

/** Fold or unfold characters' rows (the side strip's), and forget those of tokens that are gone. */
function saveRows(keys, fold) {
  const folded = state().folded ?? {};
  const rows   = { ...folded.rows };
  for (const key of keys) {
    if (fold) rows[key] = true;
    else delete rows[key];
  }
  for (const key of Object.keys(rows)) {
    if (!game.actors.has(key) && !game.scenes.some(scene => scene.tokens.has(key))) delete rows[key];
  }
  return saveState({ folded: { ...folded, rows } });
}

// ── The strip ────────────────────────────────────────────────────────────────

class SceneStrip extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "mh-scene-strip",
    tag: "section",
    classes: ["mh-ss", "mh-scene-strip"],
    window: { frame: false, positioned: false },
    actions: { ...GroupControls.actions(app => app.controls), fold: SceneStrip.#onFold, foldRow: SceneStrip.#onFoldRow },
  };

  static PARTS = {
    body: {
      template: "modules/mist-hud/templates/scene-strip/strip.hbs",
      templates: GROUP_TEMPLATES,
      scrollable: [""],
    },
  };

  /** The chips' menu, the "+" field, names, limits and drops. */
  controls = new GroupControls(() => refreshSceneStrip());

  /** Where it stands; ahead of the saved one while it is dragged. */
  #spot = savedSpot();
  /** The drag in hand: { id, fromX, fromY, hold: { x, y }, moved }. */
  #drag = null;
  /** The last click on a name, which a second may follow: { key, timer, done }. */
  #click = null;

  /** Follows what it stands beside as that opens and folds, and its own height. */
  #observer = new ResizeObserver(() => this.place());
  #onMoved  = () => this.place();
  /** Foundry's hooks it listens to while open, for what moves with no change of size: [name, id]. */
  #hooks = [];

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const folded  = state().folded ?? {};
    const side    = this.#spot.place === PLACES.SIDE;
    const { encounter, groups } = castGroups({ keep: this.controls.keep });
    const sceneGroup = { key: "scene", scene: true, chips: await sceneChips() };

    this.controls.reset();
    const section = (id, label, list) => ({
      id, label,
      open:   !folded[id],
      count:  list.reduce((n, g) => n + g.chips.length, 0),
      groups: list.map(g => this.controls.view(g, { side, folded: side && !!folded.rows?.[g.key], hot: g.key === hotRow })),
    });
    context.sections = [
      section("scene", L("scene"), [sceneGroup]),
      section("cast", L(encounter ? "encounter" : "characters"), groups),
    ];
    return context;
  }

  /** @override The text field in use moves into the new drawing. */
  _syncPartState(partId, newElement, priorElement, state) {
    this.controls.carryField(newElement, () => super._syncPartState(partId, newElement, priorElement, state));
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.controls.followChip();
    this.place();   // a floating panel moves up as it grows
    this.controls.revealTyping();
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.element.setAttribute("aria-label", L("title"));
    this.controls.bind(this.element);
    this.element.prepend(this.#grip());

    this.#observer.observe(this.element);
    for (const id of ["ui-left-column-1", "scene-navigation", "players", "hotbar", "chat-message", "sidebar"]) {
      const el = document.getElementById(id);
      if (el) this.#observer.observe(el);
    }
    window.addEventListener("resize", this.#onMoved);
    document.getElementById("interface")?.addEventListener("transitionend", this.#onMoved);
    this.#hooks = ["renderSceneNavigation", "collapseSceneNavigation", "renderSceneControls", "renderChatInput", "renderPlayers"]
      .map(hook => [hook, Hooks.on(hook, this.#onMoved)]);
  }

  _onClose(options) {
    super._onClose(options);
    this.controls.close();
    clearTimeout(this.#click?.timer);
    this.#click = this.#drag = null;
    this.#spot = savedSpot();   // a drag cut short leaves nothing
    this.#observer.disconnect();
    window.removeEventListener("resize", this.#onMoved);
    document.getElementById("interface")?.removeEventListener("transitionend", this.#onMoved);
    for (const [hook, id] of this.#hooks) Hooks.off(hook, id);
    this.#hooks = [];
    releaseCards();
  }

  /** Put it where it belongs, with the menu that hangs from it. */
  place() {
    if (!this.element) return;
    placeStrip(this.element, this.#spot);
    this.controls.placeMenu();
  }

  // ── Dragging (plan § 5 and § 7) ────────────────────────────────────────────

  /** The dotted edge. It stands outside the part that redraws, so a drag outlives redraws. */
  #grip() {
    const grip = document.createElement("div");
    grip.className = "mh-ss-grip";
    grip.dataset.tooltipText = L("drag");
    grip.addEventListener("mousedown", event => event.preventDefault());   // the text field and the menu keep the focus
    grip.addEventListener("pointerdown", event => this.#onDragStart(event));
    grip.addEventListener("pointermove", event => this.#onDragMove(event));
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      grip.addEventListener(type, event => this.#onDragEnd(event));
    }
    return grip;
  }

  #onDragStart(event) {
    if (event.button !== 0 || this.#drag) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const box = this.element.getBoundingClientRect();
    this.#drag = {
      id: event.pointerId, fromX: event.clientX, fromY: event.clientY, moved: false,
      hold: { x: event.clientX - box.left, y: event.clientY - box.top },
    };
  }

  #onDragMove({ pointerId, clientX, clientY }) {
    const drag = this.#drag;
    if (pointerId !== drag?.id) return;
    if (!drag.moved) {
      if (Math.hypot(clientX - drag.fromX, clientY - drag.fromY) < DRAG_FROM) return;
      drag.moved = true;
      this.element.classList.add("is-dragging");
      game.tooltip.deactivate();
    }
    const from = this.#spot.place;
    const at   = () => spotAt(this.#spot, clientX, clientX - drag.hold.x, clientY - drag.hold.y);
    let spot = at();
    if (spot.place === PLACES.FLOAT && from !== PLACES.FLOAT) {
      drag.hold = floatHold(drag.hold);
      spot = at();
    }
    this.#spot = spot;
    this.place();
    if (spot.place !== from) void this.#onPlaceChange(from);
  }

  #onDragEnd({ pointerId }) {
    if (pointerId !== this.#drag?.id) return;
    const { moved } = this.#drag;
    this.#drag = null;
    if (!moved) return;
    this.element?.classList.remove("is-dragging");
    void saveState(this.#spot);
  }

  /** Names act differently at a side, where rows fold. What is in use stays in view. */
  async #onPlaceChange(from) {
    if (this.#spot.place === PLACES.SIDE) await saveRows(this.controls.inUse, false);
    if (from === PLACES.SIDE || this.#spot.place === PLACES.SIDE) await this.render();
    this.controls.reveal();
  }

  // ── Folding ────────────────────────────────────────────────────────────────

  static async #onFold(_event, target) {
    const { section } = target.dataset;
    const folded = { ...state().folded };
    folded[section] = !folded[section];
    await saveState({ folded });
    this.render();
  }

  /**
   * A name on the side strip: click folds its rows, double-click centres on its
   * token. The fold waits for a second click: the rows below would move under
   * the pointer.
   */
  static #onFoldRow(event, target) {
    const key   = target.dataset.group;
    const flip  = name => void this.#foldRow(name, !state().folded?.rows?.[name]);
    const first = this.#click;
    this.#click = null;
    clearTimeout(first?.timer);
    if (event.detail === 2 && first?.key === key) {
      if (first.done) flip(key);   // a slow double-click: undo the fold
      return this.controls.centre(key);
    }
    if (first && !first.done) flip(first.key);   // another name: its click still counts
    // From the keyboard, or with no token to centre on: no second click to wait for.
    if (!event.detail || !this.controls.canCentre(key)) return flip(key);
    const click = this.#click = { key, done: false };
    click.timer = setTimeout(() => {
      click.done = true;
      flip(key);
    }, DOUBLE_MS);
  }

  async #foldRow(key, fold) {
    await saveRows([key], fold);
    await this.render();
  }
}

// ── On, off and redraws ──────────────────────────────────────────────────────

let strip = null;

/** The row whose token is under the pointer. */
let hotRow = null;

/** Highlight a row's name, or none (plan § 8). The strip needs no redraw for it. */
export function highlightRow(key) {
  if (key === hotRow) return;
  hotRow = key;
  for (const name of strip?.element?.querySelectorAll(".mh-ss-name") ?? []) {
    name.classList.toggle("is-hot", name.closest(".mh-ss-group").dataset.group === key);
  }
}

/** Whether this user shows the strip (while it is the world's choice). */
export const stripShown = () => !state().hidden;

async function drawStrip() {
  if (sceneTagsOurs() && stripShown()) {
    await loadStyles();
    strip ??= new SceneStrip();
    await strip.render({ force: true });
  } else if (strip?.rendered) {
    await strip.close({ animate: false });
  }
}

/** Redraw soon, if it is open (plan § 9: grouped). */
export const refreshSceneStrip = foundry.utils.debounce(() => {
  if (strip?.rendered && !strip.controls.composing) strip.render();
}, REDRAW_MS);

// One switch at a time: the system's window takes a moment to close, and
// can't be opened again until it has.
let switching = Promise.resolve();

/**
 * Bring the screen in line with the world setting: our strip or the system's
 * window. At ready and each time the setting changes.
 */
export function syncSceneTagsSource() {
  switching = switching.then(async () => {
    if (sceneTagsOurs()) await closeSystemWindow();
    await drawStrip();
    if (!sceneTagsOurs()) openSystemWindow();
    // The scene control is there only with the strip.
    const tools = ui.controls?.controls?.tokens?.tools;
    if (ui.controls?.rendered && tools && ("sceneStrip" in tools) !== sceneTagsOurs()) {
      await ui.controls.render({ reset: true });
    }
  }).catch(error => console.error("Mist HUD | Could not switch the scene tags:", error));
  return switching;
}

/** Show or hide the strip for this user (the scene control, Alt+S). */
export async function setStripShown(shown) {
  if (shown !== stripShown()) await saveState({ hidden: !shown });
  // The scene control follows when it was Alt+S.
  const tool = ui.controls?.controls?.tokens?.tools?.sceneStrip;
  if (tool) tool.active = shown;
  ui.controls?.element?.querySelector('button.tool[data-tool="sceneStrip"]')?.setAttribute("aria-pressed", String(shown));
  await drawStrip();
}

export const toggleStrip = () => setStripShown(!stripShown());
