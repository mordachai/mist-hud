// settings.js — Module settings registration and system CSS injection
// (accordion logic is now inlined where needed; useHotbarForRolls removed)

import { MODULE_ID, SETTINGS, SHEET_MODES, SOURCES, SYSTEM_TOOLTIP, getActiveSystem, PORTRAIT_MASK_DEFAULTS } from "./constants.js";
import { rescheduleAllFolds } from "./hud-fold.js";
import { HudSettingsForm, SceneTagsSettingsForm, SheetSettingsForm, WorldSettingsForm } from "./settings-forms.js";
import { TEXT_SIZE } from "./scene-strip/strip-style.js";

export { MODULE_ID };

// ── System CSS injection ──────────────────────────────────────────────────────

const SYSTEM_CSS_MAP = {
  "city-of-mist": "/modules/mist-hud/styles/mh-city-of-mist.css",
  "otherscape":   "/modules/mist-hud/styles/mh-otherscape.css",
  "legend":       "/modules/mist-hud/styles/mh-legends-in-the-mist.css",
};

export function applySystemCSS(system) {
  const cssPath = SYSTEM_CSS_MAP[system];
  if (cssPath) document.documentElement.dataset.mhSystem = system;
  else delete document.documentElement.dataset.mhSystem;
  const existing = document.querySelector("link[data-system-theme]");
  if (existing && existing.href.includes(cssPath)) return;
  document.querySelectorAll("link[data-system-theme]").forEach(l => l.remove());
  if (!cssPath) { console.warn(`No CSS defined for system "${system}".`); return; }
  const link = document.createElement("link");
  link.rel  = "stylesheet";
  link.href = cssPath;
  link.type = "text/css";
  link.dataset.systemTheme = "true";
  document.head.appendChild(link);
  applyTagPaletteCSS();
}

// ── CSS hot reload (module.json, flags.hotReload) ─────────────────────────────
// Foundry reloads the stylesheets of module.json by itself, but not the ones
// injected here: it compares its relative path with the link's full address.
// The old stylesheet stays until the new one has loaded, so nothing flashes.

function hotReloadInjectedCSS({ extension, packageId, path }) {
  if (extension !== "css" || packageId !== MODULE_ID) return;
  const old = [...document.querySelectorAll('link[rel="stylesheet"]')]
    .filter(link => new URL(link.href).pathname.endsWith(`/${path}`));
  if (!old.length) return;
  const fresh = old[0].cloneNode();
  fresh.href = `${old[0].href.split("?")[0]}?${Date.now()}`;
  fresh.addEventListener("load", () => old.forEach(link => link.remove()), { once: true });
  fresh.addEventListener("error", () => fresh.remove(), { once: true });
  old.at(-1).after(fresh);
  return false;   // done: Foundry need not reload the module's other stylesheets
}
Hooks.on("hotReload", hotReloadInjectedCSS);

// ── Tag palette ───────────────────────────────────────────────────────────────
// Story tags, statuses and limits: their font and colours for every game, and
// the chip rules of the HUDs and the NPC card (mh-tag-palette.css). Unlayered,
// right after the game's CSS, so its rules win over the game's layout rules;
// the game is :root[data-mh-system] (set above).

const TAG_PALETTE_CSS = "/modules/mist-hud/styles/mh-tag-palette.css";

function applyTagPaletteCSS() {
  let link = document.querySelector("link[data-mh-tag-palette]");
  if (!link) {
    link = document.createElement("link");
    link.rel  = "stylesheet";
    link.href = TAG_PALETTE_CSS;
    link.type = "text/css";
    link.dataset.mhTagPalette = "true";
  }
  document.head.appendChild(link);   // (moves an existing one after the game's CSS)
}

// ── Card sheet art (MistCardSheet) ────────────────────────────────────────────
// Per-system card backgrounds and fonts, injected like the system CSS. A
// system without an entry gets the shared card-sheet.css only.

const CARD_SHEET_CSS_MAP = {
  "city-of-mist": "/modules/mist-hud/styles/card-sheet/card-sheet-com.css",
  "legend":       "/modules/mist-hud/styles/card-sheet/card-sheet-litm.css",
  "otherscape":   "/modules/mist-hud/styles/card-sheet/card-sheet-os.css",
};

export function applyCardSheetCSS(system) {
  const cssPath = CARD_SHEET_CSS_MAP[system];
  const existing = document.querySelector("link[data-mh-card-sheet]");
  if (existing && cssPath && existing.href.includes(cssPath)) return;
  existing?.remove();
  if (!cssPath) return;
  const link = document.createElement("link");
  link.rel  = "stylesheet";
  link.href = cssPath;
  link.type = "text/css";
  link.dataset.mhCardSheet = "true";
  document.head.appendChild(link);
}

// ── External Style (system Visual Style "custom") ─────────────────────────────
// Sheet/chat/sidebar restyle for the system's "External Style (requires Module)"
// visual style. The module keeps the system on it while Mist HUD is enabled
// (enforceExternalStyle, below); the CSS still follows the setting, so if it is
// ever off (e.g. before the active GM has logged in), none of these files is
// loaded and no sheet carries our classes.

const EXTERNAL_CSS_MAP = {
  "city-of-mist": "/modules/mist-hud/styles/external/mh-ext-city-of-mist.css",
  "otherscape":"/modules/mist-hud/styles/external/mh-ext-otherscape.css",
  "legend":     "/modules/mist-hud/styles/external/mh-ext-legend.css",
};

const SHEET_MODE_KEYS = { pc: SETTINGS.PC_SHEET_MODE, npc: SETTINGS.NPC_SHEET_MODE };

/**
 * The world's sheet mode for player characters ("pc") or dangers ("npc"):
 * the card sheet ("cards") or the system sheet ("system"). The former
 * "skin" mode is the system sheet now; how it looks is the Visual Style's call.
 */
export function sheetMode(kind) {
  let mode;
  try { mode = game.settings.get(MODULE_ID, SHEET_MODE_KEYS[kind]); } catch { /* not registered yet */ }
  if (mode === SHEET_MODES.SKIN) return SHEET_MODES.SYSTEM;
  return mode ?? SHEET_MODES.CARDS;
}

/** The GM picked the system's "External Style (requires Module)" Visual Style. */
export function externalStyleOn() {
  try { return game.settings.get("city-of-mist", "visualStyle") === "custom"; }
  catch { return false; }
}

/**
 * Put one system document sheet inside the external stylesheet's scope, or
 * take it out. Under External Style the system turns its own styles off on
 * the whole page, so every system sheet (actor or item) is ours to style;
 * under any other Visual Style none is.
 */
export function styleSystemSheet(app) {
  const root = app.element?.[0] ?? app.element;
  if (!root?.classList) return;
  root.classList.toggle("mh-themed-sheet", externalStyleOn());
}

/** Re-scope every open system sheet (after the Visual Style changed). */
function restyleOpenSheets() {
  const open = new Set([
    ...Object.values(ui.windows ?? {}),
    ...foundry.applications.instances.values(),
  ]);
  for (const app of open) if (app.actor || app.item || app.document) styleSystemSheet(app);
}

// Kept as an API alias for macros or integrations which imported it.
export const styleActorSheet = styleSystemSheet;

export function applyExternalCSS(system) {
  const on = externalStyleOn();
  document.body.classList.toggle("mh-themed-chat", on);
  const cssPath = on ? EXTERNAL_CSS_MAP[system] : undefined;
  // Titles the system's templates don't print (the threat sheet's Statuses
  // card, the CoM theme card's Power Tags / Weakness Tags labels): handed to
  // the CSS as localized strings for `content:`.
  const labels = {
    "--mhx-label-statuses":      "CityOfMist.terms.statuses",
    "--mhx-label-power-tags":    "CityOfMist.terms.powerTags",
    "--mhx-label-weakness-tags": "CityOfMist.terms.weaknessTags",
  };
  for (const [prop, key] of Object.entries(labels)) {
    document.documentElement.style.setProperty(prop, JSON.stringify(game.i18n.localize(key)));
  }
  const existing = document.querySelector("link[data-mh-external]");
  if (existing && cssPath && existing.href.includes(cssPath)) return;
  existing?.remove();
  if (!cssPath) return;
  const link = document.createElement("link");
  link.rel  = "stylesheet";
  link.href = cssPath;
  link.type = "text/css";
  link.dataset.mhExternal = "true";
  // Stand in for the system's per-system CSS: load before module stylesheets
  // (including our HUD CSS) so the HUD still wins same-specificity ties.
  const firstModuleSheet = document.head.querySelector('link[rel="stylesheet"][href*="modules/"]');
  document.head.insertBefore(link, firstModuleSheet);
}

export async function detectActiveSystem() {
  const system = getActiveSystem();
  applySystemCSS(system ?? null);
  applyExternalCSS(system ?? null);
  applyCardSheetCSS(system ?? null);
  return system ?? null;
}

// ── Settings registration ─────────────────────────────────────────────────────
Hooks.once("init", () => {
  const K = key => `MistHUD.settings.${key}`;

  // ── Menus ───────────────────────────────────────────────────────────────────

  game.settings.registerMenu(MODULE_ID, "hudSettings", {
    name:  "MistHUD.settingsForm.hud.title",
    label: "MistHUD.settingsForm.hud.button",
    hint:  "MistHUD.settingsForm.hud.hint",
    icon:  "fa-solid fa-square-user",
    type:  HudSettingsForm,
    restricted: false,
  });

  game.settings.registerMenu(MODULE_ID, "sheetSettings", {
    name:  "MistHUD.settingsForm.sheet.title",
    label: "MistHUD.settingsForm.sheet.button",
    hint:  "MistHUD.settingsForm.sheet.hint",
    icon:  "fa-solid fa-id-card",
    type:  SheetSettingsForm,
    restricted: false,
  });

  // Players have their text size in it.
  game.settings.registerMenu(MODULE_ID, "sceneTagsSettings", {
    name:  "MistHUD.settingsForm.sceneTags.title",
    label: "MistHUD.settingsForm.sceneTags.button",
    hint:  "MistHUD.settingsForm.sceneTags.hint",
    icon:  "fa-solid fa-tags",
    type:  SceneTagsSettingsForm,
    restricted: false,
  });

  game.settings.registerMenu(MODULE_ID, "worldSettings", {
    name:  "MistHUD.settingsForm.world.title",
    label: "MistHUD.settingsForm.world.button",
    hint:  "MistHUD.settingsForm.world.hint",
    icon:  "fa-solid fa-globe",
    type:  WorldSettingsForm,
    restricted: true,
  });

  // ── HUD Settings (client) ───────────────────────────────────────────────────

  // Backing values shared by the personal auto-open control.
  game.settings.register(MODULE_ID, SETTINGS.HUD_FOR_PCS, {
    name: K("hudForPCs.name"),
    hint: K("hudForPCs.hint"),
    scope: "client", config: false, type: Boolean, default: true,
  });

  game.settings.register(MODULE_ID, SETTINGS.HUD_FOR_NPCS, {
    name: K("hudForNPCs.name"),
    hint: K("hudForNPCs.hint"),
    scope: "client", config: false, type: Boolean, default: true,
  });

  // When selecting a token opens its HUD. Per user; "auto" = players yes, GM no.
  game.settings.register(MODULE_ID, SETTINGS.OPEN_ON_SELECT, {
    name: K("openOnSelect.name"),
    hint: K("openOnSelect.hint"),
    scope: "client", config: false, type: String,
    choices: {
      auto:   K("openOnSelect.auto"),
      always: K("openOnSelect.always"),
      never:  K("openOnSelect.never"),
    },
    default: "auto",
  });

  // Fold (minimize) a HUD after this many seconds without interaction; 0 = never
  game.settings.register(MODULE_ID, SETTINGS.AUTO_FOLD_DELAY, {
    name: K("autoFoldDelay.name"),
    hint: K("autoFoldDelay.hint"),
    scope: "client", config: false, type: Number,
    range: { min: 0, max: 60, step: 5 },
    default: 15,
    onChange: () => rescheduleAllFolds(),
  });

  // Idle HUDs close instead of folding to their header
  game.settings.register(MODULE_ID, SETTINGS.AUTO_FOLD_CLOSE, {
    name: K("autoFoldClose.name"),
    hint: K("autoFoldClose.hint"),
    scope: "client", config: false, type: Boolean, default: true,
  });

  // Player HUD two-column ("wide") layout; also toggled from the HUD header
  game.settings.register(MODULE_ID, SETTINGS.WIDE_LAYOUT, {
    name: K("wideLayout.name"),
    hint: K("wideLayout.hint"),
    scope: "client", config: false, type: Boolean, default: false,
    onChange: () => Hooks.callAll("mistHudWideLayout"),
  });

  // The HUD's move buttons: text abbreviations instead of the move art
  game.settings.register(MODULE_ID, SETTINGS.USE_TEXT_BUTTONS, {
    name: K("useTextButtons.name"),
    hint: K("useTextButtons.hint"),
    scope: "client", config: false, type: Boolean, default: false,
    onChange: () => Hooks.callAll("mistHudTextButtons"),
  });

  // ── Sheet Settings (client) ─────────────────────────────────────────────────
  // Their onChange fires hooks that init.js handles (no circular import of the sheet).

  // Card sheet: each sheet card tilted a little (−2°…+2°, the same angle
  // every time), for a tabletop feel (fixes phase 4).
  game.settings.register(MODULE_ID, SETTINGS.CARD_SHEET_TILT, {
    name: K("cardSheetTilt.name"),
    hint: K("cardSheetTilt.hint"),
    scope: "client", config: false, type: Boolean, default: true,
    onChange: () => Hooks.callAll("mistHudCardSheetLook"),
  });

  // Card sheet: the header bar (portrait button, moves, window controls)
  // above the cards or below them (user, 2026-11-19).
  game.settings.register(MODULE_ID, SETTINGS.CARD_SHEET_BAR_POSITION, {
    name: K("cardSheetBarPosition.name"),
    hint: K("cardSheetBarPosition.hint"),
    scope: "client", config: false, type: String,
    choices: {
      top:    K("cardSheetBarPosition.top"),
      bottom: K("cardSheetBarPosition.bottom"),
    },
    default: "top",
    onChange: () => Hooks.callAll("mistHudCardSheetLook"),
  });

  // The same per-user preference drives both cards' "Larger sheet" menus.
  // Open sheets follow at once.
  game.settings.register(MODULE_ID, SETTINGS.CARD_SHEET_LARGE, {
    name: K("cardSheetLarge.name"),
    hint: K("cardSheetLarge.hint"),
    scope: "user", config: false, type: Boolean, default: false,
    onChange: () => {
      for (const app of foundry.applications.instances.values()) app.applySheetScale?.();
    },
  });

  // Card sheet: the mask on the Hero Shot portrait. The files are
  // ui/card-sheet/portrait-masks/<name>.webp (white = shown, black = hidden).
  // One setting per game, each with that game's default (user, 2026-11-26):
  // the user's pick for one game doesn't change the others.
  for (const [system, fallback] of Object.entries(PORTRAIT_MASK_DEFAULTS)) {
    game.settings.register(MODULE_ID, `${SETTINGS.CARD_SHEET_PORTRAIT_MASK}-${system}`, {
      name: K("cardSheetPortraitMask.name"),
      hint: K("cardSheetPortraitMask.hint"),
      scope: "client", config: false, type: String,
      choices: {
        none:       K("cardSheetPortraitMask.none"),
        misty:      K("cardSheetPortraitMask.misty"),
        dissolving: K("cardSheetPortraitMask.dissolving"),
        jagged:     K("cardSheetPortraitMask.jagged"),
        glitch:     K("cardSheetPortraitMask.glitch"),
      },
      default: fallback,
      onChange: () => Hooks.callAll("mistHudCardSheetLook"),
    });
  }

  // Card sheet: the move bar shows the moves' names (two rows) instead of
  // their art. The sheet's own setting: the HUD keeps useTextButtons.
  game.settings.register(MODULE_ID, SETTINGS.CARD_SHEET_TEXT_BUTTONS, {
    name: K("cardSheetTextButtons.name"),
    hint: K("cardSheetTextButtons.hint"),
    scope: "client", config: false, type: Boolean, default: false,
    onChange: () => Hooks.callAll("mistHudCardSheetMoves"),
  });

  // Card sheet tag line tints (user, 2026-11-19, approved): a band of the card's theme
  // colour behind each tag line, in alternating shades.
  game.settings.register(MODULE_ID, SETTINGS.CARD_SHEET_TAG_TINTS, {
    name: K("cardSheetTagTints.name"),
    hint: K("cardSheetTagTints.hint"),
    scope: "client", config: false, type: Boolean, default: false,
    onChange: () => Hooks.callAll("mistHudCardSheetLook"),
  });

  // Card sheet: the roll modifier total shown by the move buttons (tags-deck)
  game.settings.register(MODULE_ID, SETTINGS.CARD_SHEET_MOD_TOTAL, {
    name: K("cardSheetModifierTotal.name"),
    hint: K("cardSheetModifierTotal.hint"),
    scope: "client", config: false, type: String,
    choices: {
      cards: K("cardSheetModifierTotal.cards"),
      split: K("cardSheetModifierTotal.split"),
      all:   K("cardSheetModifierTotal.all"),
    },
    default: "all",
    onChange: () => Hooks.callAll("mistHudCardSheetTotals"),
  });

  game.settings.register(MODULE_ID, "npcSections", {
    scope: "user", config: false, type: Object, default: {},
  });

  // ── World (GM, core list) ───────────────────────────────────────────────────

  // Which sheet players' characters and the GM's dangers open with: the
  // card sheet or the system sheet. The system sheet's look follows the
  // system's Visual Style (External Style = our skin).
  const sheetModeChoices = {
    [SHEET_MODES.CARDS]:  K("sheetMode.cards"),
    [SHEET_MODES.SYSTEM]: K("sheetMode.system"),
  };
  for (const [kind, key] of Object.entries(SHEET_MODE_KEYS)) {
    game.settings.register(MODULE_ID, key, {
      name: K(`${key}.name`),
      hint: K(`${key}.hint`),
      scope: "world", config: false, type: String,
      choices: sheetModeChoices,
      default: SHEET_MODES.CARDS,
      onChange: () => Hooks.callAll("mistHudSheetMode", kind),
    });
  }

  // The scene strip or the system's Scene Tags window, the token card or the
  // system's tooltip (docs/scene-strip-plan.md § 3). They switch live on every
  // client (init.js). On / off of the token's is the system's own setting
  // (tokenTooltipOn in constants.js).
  const sourceChoices = {
    [SOURCES.MIST_HUD]: K("source.mistHud"),
    [SOURCES.SYSTEM]:   K("source.system"),
  };
  for (const [key, hook] of [
    [SETTINGS.SCENE_TAGS_SOURCE,    "mistHudSceneTagsSource"],
    [SETTINGS.TOKEN_TOOLTIP_SOURCE, "mistHudTokenTooltipSource"],
  ]) {
    game.settings.register(MODULE_ID, key, {
      name: K(`${key}.name`),
      hint: K(`${key}.hint`),
      scope: "world", config: false, type: String,
      choices: sourceChoices,
      default: SOURCES.MIST_HUD,
      onChange: () => Hooks.callAll(hook),
    });
  }

  // Dangers' limits on the scene strip and the token card. Off, nobody sees
  // them there, the GM included: no room is spent on them (user, 2026-12-20).
  game.settings.register(MODULE_ID, SETTINGS.SCENE_LIMITS, {
    name: K("sceneLimits.name"),
    hint: K("sceneLimits.hint"),
    scope: "world", config: false, type: Boolean, default: true,
    onChange: () => Hooks.callAll("mistHudSceneTagsLook"),
  });

  // The text size of both, in percent: the GM's, which players start with, and
  // a player's own (0: none chosen; strip-style.js).
  for (const [key, scope, fallback] of [
    [SETTINGS.SCENE_TEXT_SIZE,     "world", TEXT_SIZE.min],
    [SETTINGS.SCENE_TEXT_SIZE_OWN, "user",  0],
  ]) {
    game.settings.register(MODULE_ID, key, {
      name: K("sceneTextSize.name"),
      scope, config: false, type: Number, default: fallback,
      onChange: () => Hooks.callAll("mistHudSceneTagsLook"),
    });
  }

  // A line under the picked tags and statuses on both: in some games their
  // colours are hard to tell from the unpicked ones' (user, 2026-12-20).
  game.settings.register(MODULE_ID, SETTINGS.SCENE_UNDERLINE, {
    name: K("sceneUnderline.name"),
    hint: K("sceneUnderline.hint"),
    scope: "user", config: false, type: Boolean, default: true,
    onChange: () => Hooks.callAll("mistHudSceneTagsLook"),
  });

  game.settings.register(MODULE_ID, SETTINGS.ENABLE_STATUS_NOTIFICATIONS, {
    name: K("statusNotifications.name"),
    hint: K("statusNotifications.hint"),
    scope: "world", config: false, type: Boolean, default: true,
  });

  game.settings.register(MODULE_ID, SETTINGS.ENABLE_TAG_NOTIFICATIONS, {
    name: K("tagNotifications.name"),
    hint: K("tagNotifications.hint"),
    scope: "world", config: false, type: Boolean, default: true,
  });

  game.settings.register(MODULE_ID, SETTINGS.ENABLE_STATUS_TABS, {
    name: K("statusTabs.name"),
    hint: K("statusTabs.hint"),
    scope: "world", config: false, type: Boolean, default: true,
  });

  game.settings.register(MODULE_ID, SETTINGS.NPC_ACCORDION_STATE, {
    name: K("npcAccordionState.name"),
    hint: K("npcAccordionState.hint"),
    scope: "world", config: false, type: String,
    choices: {
      allExpanded: K("npcAccordionState.allExpanded"),
      allClosed:   K("npcAccordionState.allClosed"),
    },
    default: "allClosed",
  });

  game.settings.register(MODULE_ID, SETTINGS.DEBUG_MODE, {
    name: K("debugMode.name"),
    hint: K("debugMode.hint"),
    scope: "world", config: false, type: Boolean, default: false,
  });

  // ── Dice (client, core list) ────────────────────────────────────────────────

  // Dice So Nice: pick the dice set for the active system automatically
  game.settings.register(MODULE_ID, SETTINGS.AUTO_DICE_SET, {
    name: K("autoDiceSet.name"),
    hint: K("autoDiceSet.hint"),
    scope: "client", config: false, type: Boolean, default: true,
  });

  // Legends in the Mist: acorn die or the standard LitM die (only listed when LitM is active)
  game.settings.register(MODULE_ID, SETTINGS.LITM_DICE_TYPE, {
    name: K("litmDiceType.name"),
    hint: K("litmDiceType.hint"),
    scope: "client", config: false, type: String,
    choices: { acorn: K("litmDiceType.acorn"), litm: K("litmDiceType.litm") },
    default: "acorn",
  });

  // ── No UI (state) ───────────────────────────────────────────────────────────

  game.settings.register(MODULE_ID, SETTINGS.ROLL_IS_DYNAMITE, {
    name: K("rollIsDynamite.name"),
    hint: K("rollIsDynamite.hint"),
    scope: "client", config: false, type: Boolean, default: false,
  });

  game.settings.register(MODULE_ID, SETTINGS.LAST_SELECTED_TAB, {
    name: K("lastSelectedTab.name"),
    scope: "client", config: false, type: String, default: "",
  });

  // Not read anywhere (the HUD only floats); kept so stored values stay valid.
  game.settings.register(MODULE_ID, SETTINGS.LAYOUT_MODE, {
    name: K("layoutMode.name"),
    scope: "client", config: false, type: String,
    choices: { floating: K("layoutMode.floating"), docked: K("layoutMode.docked") },
    default: "floating",
  });

  game.settings.register(MODULE_ID, SETTINGS.DOCK_SIDE, {
    name: K("dockSide.name"),
    scope: "client", config: false, type: String,
    choices: { left: K("dockSide.left"), right: K("dockSide.right") },
    default: "left",
  });

  // Where each character's HUD was left ({ [hudKey]: { left, top } })
  game.settings.register(MODULE_ID, SETTINGS.HUD_POSITIONS, {
    name: K("hudPositions.name"),
    scope: "client", config: false, type: Object, default: {},
  });

  // The scene strip, as this user left it ({ place, edge, x, y, hidden, folded };
  // scene-strip.js)
  game.settings.register(MODULE_ID, SETTINGS.SCENE_STRIP, {
    name: K("sceneStrip.name"),
    scope: "client", config: false, type: Object, default: {},
  });

  // Card sheet UI state per actor ({ [actorUuid]: { flipped: { [cardId]: true } } })
  game.settings.register(MODULE_ID, SETTINGS.CARD_SHEET_STATE, {
    name: K("cardSheetState.name"),
    scope: "client", config: false, type: Object, default: {},
  });

  // Status collection storage
  game.settings.register(MODULE_ID, SETTINGS.IMPORTED_STATUS_COLLECTION, {
    name: K("importedStatusCollection.name"),
    scope: "world", config: false, type: Array, default: [],
  });
});

// With Mist HUD, nothing shows beside a hovered token until the GM asks for it
// (user, 2026-12-20). On / off is the system's own setting: only its default
// changes, here and while the module is on, so a GM's choice stays.
Hooks.once("setup", () => {
  const tooltip = game.settings.settings.get(SYSTEM_TOOLTIP);
  if (tooltip) tooltip.default = false;
});

Hooks.once("ready", async () => {
  // The former "Themed system sheet" mode is the system sheet now (our own
  // setting; the look is the Visual Style's call).
  if (game.user === game.users.activeGM) {
    for (const key of Object.values(SHEET_MODE_KEYS)) {
      if (game.settings.get(MODULE_ID, key) === SHEET_MODES.SKIN) await game.settings.set(MODULE_ID, key, SHEET_MODES.SYSTEM);
    }
  }
  await enforceExternalStyle();
  await detectActiveSystem();
});

// While Mist HUD is on, the system's Visual Style stays External Style (the
// user's rule, 2026-11-30). The system puts its own game style back on every
// Game System change (its onChangeTo, which re-runs itself, so several
// writes per change), and the GM may pick another style by hand: the active
// GM sets it back each time. One notice per burst.
const NOTICE_WINDOW_MS = 5000;
let lastNotice = 0;
async function enforceExternalStyle() {
  if (game.user !== game.users.activeGM || externalStyleOn()) return;
  await game.settings.set("city-of-mist", "visualStyle", "custom");
  if (Date.now() - lastNotice < NOTICE_WINDOW_MS) return;
  lastNotice = Date.now();
  ui.notifications.info(game.i18n.localize("MistHUD.notify.externalStyleRestored"));
}

// The Visual Style changed: put External Style back if needed, then load or
// drop the skin and re-scope the open sheets.
async function onVisualStyle(setting) {
  if (setting.key !== "city-of-mist.visualStyle") return;
  await enforceExternalStyle();
  applyExternalCSS(getActiveSystem() ?? null);
  restyleOpenSheets();
}
Hooks.on("createSetting", onVisualStyle);
Hooks.on("updateSetting", onVisualStyle);

// Re-apply CSS and re-render HUDs when the system setting changes at runtime.
Hooks.on("updateSetting", async setting => {
  if (!["city-of-mist.system", "city-of-mist.baseSystem"].includes(setting.key)) return;
  await detectActiveSystem();
  for (const app of foundry.applications.instances.values()) {
    if (app.constructor?.name === "PlayerHUD" && app.rendered) app.render({ force: true });
  }
});
