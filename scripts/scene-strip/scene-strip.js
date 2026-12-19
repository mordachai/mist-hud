// scene-strip.js — the scene strip: the scene's tags and statuses, and each
// character's, along the top of the screen (docs/scene-strip-plan.md). It
// stands in for the system's Scene Tags window while the world setting
// sceneTagsSource says so (system-override.js).
//
// Phase 1: the top strip, picking and folding. Side and floating come in phase 3.

import { MODULE_ID, SETTINGS } from "../constants.js";
import { castGroups, sceneChips } from "./strip-data.js";
import { cyclePick } from "./strip-actions.js";
import { closeSystemWindow, openSystemWindow, sceneTagsOurs } from "./system-override.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const GROUP_TEMPLATE = "modules/mist-hud/templates/scene-strip/group.hbs";
const GAP       = 12;    // px, to the scene navigation and to the sidebar
const REDRAW_MS = 50;    // one action fires several hooks

const L = (key, data) => game.i18n.format(`MistHUD.sceneStrip.${key}`, data);

// ── Stylesheet ───────────────────────────────────────────────────────────────
// Loaded here, not from module.json: without it the strip is a plain block in
// the page that pushes the whole interface aside, and the server keeps serving
// an old module.json until it reads it again. The strip waits for it.

const STRIP_CSS = "/modules/mist-hud/styles/scene-strip.css";
let styles = null;

function loadStyles() {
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

const state = () => game.settings.get(MODULE_ID, SETTINGS.SCENE_STRIP) ?? {};
const saveState = change => game.settings.set(MODULE_ID, SETTINGS.SCENE_STRIP, { ...state(), ...change });

// ── The strip ────────────────────────────────────────────────────────────────

class SceneStrip extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "mh-scene-strip",
    tag: "section",
    classes: ["mh-scene-strip"],
    window: { frame: false, positioned: false },
    actions: { pick: SceneStrip.#onPick, fold: SceneStrip.#onFold },
  };

  static PARTS = {
    body: {
      template: "modules/mist-hud/templates/scene-strip/strip.hbs",
      templates: [GROUP_TEMPLATE],
      scrollable: [""],
    },
  };

  /** The items behind the drawn chips, by chip key. @type {Map<string, Item>} */
  #items = new Map();

  /** Follows the scene navigation and the sidebar as they open and fold. */
  #observer = new ResizeObserver(() => this.place());
  #onResize = () => this.place();

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const folded  = state().folded ?? {};
    const { encounter, groups } = castGroups();
    const sceneGroup = { key: "scene", scene: true, chips: await sceneChips() };

    this.#items.clear();
    const section = (id, label, list) => ({
      id, label,
      open:   !folded[id],
      count:  list.reduce((n, g) => n + g.chips.length, 0),
      groups: list.map(g => this.#groupView(g)),
    });
    context.sections = [
      section("scene", L("scene"), [sceneGroup]),
      section("cast", L(encounter ? "encounter" : "characters"), groups),
    ];
    return context;
  }

  #groupView(group) {
    return {
      ...group,
      unnamed: !group.scene && group.name === null,
      name: group.name ?? L("unnamed"),
      chips: group.chips.map(({ item, ...chip }) => {
        this.#items.set(chip.key, item);
        const states = [
          chip.hidden && "hidden",
          chip.burned ? "burned" : chip.positive ? "positive" : chip.negative ? "negative" : "neutral",
        ].filter(Boolean);
        return { ...chip, tip: `${chip.label}: ${states.map(s => L(`chip.${s}`)).join(", ")}` };
      }),
    };
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.element.setAttribute("aria-label", L("title"));
    for (const id of ["scene-navigation", "sidebar"]) {
      const el = document.getElementById(id);
      if (el) this.#observer.observe(el);
    }
    window.addEventListener("resize", this.#onResize);
    this.place();
  }

  _onClose(options) {
    super._onClose(options);
    this.#observer.disconnect();
    window.removeEventListener("resize", this.#onResize);
  }

  /** The top strip: between the scene navigation and the sidebar. */
  place() {
    if (!this.element) return;
    const box   = id => document.getElementById(id)?.getBoundingClientRect();
    const left  = Math.max(box("scene-navigation")?.right ?? 0, box("ui-left-column-1")?.right ?? 0) + GAP;
    const right = (box("sidebar")?.left || window.innerWidth) - GAP;
    this.element.style.left     = `${Math.round(left)}px`;
    this.element.style.maxWidth = `${Math.max(0, Math.round(right - left))}px`;
  }

  static #onPick(_event, target) {
    cyclePick(this.#items.get(target.dataset.chip));
  }

  static async #onFold(_event, target) {
    const { section } = target.dataset;
    const folded = { ...state().folded };
    folded[section] = !folded[section];
    await saveState({ folded });
    this.render();
  }
}

// ── On, off and redraws ──────────────────────────────────────────────────────

let strip = null;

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
  if (strip?.rendered) strip.render();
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
