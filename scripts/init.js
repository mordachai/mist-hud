// init.js — Centralised hook registrations for mist-hud
//
// All Hooks.on / Hooks.once calls live here.
// Other files export classes/functions; this file wires them to Foundry events.

import { MODULE_ID, SETTINGS, SHEET_MODES, SOCKET_NAME, SYSTEM_TOOLTIP, getActiveSystem } from "./constants.js";
import { sheetMode, styleSystemSheet } from "./settings.js";
import { playerHudRegistry, openHud, toggleHud, sys, systemReady, applyWideLayoutAll } from "./player-hud.js";
import { NpcHUD } from "./npc-hud.js";
import { getSelectionDirection, hudKey } from "./hud-state.js";
import { dropBurned, installPicks, onlyPicks, onPicksUpdate } from "./picks.js";
import { BonusManager }              from "./bonus-manager.js";
import { StatusScreen }              from "./status-screen.js";
import { openNPCInfluenceManager }   from "./npc-influence.js";
import { TokenStatusNotification, TokenTagNotification } from "./notifications.js";
import { MistCardSheet, CARD_SHEET_TEMPLATES, refreshCardSheets, refreshCardSheetsOnDBLoad, refreshCardSheetsForOwner, refreshCardSheetTotals, refreshCardSheetLook } from "./card-sheet/card-sheet.js";
import { MistCrewCardSheet } from "./card-sheet/crew-card-sheet.js";
import { MistNpcCardSheet, NPC_CARD_TEMPLATES, refreshNpcCardSelection, refreshNpcCardsForTemplate } from "./npc-card/npc-card-sheet.js";
import { refreshDeckWindow } from "./card-sheet/tags-deck.js";
import { bindCanvasRelay } from "./drop-relay.js";
import { refreshCharacterNotes, refreshNotesForItem } from "./card-sheet/notes.js";
import { installOverrides, stripAvailable } from "./scene-strip/system-override.js";
import { refreshSceneStrip, setStripShown, stripShown, syncSceneTagsSource, toggleStrip } from "./scene-strip/scene-strip.js";
import { applyLook } from "./scene-strip/strip-style.js";
import { forgetToken, hoverToken, refreshTokenCard, syncTokenTooltipSource } from "./scene-strip/token-card.js";
import "./move-terms.js"; // Otherscape / Legend names for the threat sheet's GM moves

// ── Initial load guard ────────────────────────────────────────────────────────
// Prevents HUDs from opening during the brief "game loading" window.
let _gameJustLoaded = true;

// The system loads its themebooks after "ready": a HUD drawn before then logs
// "Can't find themebook" for every theme.
const _themebooksLoaded = new Promise(resolve => Hooks.once("cityDBLoaded", resolve));

// ── ready ─────────────────────────────────────────────────────────────────────
Hooks.once("ready", () => {
  BonusManager.init();
  TokenStatusNotification.preloadFonts();

  // Expose global helpers for macros / scene-control buttons
  globalThis.openStatusScreen         = () => StatusScreen.open();
  globalThis.openNPCInfluenceManager  = openNPCInfluenceManager;

  // Clear the load guard after a short delay, then show the player's own
  // character HUD (it follows the player; see "openOnSelect") once the
  // themebooks are in.
  setTimeout(async () => {
    _gameJustLoaded = false;
    await _themebooksLoaded;
    const own = game.user.character;
    if (!game.user.isGM && own?.type === "character" && own.isOwner && _openOnSelect("pc")) openHud(own);
  }, 2000);

  // Drops relayed to the GM (see "Drag-and-drop" below)
  game.socket.on(SOCKET_NAME, data => {
    if (data?.type === "dropAction" && _dropHandlers[data.action]) {
      _dropHandlers[data.action](data);
    }
  });
});

// ── Opening the HUDs ──────────────────────────────────────────────────────────
// HUDs stay open until closed by hand (several at once, each where it was left).
// They open from: selecting a token (per-user setting), the token's right-click
// menu, the sheet header, or the keyboard shortcut.

/** Whether this user shows HUDs of this kind ("pc" / "npc"; client settings,
 *  fixes phase 5). Off: no HUD of that kind opens by itself. */
function _hudEnabled(kind) {
  if (kind === "pc")  return game.settings.get(MODULE_ID, SETTINGS.HUD_FOR_PCS) !== false;
  if (kind === "npc") return game.settings.get(MODULE_ID, SETTINGS.HUD_FOR_NPCS) !== false;
  return false;
}

/** "openOnSelect": auto = players yes, GM no; and the HUD kind must be shown. */
function _openOnSelect(kind) {
  if (!_hudEnabled(kind)) return false;
  const mode = game.settings.get(MODULE_ID, SETTINGS.OPEN_ON_SELECT);
  if (mode === "always") return true;
  if (mode === "never")  return false;
  return !game.user.isGM;
}

/** Which HUD this user may open for an actor: "pc", "npc" or null. */
function _hudKind(actor) {
  if (actor?.type === "character" && actor.isOwner) return "pc";
  if (actor?.type === "threat" && game.user.isGM) return "npc";
  return null;
}

/** Open the HUD of a token, or of an actor that has no token on the scene. */
function _openHudFor(actor, token = null) {
  const kind = _hudKind(actor);
  if (kind === "pc")  return openHud(actor);
  if (kind === "npc") return NpcHUD.openForToken(token, actor);
  return null;
}

Hooks.on("controlToken", (token, controlled) => {
  if (_gameJustLoaded || !controlled) return;
  // Only when exactly one token is selected (not while box-selecting a group)
  if (canvas.tokens.controlled.length !== 1) return;
  if (!_openOnSelect(_hudKind(token.actor))) return;
  _openHudFor(token.actor, token);
});

// The card sheet's "HUD" header button (it closes the sheet first).
Hooks.on("mistHudOpenHud", (actor, token) => _openHudFor(actor, token ?? actor?.getActiveTokens?.()[0] ?? null));

// Token right-click menu: "Mist HUD" button
Hooks.on("renderTokenHUD", (app, html) => {
  const token = app.object;
  if (!_hudKind(token?.actor)) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  const col  = root?.querySelector(".col.left");
  if (!col || col.querySelector(".mh-open-hud")) return;

  const label = game.i18n.localize("MistHUD.hud.openHud");
  const btn = document.createElement("button");
  btn.type      = "button";
  btn.className = "control-icon mh-open-hud";
  btn.dataset.tooltip = label;
  btn.setAttribute("aria-label", label);
  btn.innerHTML = '<i class="fa-solid fa-square-user" inert></i>';
  btn.addEventListener("click", ev => {
    ev.preventDefault();
    ev.stopPropagation();
    _openHudFor(token.actor, token);
    app.close();
  });
  col.append(btn);
});

// Sheet header: "HUD" button, closes the sheet and shows the HUD (the HUD's
// header has the matching "open sheet" button). City of Mist sheets are AppV1.
Hooks.on("getActorSheetHeaderButtons", (app, buttons) => {
  const actor = app.actor;
  if (!_hudKind(actor)) return;
  buttons.unshift({
    label:   "MistHUD.hud.openHudShort",
    tooltip: game.i18n.localize("MistHUD.hud.openHud"),
    class:   "mh-open-hud",
    icon:    "fa-solid fa-square-user",
    onclick: async () => {
      const token = app.token?.object ?? actor.getActiveTokens()[0] ?? null;
      await app.close();
      _openHudFor(actor, token);
    },
  });
});

// Core adds "Sheet" / "Token" after the hook above runs, so the HUD button
// would sit right of them: move it to the left of "Sheet".
Hooks.on("renderActorSheet", (app) => {
  styleSystemSheet(app);
  const header = app.element?.[0]?.querySelector(".window-header");
  const hud    = header?.querySelector(".header-button.mh-open-hud");
  const sheet  = header?.querySelector(".header-button.configure-sheet");
  if (hud && sheet && hud.nextElementSibling !== sheet) sheet.before(hud);
});

// Tags, statuses, themes, moves and the other system Item sheets have their
// own rules in the external stylesheet. They need the same explicit scope as
// actor sheets; the system's former global `style-custom` class supplied it
// implicitly, which hid this omission.
Hooks.on("renderItemSheet", app => {
  styleSystemSheet(app);
  keepTagParent(app);
});

// Works around a city-of-mist bug (reported upstream, 2026-12-05): the tag
// dialog's "Subtag of" list offers top-level tags only, so a weakness the
// system put under a subtag ("add weakness" on that subtag) shows "-", and
// saving the dialog clears its parent. Keep the tag's current parent in the
// list, selected, and take the tag out of its own list.
function keepTagParent(app) {
  const tag = app.document ?? app.item;
  if (!tag?.parent || (tag.type !== "tag" && tag.system?.type !== "tag")) return;
  const select = app.element?.[0]?.querySelector('select[name="system.parentId"]');
  if (!select) return;
  for (const o of [...select.options]) if (o.value === tag.id) o.remove();
  const parentId = tag.system?.parentId;
  const parentTag = parentId ? tag.parent.items.get(parentId) : null;
  if (!parentTag) return;
  if (![...select.options].some(o => o.value === parentId)) select.add(new Option(parentTag.name, parentId));
  select.value = parentId;
}

// Keyboard shortcut: the selected token's HUD, else the player's own character.
// Folds the HUD when it is already showing.
Hooks.once("init", () => {
  game.keybindings.register(MODULE_ID, "toggleHud", {
    name:     "MistHUD.keybindings.toggleHud.name",
    hint:     "MistHUD.keybindings.toggleHud.hint",
    editable: [{ key: "KeyH" }],
    onDown: () => {
      const token = canvas.tokens?.controlled?.[0];
      const actor = token?.actor ?? game.user.character;
      const kind  = _hudKind(actor);
      if (kind === "pc") toggleHud(actor);
      else if (kind === "npc") NpcHUD.toggleForToken(token ?? null, actor);
      else return false;
      return true;
    },
  });
});

// ── CityDB readiness — re-render HUDs once moves are loaded ──────────────────
// CityDB.movesList may not be populated when the HUD first renders.
// These hooks fire after the system finishes loading its compendium packs.
function _rerenderAllHUDs() {
  for (const hud of playerHudRegistry.values()) {
    if (hud.rendered) hud.render({ force: true });
  }
}
Hooks.once("cityDBLoaded", _rerenderAllHUDs);
Hooks.once("movesLoaded",  _rerenderAllHUDs);
// HUD Settings (fixes phase 5): text move buttons re-render the HUDs, the
// wide layout is applied in place.
Hooks.on("mistHudTextButtons", _rerenderAllHUDs);
Hooks.on("mistHudWideLayout",  applyWideLayoutAll);

// ── Picked tags and statuses (picks.js) ──────────────────────────────────────
// Kept on the actors and shared by every client, with the system's selection
// reading and writing them. "TagOrStatusSelectChange" announces every change,
// this user's or another's.
Hooks.once("init", installPicks);
Hooks.on("updateActor", (actor, change) => onPicksUpdate(actor, change.flags));

function _refreshHudPicks() {
  for (const hud of playerHudRegistry.values()) {
    if (hud.rendered) hud.refreshPicks();
  }
}
Hooks.on("TagOrStatusSelected",     _refreshHudPicks);
Hooks.on("TagOrStatusSelectChange", _refreshHudPicks);

// What else changes which picks count, or by how much.
Hooks.on("canvasReady", _refreshHudPicks);
Hooks.on("deleteToken", _refreshHudPicks);
Hooks.on("updateToken", (_token, change) => { if ("hidden" in change) _refreshHudPicks(); });
Hooks.on("updateItem", (item, _change, _options, userId) => {
  if (item.type !== "tag" && item.type !== "status") return;
  if (userId === game.user.id) dropBurned(item);
  if (getSelectionDirection(item)) Hooks.callAll("TagOrStatusSelectChange");
});

// ── Card sheet (docs/card-sheet-plan.md) ─────────────────────────────────────
// The card sheets for characters and for threats (docs/npc-card-plan.md),
// and for crews (user, 2026-11-29: the characters' treatment; they follow
// the characters' mode, `mode: "pc"`). They are the default sheet while
// that kind's sheet mode (world settings pcSheetMode / npcSheetMode) is
// "cards"; otherwise the system sheet is. The mode and the core's Default
// Sheets for that type are kept in step (below); one actor's own Sheet
// choice still wins.
const CARD_SHEETS = {
  pc:   { type: "character", cls: MistCardSheet,     label: "MistHUD.cardSheet.label" },
  npc:  { type: "threat",    cls: MistNpcCardSheet,  label: "MistHUD.npcCard.label" },
  crew: { type: "crew",      cls: MistCrewCardSheet, label: "MistHUD.cardSheet.crewLabel", mode: "pc" },
};
/** The sheet mode (settings.js sheetMode: "pc" or "npc") a kind follows. */
const modeOf = kind => CARD_SHEETS[kind].mode ?? kind;
/** The sheet each type had as its default before ours registered (the system's). */
const systemDefaultSheet = {};

Hooks.once("init", () => {
  const Actors = foundry.documents.collections.Actors;
  for (const [kind, { type, cls, label }] of Object.entries(CARD_SHEETS)) {
    systemDefaultSheet[type] = Object.values(CONFIG.Actor.sheetClasses[type] ?? {}).find(s => s.default)?.id;
    Actors.registerSheet(MODULE_ID, cls, {
      types: [type], label,
      makeDefault: sheetMode(modeOf(kind)) === SHEET_MODES.CARDS,
    });
  }
  foundry.applications.handlebars.loadTemplates(CARD_SHEET_TEMPLATES);
  foundry.applications.handlebars.loadTemplates(NPC_CARD_TEMPLATES);
});

const cardSheetId = kind => `${MODULE_ID}.${CARD_SHEETS[kind].cls.name}`;

/** The sheet a type's default should be under its sheet mode. */
function wantedDefaultSheet(kind) {
  const { type } = CARD_SHEETS[kind];
  if (sheetMode(modeOf(kind)) === SHEET_MODES.CARDS) return cardSheetId(kind);
  const sheets = CONFIG.Actor.sheetClasses[type] ?? {};
  return sheets[systemDefaultSheet[type]] ? systemDefaultSheet[type]
    : Object.keys(sheets).find(id => id !== cardSheetId(kind));
}

// A sheet mode ("pc" or "npc") changed: the active GM writes the default of
// every type that follows it into the core's Default Sheets
// (core.sheetClasses), in one write, so the core moves it on every client
// and closes the open sheets, as when it is picked in the core config.
let syncingSheetDefaults = false;
let pendingSheetDefaults = Promise.resolve();
async function syncSheetDefaults(mode) {
  if (game.user !== game.users.activeGM) return;
  const current = game.settings.get("core", "sheetClasses") ?? {};
  const next = foundry.utils.deepClone(current);
  let changed = false;
  for (const kind of Object.keys(CARD_SHEETS).filter(k => modeOf(k) === mode)) {
    const { type } = CARD_SHEETS[kind];
    const wanted = wantedDefaultSheet(kind);
    if (!wanted || current.Actor?.[type] === wanted) continue;
    (next.Actor ??= {})[type] = wanted;
    changed = true;
  }
  if (!changed) return;
  syncingSheetDefaults = true;
  try { await game.settings.set("core", "sheetClasses", next); }
  finally { syncingSheetDefaults = false; }
}

Hooks.on("mistHudSheetMode", mode => {
  pendingSheetDefaults = pendingSheetDefaults.then(() => syncSheetDefaults(mode))
    .catch(error => console.error("mist-hud | Could not sync default sheets", error));
});

// The other way: a default picked in the core config moves the mode (the
// card sheet → "cards"; another sheet while "cards" → "themed skin", which
// keeps the look). Crews follow the characters' mode and don't move it.
Hooks.on("updateSetting", async setting => {
  if (syncingSheetDefaults || setting.key !== "core.sheetClasses" || game.user !== game.users.activeGM) return;
  const defaults = game.settings.get("core", "sheetClasses")?.Actor ?? {};
  for (const [kind, { type }] of Object.entries(CARD_SHEETS)) {
    if (modeOf(kind) !== kind) continue;
    const picked = defaults[type];
    if (!picked) continue;
    const key = kind === "pc" ? SETTINGS.PC_SHEET_MODE : SETTINGS.NPC_SHEET_MODE;
    const mode = sheetMode(kind);
    if (picked === cardSheetId(kind) && mode !== SHEET_MODES.CARDS) await game.settings.set(MODULE_ID, key, SHEET_MODES.CARDS);
    else if (picked !== cardSheetId(kind) && mode === SHEET_MODES.CARDS) await game.settings.set(MODULE_ID, key, SHEET_MODES.SYSTEM);
  }
});

// Ready: a core default left over from before the modes (or set while the
// module was off) is brought in line with the mode.
Hooks.once("ready", () => {
  for (const mode of new Set(Object.keys(CARD_SHEETS).map(modeOf))) Hooks.callAll("mistHudSheetMode", mode);
});

// It shows the system's selection, so it follows it.
Hooks.on("TagOrStatusSelected",     refreshCardSheets);
Hooks.on("TagOrStatusSelectChange", refreshCardSheets);
// The system loads its themebooks and moves after "ready"; a sheet open by
// then has neither yet.
Hooks.on("cityDBLoaded", refreshCardSheetsOnDBLoad);
// Layer 2 shows every crew and extra theme; the system only refreshes a
// character's sheet for the active ones.
Hooks.on("updateActor", actor => refreshCardSheetsForOwner(actor));
for (const hook of ["createItem", "updateItem", "deleteItem"]) {
  Hooks.on(hook, item => refreshCardSheetsForOwner(item.parent));
}
// The NPC card shows the system's selection (chip states, influence) and the
// moves, limits and starting tags of the danger templates its NPC uses.
Hooks.on("TagOrStatusSelected",     refreshNpcCardSelection);
Hooks.on("TagOrStatusSelectChange", refreshNpcCardSelection);
Hooks.on("updateActor", actor => refreshNpcCardsForTemplate(actor));
for (const hook of ["createItem", "updateItem", "deleteItem"]) {
  Hooks.on(hook, item => refreshNpcCardsForTemplate(item.parent));
}
// The detached tags-deck window is not the actor's sheet: it follows the
// actor's items (statuses, story tags, juice, clues) and its lock itself.
Hooks.on("updateActor", actor => refreshDeckWindow(actor));
// The card sheet's notes window (Description, MC Notes) follows its actor.
Hooks.on("updateActor", (actor, change) => refreshCharacterNotes(actor, change));
for (const hook of ["createItem", "updateItem", "deleteItem"]) {
  Hooks.on(hook, item => refreshNotesForItem(item));
}
for (const hook of ["createItem", "updateItem", "deleteItem"]) {
  Hooks.on(hook, item => refreshDeckWindow(item.parent));
}
// The roll modifier total by the move bar, and its text move buttons (client
// settings): the move bar re-renders.
Hooks.on("mistHudCardSheetTotals", refreshCardSheetTotals);
Hooks.on("mistHudCardSheetMoves",  refreshCardSheetTotals);
// The card tilt, the Hero Shot mask and the tag line experiments (client settings).
Hooks.on("mistHudCardSheetLook", refreshCardSheetLook);

// ── Scene strip (docs/scene-strip-plan.md) ───────────────────────────────────
// It replaces the system's Scene Tags window while the world setting
// sceneTagsSource says so; the switch is live, on every client.
Hooks.once("init", () => installOverrides({ toggleStrip }));
Hooks.once("ready", () => {
  applyLook();
  void syncSceneTagsSource();
});
Hooks.on("mistHudSceneTagsSource", syncSceneTagsSource);

// The token card does the same for the system's token tooltip
// (tokenTooltipSource). Hovering also highlights the token's row on the strip.
Hooks.on("mistHudTokenTooltipSource", syncTokenTooltipSource);
for (const hook of ["createSetting", "updateSetting"]) {
  Hooks.on(hook, ({ key }) => { if (key === SYSTEM_TOOLTIP) syncTokenTooltipSource(); });
}
Hooks.on("hoverToken", hoverToken);
Hooks.on("deleteToken", token => forgetToken(token));
Hooks.on("canvasTearDown", () => forgetToken());

// Everything the strip and the card show, or the strip picks its rows by.
const refreshStripAndCard = () => {
  refreshSceneStrip();
  refreshTokenCard();
};
// The limits, the text size or the underline changed (Scene Tags Settings).
Hooks.on("mistHudSceneTagsLook", () => {
  applyLook();
  refreshStripAndCard();
});
for (const hook of [
  "TagOrStatusSelected", "TagOrStatusSelectChange", "updateSceneTags", "canvasReady",
  "createActor", "updateActor", "deleteActor", "createItem", "updateItem", "deleteItem",
  "createToken", "deleteToken", "createCombat", "updateCombat", "deleteCombat",
  "createCombatant", "updateCombatant", "deleteCombatant",
]) {
  Hooks.on(hook, refreshStripAndCard);
}
// The strip's total is the selected character's, or the user's own one's.
Hooks.on("controlToken", refreshSceneStrip);
Hooks.on("updateUser", (user, change) => { if (user.isSelf && "character" in change) refreshSceneStrip(); });
// Not for a token that only moved.
const STRIP_TOKEN_KEYS = ["name", "displayName", "hidden", "actorId", "actorLink", "delta"];
Hooks.on("updateToken", (_token, change) => {
  if (STRIP_TOKEN_KEYS.some(key => key in change)) refreshStripAndCard();
});

// ── External Style: Scene Tags window fits its content ───────────────────────
// The system opens it at a fixed 400×500. Under our External Style it opens
// 300px wide and its height follows what it holds (V1 "auto" height refits on
// every re-render, up to the screen height; past that the list scrolls).
Hooks.on("renderStoryTagWindow", (app) => {
  if (app._mhFitted || !document.querySelector("link[data-mh-external]")) return;
  app._mhFitted = true;
  app.options.width  = 300;
  app.options.height = "auto";
  app.setPosition({ width: 300, height: "auto" });
});

// ── Roll cards: tag the message with its outcome ─────────────────────────────
// city-roll.hbs has no result class, so the card gets one here:
// mh-roll-failure | mh-roll-partial | mh-roll-success | mh-roll-dynamite
// (dynamite also gets mh-roll-success). The system's own getRollStatus decides,
// so caps, grit mode and auto fail/success match the move text. Re-runs when
// the message updates (edit roll, strike out a modifier).
const ROLL_OUTCOME_CLASSES = ["mh-roll-failure", "mh-roll-partial", "mh-roll-success", "mh-roll-dynamite"];

// Each modifier row gets its kind and sign, which the template doesn't
// print as classes, so the External Style CSS can colour it:
// mh-mod-tag | mh-mod-status | mh-mod-other; a tag also gets its kind,
// mh-mod-story | mh-mod-weakness | mh-mod-theme (power and the other theme
// tags), as the roll window's chips show it; plus mh-mod-negative when it
// counts against the roll.
const MODIFIER_CLASS = /^mh-mod-/;

function markModifiers(roll, html) {
  const mods = roll.options?.modifiers ?? [];
  for (const li of html.querySelectorAll(".city-roll .roll-modifiers li[data-modifier-id]")) {
    const mod = mods.find(m => String(m.id) === li.dataset.modifierId);
    li.classList.remove(...[...li.classList].filter(c => MODIFIER_CLASS.test(c)));
    if (!mod) continue;
    const kind = ["tag", "status"].includes(mod.type) ? mod.type : "other";
    li.classList.add(`mh-mod-${kind}`);
    if (kind === "tag") {
      const sub = ["story", "weakness"].includes(mod.subtype) ? mod.subtype : "theme";
      li.classList.add(`mh-mod-${sub}`);
    }
    if (Number(mod.amount) < 0) li.classList.add("mh-mod-negative");
  }
}

Hooks.on("renderChatMessageHTML", async (message, html) => {
  const roll = message.rolls?.[0];
  if (!roll?.options?.moveId || roll.options.noRoll) return;
  if (!html.querySelector?.(".city-roll")) return;
  // Moves with no outcome text (Quick Outcome…) still render a blank
  // .move-text; CSS can't match whitespace-only, so mark it for hiding
  const moveText = html.querySelector(".city-roll .move-text");
  moveText?.classList.toggle("mh-empty", !moveText.textContent.trim() && !moveText.children.length);
  markModifiers(roll, html);
  await systemReady;
  const CityRoll = sys.CityRoll;
  if (!CityRoll) return;
  let status;
  try {
    const { total } = CityRoll.getTotal(roll);
    status = CityRoll.getRollStatus(roll, total, roll.options);
  } catch (e) {
    console.warn("Mist HUD | Could not read roll outcome:", e);
    return;
  }
  const outcome = String(status).toLowerCase();
  html.classList.remove(...ROLL_OUTCOME_CLASSES);
  if (outcome === "dynamite") html.classList.add("mh-roll-dynamite", "mh-roll-success");
  else if (ROLL_OUTCOME_CLASSES.includes(`mh-roll-${outcome}`)) html.classList.add(`mh-roll-${outcome}`);
});

// Threat sheets open at the system's fixed 1070px (clamped to the screen),
// even when the moves take half of it. On the first render, fit the window
// to its content instead (still clamped to the screen; later re-renders and
// the user's own resizing keep their size).
Hooks.on("renderCityThreatSheet", (app) => {
  if (app._mhFitted) return;
  app._mhFitted = true;
  requestAnimationFrame(() => {
    if (app.rendered && !app._minimized) app.setPosition({ height: "auto" });
  });
});

// City of Mist External Style: the PC sheet's Juice and Clues tabs draw each
// juice and clue as the core book's Tracking Card, turned landscape (Help /
// Hurt stay plain notes). The templates print the amount inside the name
// ("(2) name"), so mark the card with its kind and amount, take the "(N)" out
// of the name, add the card's band (its kind icon) and numbered strip, and run
// name, source and method together as one line: "Name // Source - Method".
// Only while our CoM External Style sheet is loaded.
const TRACK_KINDS = {
  clue:  ["fa-magnifying-glass", "CityOfMist.terms.clue"],
  juice: ["fa-bolt",             "CityOfMist.terms.juice"],
};
const TRACK_CELLS = 6;

function decorateTrackingCards(app, root) {
  if (getActiveSystem() !== "city-of-mist") return;
  if (!document.querySelector("link[data-mh-external]")) return;
  styleSystemSheet(app);
  const frame = app.element?.[0] ?? app.element;
  if (!frame?.classList?.contains("mh-themed-sheet")) return;
  const actor = app.actor ?? app.document;
  const blocks = root.querySelectorAll(
    "#juice-section section.juice-data-block, .clues-section section:is(.clue-data-block, .cluejournal-data-block)"
  );
  for (const block of blocks) {
    if (block.classList.contains("mh-track-card")) continue;
    const journal = block.classList.contains("cluejournal-data-block");
    const item    = journal ? null : actor?.items?.get(block.dataset.juiceId ?? block.dataset.clueId);
    const kind    = block.classList.contains("juice-data-block") ? "juice" : "clue";
    const [icon, label] = TRACK_KINDS[kind];
    block.classList.add("mh-track-card", `mh-track-${kind}`);

    const band = document.createElement("header");
    band.className = "mh-track-band";
    const title = document.createElement("span");
    title.className = "mh-track-title";
    title.textContent = game.i18n.localize("MistHUD.sheet.trackingCard");
    const mark = document.createElement("i");
    mark.className = `mh-track-icon fa-solid ${icon}`;
    mark.title = game.i18n.localize(label);
    band.append(title, mark);
    block.prepend(band);

    // Kind word where the book's card prints "TAG"
    const stamp = document.createElement("span");
    stamp.className = "mh-track-stamp";
    stamp.textContent = game.i18n.localize(label);

    if (journal) {
      block.querySelector(".question")?.before(stamp);
      continue;
    }

    const amount = Math.max(0, Number(item?.system?.amount) || 0);
    block.dataset.mhAmount = amount;
    const strip = document.createElement("div");
    strip.className = "mh-track-strip";
    for (let n = 1; n <= Math.max(TRACK_CELLS, amount); n++) {
      const cell = document.createElement("span");
      cell.className = `mh-track-cell${n === amount ? " mh-marked" : ""}`;
      cell.textContent = n;
      strip.append(cell);
    }
    band.after(strip);

    const name = block.querySelector(".card-name");
    if (!name) continue;
    const first = [...name.childNodes].find(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    if (first) first.textContent = first.textContent.replace(/^\s*\(\d+\)\s*/, "");
    name.before(stamp);

    // One line: Name // Source - Method (empty parts and their divider left out)
    const line = document.createElement("span");
    line.className = "mh-track-line";
    name.before(line);
    line.append(name);
    const parts = [...block.querySelectorAll(":scope > :is(.juice-source, .clue-source, .juice-method, .clue-method)")];
    let divider = "//";
    for (const part of parts) {
      const labelText = part.querySelector("b")?.textContent ?? "";
      if (!part.textContent.replace(labelText, "").trim()) {
        part.classList.add("mh-track-blank");
        continue;
      }
      const sep = document.createElement("span");
      sep.className = "mh-track-sep";
      sep.textContent = ` ${divider} `;
      line.append(sep, part);
      divider = "-";
    }
  }
}

Hooks.on("renderCityCharacterSheet", (app, html) => {
  decorateTrackingCards(app, html instanceof HTMLElement ? html : html[0]);
});

// ── Actor / Item reactivity ───────────────────────────────────────────────────
function _rerenderForActor(actor) {
  if (!actor) return;
  const direct = playerHudRegistry.get(hudKey(actor));
  if (direct) direct.render({ force: true });
  // A world actor's data (received bonuses…) also feeds the HUDs of its unlinked tokens
  if (!actor.isToken) {
    for (const hud of playerHudRegistry.values()) {
      if (hud !== direct && hud.actor?.id === actor.id) hud.render({ force: true });
    }
  }
}

Hooks.on("updateActor", (actor, change) => { if (!onlyPicks(change)) _rerenderForActor(actor); });

Hooks.on("createItem", (item) => {
  if (item.isEmbedded) _rerenderForActor(item.parent);
});

Hooks.on("updateItem", (item) => {
  if (item.isEmbedded) _rerenderForActor(item.parent);
});

Hooks.on("deleteItem", (item) => {
  if (item.isEmbedded) _rerenderForActor(item.parent);
});

// ── Scene control buttons ─────────────────────────────────────────────────────
Hooks.on("getSceneControlButtons", controls => {
  const tokenControls = controls["tokens"];
  if (!tokenControls) return;

  tokenControls.tools["statusScreen"] = {
    name:    "statusScreen",
    title:   "MistHUD.window.statusScreen",
    icon:    "fa-solid fa-list",
    button:  true,
    visible: true,
    onChange: () => StatusScreen.open(),
  };

  if (stripAvailable()) {
    tokenControls.tools["sceneStrip"] = {
      name:    "sceneStrip",
      title:   "MistHUD.sceneStrip.title",
      icon:    "fa-solid fa-tags",
      toggle:  true,
      active:  stripShown(),
      visible: true,
      onChange: (_event, active) => setStripShown(active),
    };
  }

  if (game.user.isGM) {
    tokenControls.tools["npcInfluenceManager"] = {
      name:    "npcInfluenceManager",
      title:   "MistHUD.window.influenceViewer",
      icon:    "fa-solid fa-skull",
      button:  true,
      visible: true,
      onChange: () => openNPCInfluenceManager(),
    };
  }
});

// ── Drag-and-drop: status / story-tag onto tokens ─────────────────────────────
// System draggables (deck cards, chat statuses and tags) dropped on a token
// this user does not own: relayed to a GM (drop-relay.js).
Hooks.on("canvasReady", () => bindCanvasRelay());

// Players may drop a status or story tag on a token they do not own. Creating
// the item needs permission on that actor, so those drops are relayed to a GM
// over the module socket (same idea as the help/hurt "bonusAction" handlers).

const _clampText = (v, fallback) => String(v ?? fallback).slice(0, 200) || fallback;

function _statusItemData(drop) {
  const tier = Math.min(Math.max(Math.trunc(Number(drop.tier)) || 1, 1), 10);
  return {
    name: _clampText(drop.name, "Unnamed Status"), type: "status",
    img: "icons/svg/item-bag.svg",
    system: {
      pips: 0, tier, description: "", locked: false,
      version: "1", free_content: false, hidden: false,
      temporary: !!drop.temporary, permanent: !!drop.permanent,
      sceneId: null, showcased: false, specialType: "",
    },
  };
}

function _storyTagItemData(drop) {
  const isInverted = !!drop.isInverted;
  return {
    name: _clampText(drop.name, "Unnamed Tag"), type: "tag",
    img: "icons/svg/item-bag.svg",
    system: {
      description: "", subtype: "story",
      isInverted, inverted: isInverted,
      temporary: !!drop.temporary, permanent: !!drop.permanent,
      locked: false, version: "1", free_content: false,
      hidden: false, burn_state: 0, burned: false, specialType: "",
    },
  };
}

/** Create the dropped item on `actor`. Runs on the dropper (owner) or on a GM (relay). */
async function _createDroppedItem(actor, kind, drop) {
  if (kind === "status") {
    const [item] = await actor.createEmbeddedDocuments("Item", [_statusItemData(drop)]);
    return item;
  }
  // Like the system's createStoryTag(name, true): no second story tag of the same name.
  const data = _storyTagItemData(drop);
  const same = actor.items.find(i => i.type === "tag" && i.system?.subtype === "story" && i.name === data.name);
  if (same) return same;
  const [item] = await actor.createEmbeddedDocuments("Item", [data]);
  return item;
}

const _dropHandlers = {
  createDroppedItem: async data => {
    // Only the active GM handles it, so exactly one client creates the item
    if (!game.user.isGM || game.user.id !== game.users.activeGM?.id) return;
    try {
      if (!["status", "story-tag"].includes(data.kind)) return;
      // A token (canvas drops) or an actor (drop-relay.js: deck cards and
      // system draggables dropped on a HUD, sheet or token the sender does not own).
      const doc = await fromUuid(String(data.tokenUuid ?? data.actorUuid));
      const actor = doc instanceof Actor ? doc : doc?.actor;
      if (!actor) return;
      await _createDroppedItem(actor, data.kind, data.drop ?? {});
    } catch (e) {
      console.error("Mist HUD | Error creating relayed drop:", e);
    }
  },
};

Hooks.on("dropCanvasData", async (_canvas, dropData) => {
  if (!["status", "story-tag"].includes(dropData.type)) return;
  const { x, y } = dropData;
  const token = canvas.tokens.placeables.find(t => t.bounds?.contains(x, y));
  if (!token?.actor) return;
  const actor = token.actor;
  const kind  = dropData.type;

  try {
    if (actor.isOwner) {
      await _createDroppedItem(actor, kind, dropData);
    } else if (game.users.activeGM) {
      game.socket.emit(SOCKET_NAME, {
        type: "dropAction", action: "createDroppedItem",
        kind, tokenUuid: token.document.uuid,
        drop: {
          name: dropData.name, tier: dropData.tier, isInverted: dropData.isInverted,
          temporary: dropData.temporary, permanent: dropData.permanent, cssClass: dropData.cssClass,
        },
      });
    } else {
      ui.notifications.warn(game.i18n.localize("MistHUD.notify.noGMForDrop"));
      return;
    }
  } catch (e) {
    console.error(`Mist HUD | Error creating dropped ${kind}:`, e);
    return;
  }

  // The scrolling notification is local to the dropper, so show it here in both cases
  if (kind === "status") {
    TokenStatusNotification.show(token, _clampText(dropData.name, "Unnamed Status"),
      Math.min(Math.max(Math.trunc(Number(dropData.tier)) || 1, 1), 10));
  } else {
    TokenTagNotification.show(token, _clampText(dropData.name, "Unnamed Tag"),
      !!dropData.isInverted, dropData.cssClass ?? "");
  }
});
