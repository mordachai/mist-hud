// constants.js — Module-wide constants

export const MODULE_ID = "mist-hud";

export const FLAG_KEYS = {
  // Which tags and statuses are on for the next roll (picks.js): { [item]: 1 | -1 }.
  PICKS:               "picks",
  SELECTED_TAGS:       "selected-tags",
  SELECTED_CREW_TAGS:  "selected-crew-tags",
  INVERTED_TAGS:       "inverted-tags",
  STATUS_STATES:       "status-states",
  RECEIVED_BONUSES:    "received-bonuses",
  NPC_INFLUENCE:       "npc-influence",
  IS_COLLAPSED:        "isCollapsed",
  // On a relationship tag item: id of the character the relationship is with.
  RELATIONSHIP_TARGET: "relationship-target",
  // Portrait framing (docs/portrait-framing-plan.md § 2.1): { src, x, y, z, previousImg }.
  PORTRAIT_FRAME:      "portrait-frame",
  // Token maker (docs/portrait-framing-plan.md § 3.3): { src, box: { x, y, size }, mask, ring, fit }.
  TOKEN_MAKER:         "token-maker",
  // On a threat: ids of the limits the GM shows to players (docs/scene-strip-plan.md § 4.3).
  SHOWN_LIMITS:        "shown-limits",
};

export const SETTINGS = {
  ROLL_IS_DYNAMITE:            "rollIsDynamite",
  NPC_ACCORDION_STATE:         "npcAccordionState",
  LAST_SELECTED_TAB:           "lastSelectedTab",
  ENABLE_STATUS_NOTIFICATIONS: "enableStatusNotifications",
  ENABLE_TAG_NOTIFICATIONS:    "enableTagNotifications",
  USE_TEXT_BUTTONS:            "useTextButtons",
  ENABLE_STATUS_TABS:          "enableStatusTabs",
  DEBUG_MODE:                  "debugMode",
  LAYOUT_MODE:                 "layoutMode",
  DOCK_SIDE:                   "dockSide",
  WIDE_LAYOUT:                 "wideLayout",
  AUTO_DICE_SET:               "autoDiceSet",
  LITM_DICE_TYPE:              "litmDiceType",
  PC_SHEET_MODE:               "pcSheetMode",
  NPC_SHEET_MODE:              "npcSheetMode",
  IMPORTED_STATUS_COLLECTION:  "importedStatusCollection",
  OPEN_ON_SELECT:              "openOnSelect",
  AUTO_FOLD_DELAY:             "autoFoldDelay",
  AUTO_FOLD_CLOSE:             "autoFoldClose",
  HUD_POSITIONS:               "hudPositions",
  CARD_SHEET_STATE:            "cardSheetState",
  CARD_SHEET_MOD_TOTAL:        "cardSheetModifierTotal",
  CARD_SHEET_TILT:             "cardSheetTilt",
  CARD_SHEET_PORTRAIT_MASK:    "cardSheetPortraitMask",
  CARD_SHEET_TEXT_BUTTONS:     "cardSheetTextButtons",
  CARD_SHEET_TAG_TINTS:        "cardSheetTagTints",
  CARD_SHEET_BAR_POSITION:     "cardSheetBarPosition",
  CARD_SHEET_LARGE:            "cardSheetLarge",
  HUD_FOR_PCS:                 "hudForPCs",
  HUD_FOR_NPCS:                "hudForNPCs",
  SCENE_TAGS_SOURCE:           "sceneTagsSource",
  TOKEN_TOOLTIP_SOURCE:        "tokenTooltipSource",
  SCENE_STRIP:                 "sceneStrip",
  SCENE_LIMITS:                "sceneLimits",
  // The strip's and the token card's text size: the GM's, and a player's own (strip-style.js).
  SCENE_TEXT_SIZE:             "sceneTextSize",
  SCENE_TEXT_SIZE_OWN:         "sceneTextSizeOwn",
  SCENE_UNDERLINE:             "sceneUnderline",
};

/**
 * Sheet modes (world settings PC_SHEET_MODE / NPC_SHEET_MODE):
 *  cards  — the module's card sheet is the default, with the themed skin;
 *  skin   — the system sheet, with the themed skin (External Style);
 *  system — the system sheet and the system's own style.
 */
export const SHEET_MODES = Object.freeze({ CARDS: "cards", SKIN: "skin", SYSTEM: "system" });

/**
 * Whose version is shown (world settings SCENE_TAGS_SOURCE and
 * TOKEN_TOOLTIP_SOURCE, docs/scene-strip-plan.md § 3).
 */
export const SOURCES = Object.freeze({ MIST_HUD: "mist-hud", SYSTEM: "system" });

/**
 * The system's own on / off setting for what shows beside a hovered token. It
 * counts for our token card too, and Scene Tags Settings writes it (user,
 * 2026-12-19): the one place where that is on or off.
 */
export const SYSTEM_TOOLTIP = "city-of-mist.tokenToolTip";

/** Whether the world shows anything beside a hovered token. On, if the system drops the setting. */
export function tokenTooltipOn() {
  try { return !!game.settings.get(...SYSTEM_TOOLTIP.split(".")); }
  catch { return true; }
}

/**
 * The system's own "Scene Tags" setting (sceneTagWindow), each user's own. The
 * scene strip follows it (user, 2026-12-19):
 *  full      — every combatant;
 *  omitEmpty — only combatants with a tag or status;
 *  none      — no strip.
 * The system reloads the page when it changes.
 */
export const SCENE_LISTS = Object.freeze({ FULL: "full", FILLED: "omitEmpty", NONE: "none" });

/** This user's choice. Full, the system's default, if the system drops the setting. */
export function sceneList() {
  try { return game.settings.get("city-of-mist", "sceneTagWindow"); }
  catch { return SCENE_LISTS.FULL; }
}

export const SOCKET_NAME = "module.mist-hud";

/**
 * Active City of Mist engine system. The system's own "system" setting flips to
 * "custom" when related settings (e.g. movesInclude) change, so fall back to the
 * base system in that case.
 */
export function getActiveSystem() {
  const sys = game.settings.get("city-of-mist", "system");
  if (sys !== "custom") return sys;
  return game.settings.get("city-of-mist", "baseSystem")
      ?? game.settings.get("city-of-mist", "movesInclude")
      ?? sys;
}

/**
 * The Hero Shot mask is chosen per game (user, 2026-11-26): one client
 * setting per system, `cardSheetPortraitMask-<system>`, each with its own
 * default until the user picks another mask for that game.
 */
export const PORTRAIT_MASK_DEFAULTS = {
  "city-of-mist": "jagged",
  otherscape:     "glitch",
  legend:         "dissolving",
};

/** The active game's Hero Shot mask setting key (City of Mist's for any other game). */
export function portraitMaskKey() {
  let sys;
  try { sys = getActiveSystem(); } catch { sys = null; }
  if (!(sys in PORTRAIT_MASK_DEFAULTS)) sys = "city-of-mist";
  return `${SETTINGS.CARD_SHEET_PORTRAIT_MASK}-${sys}`;
}
