// system-override.js — switches the system's Scene Tags window and token
// tooltip off while ours replace them (docs/scene-strip-plan.md § 3).
//
// The system's methods are wrapped once, at init. Each wrapper asks the world
// setting on every call, so switching works live and writes no system setting.
// If the system renames what is wrapped here, nothing is wrapped and the
// system's version stays: never both, never neither.

import { MODULE_ID, SCENE_LISTS, SETTINGS, SOURCES, sceneList, tokenTooltipOn } from "../constants.js";
import { sceneTagsReady } from "./strip-data.js";

/** What could be wrapped. */
const wrapped = { sceneTags: false, tokenTooltip: false };

const sourceIsOurs = key => {
  try { return game.settings.get(MODULE_ID, key) === SOURCES.MIST_HUD; }
  catch { return false; }
};

/** The scene strip stands in for the system's Scene Tags window. */
export const sceneTagsOurs = () => wrapped.sceneTags && sourceIsOurs(SETTINGS.SCENE_TAGS_SOURCE);

/** …and this user has it: their own system setting can turn it off ("No Scene Tag Window"). */
export const stripAvailable = () => sceneTagsOurs() && sceneList() !== SCENE_LISTS.NONE;

/** The token card stands in for the system's token tooltip. */
export const tokenTooltipOurs = () => wrapped.tokenTooltip && sourceIsOurs(SETTINGS.TOKEN_TOOLTIP_SOURCE);

/** …and shows: the system's own setting turns either version on and off. */
export const tokenCardOn = () => tokenTooltipOurs() && tokenTooltipOn();

function warnMissing(what) {
  console.warn(`Mist HUD | The system's ${what} has changed, so the system's own version stays in use.`);
}

/**
 * Wrap the system's window and tooltip. Call once, at init: the system renders
 * its window at ready.
 * @param {{ toggleStrip: () => void }} handlers  toggleStrip: what the
 *   system's Alt+S does while the strip is in use
 */
export function installOverrides({ toggleStrip }) {
  wrapSceneTagsWindow(toggleStrip);
  void wrapTokenTooltip();
}

function wrapSceneTagsWindow(toggleStrip) {
  const cls = globalThis.StoryTagWindow;
  const { render, setPosition } = cls?.prototype ?? {};
  const toggle = cls?.toggleVisibility;
  if (![render, setPosition, toggle].every(fn => typeof fn === "function")) return warnMissing("Scene Tags window");

  cls.prototype.render = function (...args) {
    return sceneTagsOurs() ? this : render.apply(this, args);
  };
  // The system moves its window 1.2 s after ready, which throws on a closed one.
  cls.prototype.setPosition = function (...args) {
    return sceneTagsOurs() ? this.position : setPosition.apply(this, args);
  };
  cls.toggleVisibility = function (...args) {
    return sceneTagsOurs() ? toggleStrip() : toggle.apply(this, args);
  };
  wrapped.sceneTags = true;

  // The strip also reads the system's SceneTags: without it, let go.
  void sceneTagsReady.then(SceneTags => {
    if (SceneTags) return;
    wrapped.sceneTags = false;
    warnMissing("scene tags");
  });
}

/** The system's one tooltip, once a token has been hovered. */
let systemTooltip = null;

// Not a global: imported from the URL the system serves it from, so it is the
// system's own class.
async function wrapTokenTooltip() {
  let proto;
  try {
    const url = foundry.utils.getRoute("systems/city-of-mist/module/token-tooltip/token-tooltip.js");
    proto = (await import(url)).TokenTooltip?.prototype;
  } catch { /* reported below */ }
  const { onHover, show } = proto ?? {};
  if (![onHover, show].every(fn => typeof fn === "function")) return warnMissing("token tooltip");
  proto.onHover = function (...args) {
    systemTooltip = this;
    return tokenTooltipOurs() ? true : onHover.apply(this, args);
  };
  // It shows a moment after the hover: the source may have changed by then.
  proto.show = function (...args) {
    return tokenTooltipOurs() ? undefined : show.apply(this, args);
  };
  wrapped.tokenTooltip = true;
}

/** Hide the system's token tooltip, if it is open, and what it thinks is under the pointer. */
export function closeSystemTooltip() {
  if (!systemTooltip) return;
  Object.assign(systemTooltip, { _tokenHover: false, _boxHover: false, currentToken: null });
  systemTooltip.hide?.();
}

/** Close the system's Scene Tags window, if it is open. */
export async function closeSystemWindow() {
  const win = globalThis.StoryTagWindow?.instance;
  if (win?.rendered) await win.close();
}

/** Open the system's Scene Tags window, unless the user's own system setting hides it. */
export function openSystemWindow() {
  const win = globalThis.StoryTagWindow?.instance;
  if (!win || win.rendered) return;
  const place = game.settings.get("city-of-mist", "sceneTagWindowPos");
  if (place === "hide") return;
  // Never opened before: where the system puts it at ready (StoryTagWindow.init).
  if (win.position.left == null) {
    const box = id => document.getElementById(id)?.getBoundingClientRect();
    win.position.left = place === "right"
      ? (box("ui-right")?.left ?? window.innerWidth) - 350
      : 50 + (box("ui-left-column-1")?.width ?? 0);
    win.position.top = 50;
  }
  win.render(true);
}
