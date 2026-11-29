// settings.js — Module settings registration and system CSS injection
// (accordion logic is now inlined where needed; useHotbarForRolls removed)

import { MODULE_ID, SETTINGS, SHEET_MODES, getActiveSystem, PORTRAIT_MASK_DEFAULTS } from "./constants.js";
import { rescheduleAllFolds } from "./hud-fold.js";
import { HudSettingsForm, SheetSettingsForm } from "./settings-forms.js";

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
// visual style. Each file is rooted under body.style-custom, and only systems
// listed here can use it (others keep the system's own style).

const EXTERNAL_CSS_MAP = {
  "city-of-mist": "/modules/mist-hud/styles/external/mh-ext-city-of-mist.css",
  "otherscape":"/modules/mist-hud/styles/external/mh-ext-otherscape.css",
  "legend":     "/modules/mist-hud/styles/external/mh-ext-legend.css",
};

export function hasExternalStyle(system) {
  return Object.hasOwn(EXTERNAL_CSS_MAP, system);
}

const SHEET_MODE_KEYS = { pc: SETTINGS.PC_SHEET_MODE, npc: SETTINGS.NPC_SHEET_MODE };

/** The world's sheet mode for player characters ("pc") or dangers ("npc"). */
export function sheetMode(kind) {
  try { return game.settings.get(MODULE_ID, SHEET_MODE_KEYS[kind]) ?? SHEET_MODES.CARDS; }
  catch { return SHEET_MODES.CARDS; }
}

/** The themed skin is one Visual Style for the whole game: on when either mode wants it. */
function externalStyleEnabled() {
  return sheetMode("pc") !== SHEET_MODES.SYSTEM || sheetMode("npc") !== SHEET_MODES.SYSTEM;
}

/**
 * Set both modes that are `from` to `to` (the GM picked a Visual Style by
 * hand). The modes' onChange leaves the Visual Style alone meanwhile, so a
 * half-done change doesn't flip it back and forth; the caller settles it.
 */
let syncingModes = false;
async function setSheetModes(from, to) {
  syncingModes = true;
  try {
    for (const key of Object.values(SHEET_MODE_KEYS)) {
      if (game.settings.get(MODULE_ID, key) === from) await game.settings.set(MODULE_ID, key, to);
    }
  } finally { syncingModes = false; }
}

export function applyExternalCSS(system) {
  const cssPath = externalStyleEnabled() ? EXTERNAL_CSS_MAP[system] : undefined;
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

const VISUAL_STYLE_KEY = "city-of-mist.visualStyle";
const isActiveGM = () => game.user === game.users.activeGM;
const getVisualStyle = () => game.settings.get("city-of-mist", "visualStyle");
const setVisualStyle = style => game.settings.set("city-of-mist", "visualStyle", style);

// The system's onChangeTo() re-runs itself (setting `system` fires its onChange
// again), so one Game System change resets visualStyle several times. Show
// each notice once per burst.
const NOTICE_WINDOW_MS = 5000;
const lastNotice = new Map();
function noticeOnce(level, key) {
  const now = Date.now();
  if (now - (lastNotice.get(key) ?? 0) < NOTICE_WINDOW_MS) return;
  lastNotice.set(key, now);
  ui.notifications[level](game.i18n.localize(key));
}

/** Put the system on External Style if our setting wants it. Active GM only. */
async function enforceExternalStyle() {
  if (!isActiveGM() || !externalStyleEnabled()) return;
  const system = getActiveSystem();
  if (!hasExternalStyle(system)) {
    noticeOnce("warn", "MistHUD.notify.externalStyleUnavailable");
    return;
  }
  if (getVisualStyle() === "custom") return;
  await setVisualStyle("custom");
  noticeOnce("info", "MistHUD.notify.externalStyleRestored");
}

export async function detectActiveSystem() {
  const system = getActiveSystem();
  applySystemCSS(system ?? null);
  applyExternalCSS(system ?? null);
  applyCardSheetCSS(system ?? null);
  return system ?? null;
}

// ── Settings registration ─────────────────────────────────────────────────────
// Grouped (fixes phase 5):
//  - HUD Settings (client): a form of its own (settings-forms.js), opened from
//    the core list and the HUDs' ⋮ menu. The two "show the HUD" toggles are
//    also in the core list.
//  - Sheet Settings (client): a form of its own, opened from the core list and
//    the card sheet's header.
//  - World (GM): in the core list.
//  - Dice (client): in the core list.
// Settings with no UI (state kept for the user) come last.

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

  // ── HUD Settings (client) ───────────────────────────────────────────────────

  // Show the HUD for player characters / for NPCs and dangers, per user. Off:
  // selecting a token of that kind no longer opens its HUD, and the open ones
  // close; on again, the selected token's HUD opens. Also in the core list.
  game.settings.register(MODULE_ID, SETTINGS.HUD_FOR_PCS, {
    name: K("hudForPCs.name"),
    hint: K("hudForPCs.hint"),
    scope: "client", config: true, type: Boolean, default: true,
    onChange: enabled => Hooks.callAll("mistHudVisibility", "pc", enabled),
  });

  game.settings.register(MODULE_ID, SETTINGS.HUD_FOR_NPCS, {
    name: K("hudForNPCs.name"),
    hint: K("hudForNPCs.hint"),
    scope: "client", config: true, type: Boolean, default: true,
    onChange: enabled => Hooks.callAll("mistHudVisibility", "npc", enabled),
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

  // Idle HUDs (and the keyboard toggle) close instead of folding to their header
  game.settings.register(MODULE_ID, SETTINGS.AUTO_FOLD_CLOSE, {
    name: K("autoFoldClose.name"),
    hint: K("autoFoldClose.hint"),
    scope: "client", config: false, type: Boolean, default: false,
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
    scope: "client", config: false, type: Boolean, default: true,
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
    default: "cards",
    onChange: () => Hooks.callAll("mistHudCardSheetTotals"),
  });

  // ── World (GM, core list) ───────────────────────────────────────────────────

  // Which sheet players' characters and the GM's dangers open with: the
  // card sheet (with the themed skin), the system sheet with the themed skin
  // (the system's "External Style" Visual Style), or the system sheet as is.
  const sheetModeChoices = {
    [SHEET_MODES.CARDS]:  K("sheetMode.cards"),
    [SHEET_MODES.SKIN]:   K("sheetMode.skin"),
    [SHEET_MODES.SYSTEM]: K("sheetMode.system"),
  };
  for (const [kind, key] of Object.entries(SHEET_MODE_KEYS)) {
    game.settings.register(MODULE_ID, key, {
      name: K(`${key}.name`),
      hint: K(`${key}.hint`),
      scope: "world", config: true, type: String,
      choices: sheetModeChoices,
      default: SHEET_MODES.CARDS,
      onChange: async () => {
        Hooks.callAll("mistHudSheetMode", kind);
        applyExternalCSS(getActiveSystem());
        if (!isActiveGM() || syncingModes) return;
        if (externalStyleEnabled()) await enforceExternalStyle();
        // Skin no longer wanted: drop back to the system's own style, unless
        // the GM already picked another style by hand.
        else if (getVisualStyle() === "custom") await setVisualStyle("base");
      },
    });
  }

  game.settings.register(MODULE_ID, SETTINGS.ENABLE_STATUS_NOTIFICATIONS, {
    name: K("statusNotifications.name"),
    hint: K("statusNotifications.hint"),
    scope: "world", config: true, type: Boolean, default: true,
  });

  game.settings.register(MODULE_ID, SETTINGS.ENABLE_TAG_NOTIFICATIONS, {
    name: K("tagNotifications.name"),
    hint: K("tagNotifications.hint"),
    scope: "world", config: true, type: Boolean, default: true,
  });

  game.settings.register(MODULE_ID, SETTINGS.ENABLE_STATUS_TABS, {
    name: K("statusTabs.name"),
    hint: K("statusTabs.hint"),
    scope: "world", config: true, type: Boolean, default: true,
    onChange: () => ui.notifications.info(game.i18n.localize("MistHUD.notify.statusTabsChanged")),
  });

  game.settings.register(MODULE_ID, SETTINGS.NPC_ACCORDION_STATE, {
    name: K("npcAccordionState.name"),
    hint: K("npcAccordionState.hint"),
    scope: "world", config: true, type: String,
    choices: {
      allExpanded: K("npcAccordionState.allExpanded"),
      allClosed:   K("npcAccordionState.allClosed"),
    },
    default: "allClosed",
    onChange: async () => {
      ui.notifications.info(game.i18n.localize("MistHUD.notify.accordionRefresh"));
      const refresh = await foundry.applications.api.DialogV2.confirm({
        window:  { title: game.i18n.localize("MistHUD.dialog.refreshTitle") },
        content: `<p>${game.i18n.localize("MistHUD.dialog.refreshContent")}</p>`,
        rejectClose: false,
      });
      if (refresh) window.location.reload();
    },
  });

  game.settings.register(MODULE_ID, SETTINGS.DEBUG_MODE, {
    name: K("debugMode.name"),
    hint: K("debugMode.hint"),
    scope: "world", config: true, type: Boolean, default: false,
  });

  // ── Dice (client, core list) ────────────────────────────────────────────────

  // Dice So Nice: pick the dice set for the active system automatically
  game.settings.register(MODULE_ID, SETTINGS.AUTO_DICE_SET, {
    name: K("autoDiceSet.name"),
    hint: K("autoDiceSet.hint"),
    scope: "client", config: true, type: Boolean, default: true,
  });

  // Legends in the Mist: acorn die or the standard LitM die (only listed when LitM is active)
  game.settings.register(MODULE_ID, SETTINGS.LITM_DICE_TYPE, {
    name: K("litmDiceType.name"),
    hint: K("litmDiceType.hint"),
    scope: "client", config: true, type: String,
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

// Only show the Legends dice choice while Legends in the Mist is the active system.
Hooks.on("renderSettingsConfig", (app, html) => {
  if (getActiveSystem() === "legend") return;
  const root = html instanceof HTMLElement ? html : html[0];
  root?.querySelector(`[name="${MODULE_ID}.${SETTINGS.LITM_DICE_TYPE}"]`)
    ?.closest(".form-group")?.remove();
});

Hooks.once("ready", async () => {
  await detectActiveSystem();
  // Fallback: a Game System change reloads the world and may have left the
  // system on its own visual style.
  await enforceExternalStyle();
});

// Changing Game System runs the system's onChangeTo(), which writes
// baseSystem/system and then sets visualStyle to that system's own style.
// A visualStyle change right after a system change is that reset (undo it).
// Otherwise the sheet modes follow the GM's own Visual Style choice:
// External Style turns "system sheet only" into "themed skin" (supported
// systems only); any other style turns "themed skin" into "system sheet only"
// (the card sheets keep the skin).
let lastSystemChange = 0;
const SYSTEM_CHANGE_WINDOW_MS = 5000;

Hooks.on("updateSetting", async setting => {
  if (setting.key !== VISUAL_STYLE_KEY || !isActiveGM()) return;
  const isCustom = getVisualStyle() === "custom";
  const enabled  = externalStyleEnabled();

  // External Style picked by hand while both modes say "system sheet only":
  // they become "system sheet, themed skin".
  if (isCustom) {
    if (!enabled && hasExternalStyle(getActiveSystem())) await setSheetModes(SHEET_MODES.SYSTEM, SHEET_MODES.SKIN);
    return;
  }
  if (!enabled) return;
  if (Date.now() - lastSystemChange < SYSTEM_CHANGE_WINDOW_MS) {
    await enforceExternalStyle();
    return;
  }
  // Another style picked by hand: "themed skin" modes become "system sheet
  // only". The card sheets come with the skin, so while one mode still says
  // cards the skin is put back.
  await setSheetModes(SHEET_MODES.SKIN, SHEET_MODES.SYSTEM);
  if (externalStyleEnabled()) await enforceExternalStyle();
});

// Re-apply CSS and re-render HUDs when the system setting changes at runtime.
Hooks.on("updateSetting", async setting => {
  if (!["city-of-mist.system", "city-of-mist.baseSystem"].includes(setting.key)) return;
  lastSystemChange = Date.now();
  await detectActiveSystem();
  for (const app of foundry.applications.instances.values()) {
    if (app.constructor?.name === "PlayerHUD" && app.rendered) app.render({ force: true });
  }
});
