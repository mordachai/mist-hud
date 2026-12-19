// player-hud.js — Player HUD (ApplicationV2 rewrite of mist-hud.js)
//
// Responsibilities:
//   1. Display actor data (themes, tags, statuses, improvements)
//   2. Manage tag/status selection in-memory via HUDState
//   3. Trigger system API calls (CityRoll, actor mutations, dialogs)
//
// The system (CityRoll.execRoll) handles all rolling, power calc, post-roll.

import { MODULE_ID, SETTINGS, FLAG_KEYS, getActiveSystem } from "./constants.js";
import {
  getOrCreateState, playerHudRegistry, isOtherscapeBurn, clearSystemSelection,
  hudKey, isTagBurned, bonusActorFor,
} from "./hud-state.js";
import { organizeMoves, getMoveAbbreviation, getMoveImageSrc } from "./move-layout.js";
import {
  getMysteryFromTheme, getCrewThemes, getExtraThemes, getThemesAndTags,
  getImprovements, getCrewImprovements, getActorStatuses,
  getJuiceAndClues, getEssence, getQuintessences, getThemeTypeCounts, getLoadoutTags, getAllLoadoutTags, getLoadoutWeaknessTags, getRelationshipTags,
} from "./getters.js";
import { BonusManager } from "./bonus-manager.js";
import { attachFoldBehaviour, scheduleFold, cancelFold, foldAway } from "./hud-fold.js";
import { bindDropTarget } from "./drop-relay.js";
import { HudSettingsForm } from "./settings-forms.js";
import { clearOfStrip } from "./scene-strip/strip-place.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

// ── System internals (guarded) ───────────────────────────────────────────────
// These classes are not a public API: the system has renamed/removed such files
// before, and a static import of a missing file stops this whole module from
// loading. They are loaded dynamically instead (same URL the system itself is
// served from, so we get the system's own class instances) and a failure is
// reported to the user. Nothing here is awaited at load time; `sys` is filled
// long before the first HUD renders.
const SYSTEM_FILES = {
  CityRoll:    "city-roll.js",
  CityDB:      "city-db.js",
  CityHelpers: "city-helpers.js",
  CityDialogs: "city-dialogs.js",
};

/** @type {{CityRoll?: any, CityDB?: any, CityHelpers?: any, CityDialogs?: any}} */
const MOVE_GROUP_LABELS = {
  core:    "CityOfMist.terms.coreMoves",
  session: "MistHUD.hud.moveGroup.session",
  special: "MistHUD.hud.specialMoves",
  shb:     "CityOfMist.terms.shb",
};

const sys = {};
const _systemFailures = [];

function _reportSystemFailures() {
  if (!_systemFailures.length) return;
  ui.notifications.error(
    game.i18n.format("MistHUD.notify.systemLoadFailed", { files: _systemFailures.join(", ") }),
    { permanent: true }
  );
}

const systemReady = Promise.all(Object.entries(SYSTEM_FILES).map(async ([name, file]) => {
  try {
    const mod = await import(foundry.utils.getRoute(`systems/city-of-mist/module/${file}`));
    if (!mod[name]) throw new Error(`${file} has no export named ${name}`);
    sys[name] = mod[name];
  } catch (e) {
    console.error(`Mist HUD | Failed to load system file ${file}:`, e);
    _systemFailures.push(file);
  }
})).then(() => {
  if (!_systemFailures.length) return;
  if (globalThis.game?.ready) _reportSystemFailures();
  else Hooks.once("ready", _reportSystemFailures);
});

// ── Module-level registry (one PlayerHUD per hudKey) ─────────────────────────
// Defined in hud-state.js; re-exported for init.js and other importers.
export { playerHudRegistry };

// System classes for other mist-hud files (init.js tags roll cards with their
// outcome). Await `systemReady` before reading `sys`.
export { sys, systemReady };

// ── Handlebars helpers (registered once at module level) ─────────────────────
Handlebars.registerHelper("times", function (n, block) {
  let out = "";
  for (let i = 0; i < n; i++) out += block.fn(i);
  return out;
});

// ── PlayerHUD ─────────────────────────────────────────────────────────────────
// Very dark versions of the CoM theme colours (Mythos purple, Logos rust,
// Mist blue) used to tint the HUD background.
const COM_BG_TONES = {
  Mythos: [0x24, 0x10, 0x2c],
  Logos:  [0x2a, 0x1a, 0x10],
  Mist:   [0x10, 0x1e, 0x2a],
};

/** Weighted blend of COM_BG_TONES by theme counts, as #rrggbbf2. */
function blendThemeTone(counts) {
  const types = Object.keys(COM_BG_TONES);
  const total = types.reduce((n, t) => n + (counts[t] || 0), 0);
  const weights = total ? types.map(t => (counts[t] || 0) / total)
                        : types.map(() => 1 / types.length);
  const rgb = [0, 1, 2].map(c =>
    Math.round(types.reduce((sum, t, i) => sum + COM_BG_TONES[t][c] * weights[i], 0)));
  return "#" + rgb.map(v => v.toString(16).padStart(2, "0")).join("") + "f2";
}

export class PlayerHUD extends HandlebarsApplicationMixin(ApplicationV2) {

  /** @type {CityActor} */
  actor = null;

  /** Registry key: token id for an unlinked token's actor, else the actor id. */
  key = null;

  /** @type {jQuery|null} */
  _currentTooltip = null;

  /** True while a roll is in flight (ignores double clicks on move buttons). */
  _rolling = false;

  /** Side panel open/closed; kept here so a re-render does not close it. */
  _panelOpen = false;

  /** Loadout activation popup element (appended to <body>), or null. */
  _loadoutPopup = null;
  /** Popup in edit mode (rename / delete tags). */
  _loadoutEditing = false;
  /** A dialog opened from the popup is up; outside clicks must not close it. */
  _loadoutBusy = false;

  constructor(actor, options = {}) {
    const key = hudKey(actor);
    // One window per character (own DOM id), reopened where the user left it.
    const saved = movedPosition(key);
    const start = saved ?? defaultPosition();
    super(foundry.utils.mergeObject({ id: `mist-hud-${key}`, position: start }, options));
    /** The default place it opened at; null when the user has moved it. Not saved, as it depends on the scene strip. */
    this._defaultSpot = saved ? null : start;
    this.actor = actor;
    this.key   = key;
    playerHudRegistry.set(this.key, this);
  }

  static DEFAULT_OPTIONS = {
    // id is set per character in the constructor (mist-hud-<hudKey>)
    classes: ["player-hud", "mist-hud", "mh-hud"],
    window: {
      frame:       true,
      title:       "MistHUD.window.playerHud",
      positioned:  true,
      resizable:   false,
      minimizable: true,
      // The ⋮ menu: the HUD Settings form (fixes phase 5).
      controls: [{
        icon:   "fa-solid fa-gear",
        label:  "MistHUD.settingsForm.hud.title",
        action: "openHudSettings",
      }],
    },
    position: { width: "auto", height: "auto", left: 200, top: 120 },
    actions: {
      openSheet:       PlayerHUD.#onOpenSheet,
      toggleWide:      PlayerHUD.#onToggleWide,
      openHudSettings: () => HudSettingsForm.open(),
    },
  };

  /** Header button: switch between the one-column and the two-column layout
   *  (the setting's onChange applies it to every open HUD: applyWideLayoutAll). */
  static async #onToggleWide(event) {
    event.preventDefault();
    const wide = !game.settings.get(MODULE_ID, SETTINGS.WIDE_LAYOUT);
    await game.settings.set(MODULE_ID, SETTINGS.WIDE_LAYOUT, wide);
  }

  /** Apply the stored layout to the window and its header toggle. */
  _applyWideLayout(html) {
    const wide = game.settings.get(MODULE_ID, SETTINGS.WIDE_LAYOUT);
    this.element.classList.toggle("mh-wide", wide);
    const label = game.i18n.localize(wide ? "MistHUD.hud.narrowLayout" : "MistHUD.hud.wideLayout");
    html.find(".mh-wide-toggle")
      .toggleClass("active", wide)
      .attr({ "data-tooltip": label, "aria-label": label, "aria-pressed": String(wide) });
  }

  /** Header button: open the actor's sheet and close the HUD. */
  static async #onOpenSheet(event) {
    event.preventDefault();
    const actor = this.actor;
    await this.close();
    actor?.sheet?.render(true);
  }

  static PARTS = {
    // scrollable: keep the scroll position when a re-render (burn, select...)
    // replaces the DOM, instead of jumping back to the top.
    app: {
      template: "modules/mist-hud/templates/player-hud.hbs",
      scrollable: [".mh-content-container", ".mh-panel-content"],
    },
  };

  // ── Context preparation ───────────────────────────────────────────────────

  async _prepareContext(_options) {
    if (!this.actor) return {};

    const activeSystem = getActiveSystem();
    const isCityOfMist = activeSystem === "city-of-mist";
    const isOtherscape = activeSystem === "otherscape";
    const isLegend     = activeSystem === "legend";

    const state = getOrCreateState(this.key);

    // ── Themes + Tags ─────────────────────────────────────────────────────────
    const themesAndTags = getThemesAndTags(this.actor);

    const themes = (themesAndTags.themes ?? []).map(theme => {
      const themeItem = this.actor.items.get(theme.id);
      return {
        ...theme,
        nascent:          themeItem?.system?.nascent === true,
        unspent_upgrades: themeItem?.system?.unspent_upgrades || 0,
        powerTags: (theme.powerTags ?? []).map(tag => ({
          ...tag,
          selected: state.selectedTags.has(tag.id),
        })),
        weaknessTags: (theme.weaknessTags ?? []).map(tag => ({
          ...tag,
          selected:      state.selectedTags.has(tag.id),
          inverted:      state.invertedTags.has(tag.id),
          inversionIcon: state.invertedTags.has(tag.id)
            ? '<i class="fa-light fa-angles-up"></i>'
            : '<i class="fa-light fa-angles-down"></i>',
        })),
      };
    });

    const storyTags = (themesAndTags.storyTags ?? []).map(tag => ({
      ...tag,
      selected:      state.selectedTags.has(tag.id),
      inverted:      state.invertedTags.has(tag.id),
      inversionIcon: state.invertedTags.has(tag.id)
        ? '<i class="fa-light fa-angles-down"></i>'
        : '<i class="fa-light fa-angles-up"></i>',
    }));

    // Loadout weaknesses, nested under their loadout tag as on the sheet: shown
    // only while that tag is activated. A weakness whose loadout tag no longer
    // exists is listed on its own so it isn't lost.
    const allLoadoutWeaknesses = (isOtherscape || isLegend)
      ? getLoadoutWeaknessTags(this.actor).map(tag => ({
          ...tag,
          selected:      state.selectedTags.has(tag.id),
          inverted:      state.invertedTags.has(tag.id),
          inversionIcon: state.invertedTags.has(tag.id)
            ? '<i class="fa-light fa-angles-up"></i>'
            : '<i class="fa-light fa-angles-down"></i>',
        }))
      : [];
    const loadoutTags = getLoadoutTags(this.actor).map(tag => ({
      ...tag,
      selected:   state.selectedTags.has(tag.id),
      weaknesses: allLoadoutWeaknesses.filter(w => w.parentId === tag.id),
    }));
    const loadoutTagIds = new Set(this.actor.items.contents
      .filter(i => i.type === "tag" && i.system.subtype === "loadout").map(i => i.id));
    const loadoutWeaknessTags = allLoadoutWeaknesses
      .filter(w => !w.parentId || !loadoutTagIds.has(w.parentId));

    // Relationship tags (side panel): crew relationships / fellowship
    const showRelationships = isOtherscape || isLegend;
    const relationships = showRelationships
      ? getRelationshipTags(this.actor) : { tags: [], openSlots: [] };
    const relationshipTags = relationships.tags.map(tag => ({
      ...tag,
      selected:      state.selectedTags.has(tag.id),
      inverted:      state.invertedTags.has(tag.id),
      inversionIcon: state.invertedTags.has(tag.id)
        ? '<i class="fa-light fa-angles-down"></i>'
        : '<i class="fa-light fa-angles-up"></i>',
    }));

    // Themes lent by other actors: crew themes, then the active extra (danger)
    // theme. Their tags live on that actor (data-actor-id).
    const linkedThemes = [
      ...(themesAndTags.crewThemes ?? []),
      ...(themesAndTags.extraThemes ?? []),
    ].map(ct => {
      const crewActor     = game.actors.get(ct.actorId);
      const crewThemeItem = crewActor?.items.get(ct.id);
      return {
        ...ct,
        nascent:          crewThemeItem?.system?.nascent === true,
        unspent_upgrades: crewThemeItem?.system?.unspent_upgrades || 0,
        powerTags: (ct.powerTags ?? []).map(tag => ({
          ...tag,
          selected: state.selectedTags.has(tag.id),
        })),
        weaknessTags: (ct.weaknessTags ?? []).map(tag => ({
          ...tag,
          selected:      state.selectedTags.has(tag.id),
          inverted:      state.invertedTags.has(tag.id),
          inversionIcon: state.invertedTags.has(tag.id)
            ? '<i class="fa-light fa-angles-up"></i>'
            : '<i class="fa-light fa-angles-down"></i>',
        })),
      };
    });

    // ── Statuses ──────────────────────────────────────────────────────────────
    const statuses = getActorStatuses(this.actor).map(st => {
      const stateVal = state.statusStates.get(st.id) ?? "neutral";
      return { ...st, statusType: stateVal, selected: stateVal !== "neutral" };
    });

    // ── System-specific data ──────────────────────────────────────────────────
    let helpItems = [], hurtItems = [], clueItems = [], juiceItems = [];
    let essence, essenceClass, essenceImage, essenceText, essenceBurned = false;
    // CoM: HUD background tone, the Mythos/Logos/Mist theme colours weighted
    // by how many themes of each the character has (CSS var --mh-tone).
    let comTone = null;

    if (isCityOfMist) {
      ({ helpItems, hurtItems, clueItems, juiceItems } = getJuiceAndClues(this.actor));
      const counts = getThemeTypeCounts(
        this.actor.items.contents.filter(i => i.type === "theme"));
      comTone = blendThemeTone(counts);
    } else if (isOtherscape) {
      const themeItems  = this.actor.items.contents.filter(i => i.type === "theme");
      const essenceData = getEssence(this.actor, themeItems);
      if (essenceData?.essence) {
        essence      = essenceData.essence;
        essenceClass = essenceData.className;
        essenceImage = essenceData.imageName;
        // Burned on the sheet (system.essence.isBurned).
        essenceBurned = !!this.actor.isEssenceBurned;
        // Static, module-owned HTML from the lang files (safe to render unescaped).
        essenceText  = new Handlebars.SafeString(
          game.i18n.localize(`MistHUD.essence.${essenceData.className}`));
      }
    }

    // ── Received bonuses ──────────────────────────────────────────────────────
    const receivedBonuses = bonusActorFor(this.actor)?.getFlag(MODULE_ID, FLAG_KEYS.RECEIVED_BONUSES) || {};
    const helpHurtMessages = Object.entries(receivedBonuses).flatMap(([key, bonus]) => {
      const giverActor = game.actors.get(bonus?.giverId ?? key);
      if (!giverActor) return [];
      return [{
        type:       bonus.type,
        amount:     bonus.amount,
        giverName:  giverActor.name,
        giverToken: giverActor.token?.texture?.src
                    ?? giverActor.prototypeToken?.texture?.src
                    ?? giverActor.img,
      }];
    });

    // ── Improvements ──────────────────────────────────────────────────────────
    const improvements = [...getImprovements(this.actor), ...getCrewImprovements(this.actor)];

    // ── Move buttons ──────────────────────────────────────────────────────────
    const allMoves = sys.CityDB?.movesList ?? [];
    // Advanced moves follow the character sheet's rule (e.g. Mist/Mythos-theme
    // moves need such a theme).
    const groups = organizeMoves(allMoves, m => this.actor.canUseMove?.(m) ?? true);
    const useText    = game.settings.get(MODULE_ID, SETTINGS.USE_TEXT_BUTTONS);
    const isDynamite = game.settings.get(MODULE_ID, SETTINGS.ROLL_IS_DYNAMITE);
    const dynamiteImg = isDynamite
      ? "modules/mist-hud/ui/Dynamite-ON.webp"
      : "modules/mist-hud/ui/Dynamite-OFF.webp";

    const _fmt = m => {
      const imgSrc = getMoveImageSrc(m);
      return {
        id:      m.id,
        name:    m.name,
        abbr:    getMoveAbbreviation(m),
        imgSrc,
        tooltip: m.name,
        useText: useText || !imgSrc,
      };
    };

    return {
      actor:           this.actor,
      actorId:         this.actor.id,
      activeSystem, isCityOfMist, isOtherscape, isLegend,
      themes, storyTags, loadoutTags, loadoutWeaknessTags, linkedThemes,
      loadoutName:     this._loadoutName(),
      showRelationships, relationshipTags,
      relationshipSlots:  relationships.openSlots,
      relationshipsLabel: game.i18n.localize(
        isLegend ? "MistHUD.hud.relationships.legend" : "MistHUD.hud.relationships.otherscape"),
      panelOpen:       this._panelOpen,
      statuses,
      helpItems, hurtItems, clueItems, juiceItems,
      helpHurtMessages: helpHurtMessages.length ? helpHurtMessages : null,
      essence, essenceClass, essenceImage, essenceText, essenceBurned,
      quintessences:   isLegend ? getQuintessences(this.actor) : [],
      comTone,
      improvements,
      hasImprovements: improvements.length > 0,
      modifier:        state.modifier,
      isDynamite, dynamiteImg,
      moveGroups:      groups.map((g, i) => ({
        key: g.key, index: i, first: i === 0,
        label: game.i18n.localize(MOVE_GROUP_LABELS[g.key]),
        moves: g.moves.map(_fmt),
      })),
      multipleMoveGroups: groups.length > 1,
      useText,
    };
  }

  // ── Render ────────────────────────────────────────────────────────────────

  _onRender(context, options) {
    super._onRender(context, options);
    const html = $(this.element);

    this._injectCustomHeader(html);
    this._bindTagListeners(html);
    this._bindStatusListeners(html);
    this._bindBurnListeners(html);
    this._bindModifierListeners(html);
    this._bindSlidingPanelListeners(html);
    this._bindRollBarListeners(html);
    this._bindCreateDeleteListeners(html);
    this._bindLoadoutListeners(html);
    this._bindTooltipListeners(html);
    this._bindDragListeners(html);
    this._updatePowerDisplay(html);

    // Prevent browser context menu on the entire HUD
    this.element.addEventListener("contextmenu", ev => ev.preventDefault(), false);
  }

  // ── Custom Header ─────────────────────────────────────────────────────────

  _injectCustomHeader(html) {
    const header = html.find(".window-header");
    if (!header.length) return;

    header.find(".window-title").hide();
    header.find(".mh-token-image, .mh-char-name, .mh-close-button, .mh-open-sheet, .mh-wide-toggle").remove();

    // Open-sheet button then the layout toggle, placed before the ⋮ menu
    // (handled by the openSheet / toggleWide actions).
    const buttons = [];
    if (this.actor?.sheet) {
      const label = game.i18n.localize("MistHUD.hud.openSheet");
      buttons.push($('<button type="button" class="header-control icon fa-solid fa-id-card mh-open-sheet" data-action="openSheet"></button>')
        .attr({ "data-tooltip": label, "aria-label": label }));
    }
    // Tooltip / pressed state are set by _applyWideLayout.
    buttons.push($('<button type="button" class="header-control icon fa-solid fa-table-columns mh-wide-toggle" data-action="toggleWide"></button>'));
    const firstControl = header.find(".header-control").first();
    if (firstControl.length) firstControl.before(...buttons);
    else header.append(...buttons);
    this._applyWideLayout(html);

    // Built with DOM APIs (.attr/.text), never by string-concatenating HTML: the
    // actor name and image path are user-editable.
    const src      = this.actor?.token?.texture?.src ?? this.actor?.img ?? "";
    const name     = this.actor?.name ?? "";
    const tokenImg = $('<div class="mh-token-image"></div>')
      .append($("<img>").attr({ src, alt: name }));
    const charName = $('<div class="mh-char-name"></div>').text(name);

    // ApplicationV2 already provides the controls (⋮ menu, minimize, close).
    header.append(tokenImg, charName);
    header.addClass("mh-custom-header");
  }

  // ── Tag listeners ─────────────────────────────────────────────────────────

  _bindTagListeners(html) {
    // Power / story / loadout tags: click to toggle selection
    html.find(".mh-power-tag, .mh-story-tag, .mh-loadout-tag").on("click", ev => {
      ev.stopPropagation(); ev.preventDefault();
      const el = ev.currentTarget;
      if (el.classList.contains("burned")) return;
      const id = el.dataset.id;
      if (!id) return;
      const state = getOrCreateState(this.key);
      state.toggleTag(id);
      el.classList.toggle("selected", state.selectedTags.has(id));
      this._updatePowerDisplay(html);
    });

    // Weakness tag body: select/deselect (but not on the inversion toggle)
    html.find(".mh-weakness-tag").on("click", ev => {
      if ($(ev.target).closest(".mh-weakness-toggle").length) return;
      ev.stopPropagation(); ev.preventDefault();
      const el = ev.currentTarget;
      if (el.classList.contains("burned")) return;
      const id = el.dataset.id;
      if (!id) return;
      const state = getOrCreateState(this.key);
      state.toggleTag(id);
      el.classList.toggle("selected", state.selectedTags.has(id));
      this._updatePowerDisplay(html);
    });

    // Weakness inversion toggle (the arrows)
    html.find(".mh-weakness-toggle").on("click", ev => {
      ev.stopPropagation(); ev.preventDefault();
      const id    = ev.currentTarget.dataset.id;
      if (!id) return;
      const tagEl = ev.currentTarget.closest(".mh-weakness-tag");
      if (tagEl?.classList.contains("burned")) return;
      const state = getOrCreateState(this.key);
      state.toggleInverted(id);
      const inv = state.invertedTags.has(id);
      tagEl?.classList.toggle("inverted", inv);
      $(ev.currentTarget).html(inv
        ? '<i class="fa-light fa-angles-up"></i>'
        : '<i class="fa-light fa-angles-down"></i>'
      );
      this._updatePowerDisplay(html);
    });

    // Story tag inversion toggle
    html.find(".mh-story-toggle").on("click", ev => {
      ev.stopPropagation(); ev.preventDefault();
      const id    = ev.currentTarget.dataset.id;
      if (!id) return;
      const tagEl = ev.currentTarget.closest(".mh-story-tag");
      if (tagEl?.classList.contains("burned")) return;
      const state = getOrCreateState(this.key);
      state.toggleInverted(id);
      const inv = state.invertedTags.has(id);
      tagEl?.classList.toggle("inverted", inv);
      $(ev.currentTarget).html(inv
        ? '<i class="fa-light fa-angles-down"></i>'
        : '<i class="fa-light fa-angles-up"></i>'
      );
      this._updatePowerDisplay(html);
    });
  }

  // ── Status listeners ──────────────────────────────────────────────────────

  _bindStatusListeners(html) {
    html.find(".mh-status").on("click", ev => {
      ev.stopPropagation(); ev.preventDefault();
      const el = ev.currentTarget;
      const id = el.dataset.statusId;
      if (!id) return;
      const state    = getOrCreateState(this.key);
      const newState = state.cycleStatus(id);
      el.classList.remove("neutral", "negative", "positive", "selected");
      el.classList.add(newState);
      if (newState !== "neutral") el.classList.add("selected");
      this._updatePowerDisplay(html);
    });

    html.find(".mh-status").on("contextmenu", async ev => {
      ev.preventDefault();
      const { statusId: id, statusName, tier } = ev.currentTarget.dataset;
      if (!id) return;
      // Right-click sits next to click-to-select: confirm before deleting.
      const label = Handlebars.escapeExpression(`${statusName ?? ""}-${tier ?? ""}`);
      const ok = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.localize("MistHUD.hud.deleteStatus") },
        content: `<p>${game.i18n.format("MistHUD.hud.deleteStatusConfirm", { status: label })}</p>`,
      });
      if (ok) await this.actor.deleteStatus(id);
    });

    html.find(".mh-status").on("dblclick", async ev => {
      ev.preventDefault();
      const id     = ev.currentTarget.dataset.statusId;
      const status = id ? this.actor.getStatus?.(id) : null;
      if (status) await sys.CityDialogs.itemEditDialog(status);
    });
  }

  // ── Burn toggle listeners ─────────────────────────────────────────────────

  _bindBurnListeners(html) {
    html.find(".mh-burn-toggle").on("click", async ev => {
      ev.stopPropagation(); ev.preventDefault();

      const burnEl = ev.currentTarget;
      const tagEl  = burnEl.closest(".mh-power-tag, .mh-story-tag, .mh-loadout-tag");
      if (!tagEl) return;
      const tagId = tagEl.dataset.id;
      if (!tagId) return;

      // Crew / extra (danger) theme tags live on that actor
      let tagActor = this.actor;
      if (tagEl.classList.contains("Crew") || tagEl.classList.contains("Extra")) {
        const crewId = tagEl.dataset.actorId;
        if (crewId) tagActor = game.actors.get(crewId) ?? this.actor;
      }

      const tagItem = tagActor.items.get(tagId);
      const current = burnEl.classList.contains("burned") ? "burned"
                    : burnEl.classList.contains("toBurn")  ? "toBurn"
                    : "unburned";
      // The system's rules, the same for every tag (relationship tags included):
      // the sheet's flame marks any tag burned, but its roll dialog only offers
      // "burn for Power" for a tag that is not crispy (single-use) and not a
      // weakness (RollDialog.refreshHTML burnableTags). A crispy tag therefore
      // goes straight to burned, like on the sheet.
      const canBurnForPower = !!tagItem && !tagItem.system.crispy
        && tagItem.system.subtype !== "weakness";
      const next = current === "burned" ? "unburned"
                 : current === "toBurn" ? "burned"
                 : canBurnForPower      ? "toBurn"
                 : "burned";

      burnEl.classList.remove("unburned", "toBurn", "burned");
      burnEl.classList.add(next);
      tagEl.classList.remove("unburned", "toBurn", "burned");
      tagEl.classList.add(next);

      // Auto-select on toBurn, deselect on burned
      const state = getOrCreateState(this.key);
      if (next === "toBurn") {
        tagEl.classList.add("selected");
        state.selectedTags.add(tagId);
      } else if (next === "burned") {
        tagEl.classList.remove("selected");
        state.selectedTags.delete(tagId);
      }

      // Persist burn state to actor DB. "Burned" must satisfy the system's
      // CityItem.isBurned() (burned && burn_state != 0); "toBurn" is the HUD's
      // marker (burned false, burn_state 1) that the roll turns into a real burn.
      if (tagItem) {
        await tagItem.update({
          "system.burned":     next === "burned",
          "system.burn_state": next === "unburned" ? 0 : 1,
        });
      }
      this._updatePowerDisplay(html);
    });
  }

  // ── Modifier listeners ────────────────────────────────────────────────────

  _bindModifierListeners(html) {
    const state = getOrCreateState(this.key);
    const input = html.find("#mh-mod-value");
    input.val(state.modifier);

    html.find("#mh-mod-decrease").on("click", () => {
      state.modifier--;
      input.val(state.modifier);
      this._updatePowerDisplay(html);
    });

    html.find("#mh-mod-increase").on("click", () => {
      state.modifier++;
      input.val(state.modifier);
      this._updatePowerDisplay(html);
    });

    input.on("change", ev => {
      state.modifier = parseInt(ev.currentTarget.value) || 0;
      this._updatePowerDisplay(html);
    });
  }

  // ── Sliding panel ─────────────────────────────────────────────────────────

  _bindSlidingPanelListeners(html) {
    const panel = html.find(".mh-sliding-panel")[0];
    const ear   = html.find(".mh-panel-ear")[0];
    if (ear && panel) ear.addEventListener("click", () => {
      this._panelOpen = panel.classList.toggle("open");
    });
  }

  // ── Loadout activation popup ──────────────────────────────────────────────
  // Otherscape / Legend: the sheet lets the player choose which loadout tags
  // are activated, and only those show in the HUD. Clicking the Loadout
  // header opens a popup with that choice; the HUD list itself is unchanged.
  // Header buttons: edit mode (rename / delete tags) and "+" (new tag).

  _bindLoadoutListeners(html) {
    html.find(".mh-theme-header.loadout").on("click", ev => {
      ev.stopPropagation();
      if (this._loadoutPopup) this._closeLoadoutPopup();
      else this._showLoadoutPopup();
    });
    // A re-render (e.g. after toggling a tag) keeps the popup open, refreshed.
    if (this._loadoutPopup) this._showLoadoutPopup();
  }

  async _showLoadoutPopup() {
    let popup = this._loadoutPopup;
    if (!popup) {
      // Created synchronously so a click and a re-render can't make two.
      popup = document.createElement("div");
      popup.className = "mh-loadout-popup";
      document.body.append(popup);
      this._loadoutPopup = popup;
      this._loadoutEditing = false;

      popup.addEventListener("click", ev => this._onLoadoutPopupClick(ev));

      // Rename: committed on change (blur / Enter); Escape reverts.
      popup.addEventListener("change", ev => {
        const input = ev.target.closest(".mh-loadout-rename");
        if (input) this._renameLoadoutTag(input);
      });
      popup.addEventListener("keydown", ev => {
        const input = ev.target.closest(".mh-loadout-rename");
        if (!input) return;
        if (ev.key === "Enter") { ev.preventDefault(); input.blur(); }
        if (ev.key === "Escape") {
          ev.stopPropagation();
          input.value = input.defaultValue;
          input.blur();
        }
      });

      this._loadoutOutside = ev => {
        if (popup.contains(ev.target)) return;
        // A dialog from the popup is open: clicks in it must not close it.
        if (this._loadoutBusy) return;
        // The header's own click toggles the popup.
        if (ev.target.closest?.(".mh-theme-header.loadout") && this.element?.contains(ev.target)) return;
        this._closeLoadoutPopup();
      };
      this._loadoutEscape = ev => {
        if (ev.key === "Escape" && !this._loadoutBusy) this._closeLoadoutPopup();
      };
      document.addEventListener("pointerdown", this._loadoutOutside, true);
      document.addEventListener("keydown", this._loadoutEscape);
    }

    const loadoutName = this._loadoutName();
    const content = await foundry.applications.handlebars.renderTemplate(
      "modules/mist-hud/templates/loadout-popup.hbs",
      { title: loadoutName, loadoutName, editing: this._loadoutEditing,
        tags: getAllLoadoutTags(this.actor) });
    if (this._loadoutPopup !== popup) return; // closed while rendering

    // Keep focus in the rename field being typed in across a refresh.
    const focusedId = popup.querySelector(".mh-loadout-rename:focus")
      ?.closest("[data-id]")?.dataset.id;
    popup.innerHTML = content;
    if (focusedId) popup.querySelector(`[data-id="${focusedId}"] .mh-loadout-rename`)?.focus();
    this._positionLoadoutPopup();
  }

  _onLoadoutPopupClick(ev) {
    if (ev.target.closest(".mh-loadout-create")) {
      ev.preventDefault();
      this._createLoadoutTag();
      return;
    }
    if (ev.target.closest(".mh-loadout-edit")) {
      ev.preventDefault();
      this._loadoutEditing = !this._loadoutEditing;
      this._showLoadoutPopup();
      return;
    }
    const row = ev.target.closest(".mh-loadout-choice");
    if (!row) return;
    if (ev.target.closest(".mh-loadout-delete")) {
      ev.preventDefault();
      this._deleteLoadoutTag(row.dataset.id);
      return;
    }
    // Edit mode: rows are for renaming, not (de)activating.
    if (this._loadoutEditing) return;

    const active = !row.classList.contains("active");
    row.classList.toggle("active", active);
    const box = row.querySelector(".mh-loadout-toggle");
    box?.classList.toggle("fa-solid", active);
    box?.classList.toggle("fa-regular", !active);
    this._setLoadoutActive(row.dataset.id, active);
  }

  /** Place the popup above the Loadout header (below it if there's no room). */
  _positionLoadoutPopup() {
    const popup  = this._loadoutPopup;
    const header = this.element?.querySelector(".mh-theme-header.loadout");
    const rect   = header?.getBoundingClientRect();
    if (!popup || !rect?.width) return this._closeLoadoutPopup();

    popup.style.minWidth = `${Math.round(rect.width)}px`;
    const pw = popup.offsetWidth, ph = popup.offsetHeight;
    const ww = window.innerWidth,  wh = window.innerHeight;
    let left = Math.min(rect.left, ww - pw - 8);
    // Opens upward: the header sits low in the HUD, so there is more room above.
    // Falls back to below only when it doesn't fit above.
    let top = rect.top - ph - 4;
    if (top < 8) top = rect.bottom + 4 + ph <= wh - 8 ? rect.bottom + 4 : 8;
    popup.style.left = `${Math.max(8, left)}px`;
    popup.style.top  = `${top}px`;
  }

  _closeLoadoutPopup() {
    if (!this._loadoutPopup) return;
    this._loadoutPopup.remove();
    this._loadoutPopup = null;
    this._loadoutEditing = false;
    document.removeEventListener("pointerdown", this._loadoutOutside, true);
    document.removeEventListener("keydown", this._loadoutEscape);
  }

  /** "+" in the popup: create a loadout tag and open its edit dialog. */
  async _createLoadoutTag() {
    if (this._loadoutBusy) return;
    this._loadoutBusy = true;
    try {
      if (!this.actor.loadout) await this.actor.createLoadoutTheme?.();
      const result = await this.actor.createLoadoutTag?.();
      const id     = Array.isArray(result) ? result[0]?.id : result?.id;
      const tag    = id && this.actor.items.get(id);
      if (!tag) return;
      const updated = await sys.CityHelpers.itemDialog(tag);
      if (!updated) await this.actor.deleteTag(id);
    } catch (err) {
      console.error(`${MODULE_ID} | Could not create loadout tag`, err);
      ui.notifications.error(game.i18n.format("MistHUD.hud.loadoutCreateFailed", { name: this._loadoutName() }));
    } finally {
      this._loadoutBusy = false;
    }
  }

  /** Edit mode: commit a renamed loadout tag (an empty name is reverted). */
  async _renameLoadoutTag(input) {
    const tag  = this.actor.items.get(input.closest("[data-id]")?.dataset.id);
    const name = input.value.trim();
    if (!tag) return;
    if (!name) { input.value = tag.name; return; }
    if (name === tag.name) return;
    input.defaultValue = name;
    await tag.update({ name });
  }

  /**
   * Edit mode: delete a loadout tag after confirmation. Its weakness goes with
   * it: the sheet only lists a weakness under its loadout tag, so it would be
   * left behind out of sight.
   */
  async _deleteLoadoutTag(id) {
    const tag = id && this.actor.items.get(id);
    if (!tag || this._loadoutBusy) return;
    const weaknesses = this.actor.items.contents
      .filter(i => i.type === "tag" && i.system.parentId === id);
    const esc = Handlebars.escapeExpression;
    const content = weaknesses.length
      ? game.i18n.format("MistHUD.hud.deleteLoadoutTagConfirm",
          { tag: esc(tag.name), weakness: weaknesses.map(w => esc(w.name)).join(", ") })
      : game.i18n.format("MistHUD.hud.deleteTagConfirm", { tag: esc(tag.name) });

    this._loadoutBusy = true;
    try {
      const ok = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.localize("MistHUD.hud.deleteTag") },
        content: `<p>${content}</p>`,
      });
      if (!ok) return;
      const selected = getOrCreateState(this.key).selectedTags;
      for (const w of weaknesses) {
        selected.delete(w.id);
        await this.actor.deleteTag(w.id);
      }
      selected.delete(id);
      await this.actor.deleteTag(id);
    } finally {
      this._loadoutBusy = false;
    }
  }

  async _setLoadoutActive(id, active) {
    const tag = id && this.actor.items.get(id);
    if (!tag) return;
    // A deactivated tag leaves the HUD, so it must not stay selected for a roll.
    // Its weakness is hidden with it, so drop that from the selection too.
    if (!active) {
      const selected = getOrCreateState(this.key).selectedTags;
      selected.delete(id);
      this.actor.items.contents
        .filter(i => i.type === "tag" && i.system.parentId === id)
        .forEach(w => selected.delete(w.id));
    }
    if (!!tag.system.activated_loadout === active) return;
    if (typeof tag.toggleLoadoutActivation === "function") await tag.toggleLoadoutActivation();
    else await tag.update({ "system.activated_loadout": active });
  }

  /** The system's name for the loadout theme ("Loadout" / "Backpack"). */
  _loadoutName() {
    const sysId = getActiveSystem();
    if (sysId === "legend")     return game.i18n.localize("Legend.terms.loadoutTheme.name");
    if (sysId === "otherscape") return game.i18n.localize("Otherscape.terms.loadoutTheme.name");
    return "";
  }

  // ── Roll bar ──────────────────────────────────────────────────────────────

  _bindRollBarListeners(html) {
    html.find(".mh-roll-button[data-move-id]").on("click", async ev => {
      const moveId = ev.currentTarget.dataset.moveId;
      await this._executeMove(moveId);
    });

    // Toggle core ↔ advanced moves
    // Cycle through the move pages (core → session → special → SHB → core…)
    html.find(".mh-roll-toggle").on("click", ev => {
      const pages = html.find(".mh-roll-container[data-group-index]");
      if (pages.length < 2) return;
      const cur  = pages.filter(":visible").first();
      const next = pages.eq((pages.index(cur) + 1) % pages.length);
      cur.slideUp(250, () => next.slideDown(250));
      $(ev.currentTarget).attr("title", pages.eq((pages.index(next) + 1) % pages.length).data("label"));
      $(ev.currentTarget).find("i").toggleClass("fa-caret-up", pages.index(next) === 0)
                                   .toggleClass("fa-caret-down", pages.index(next) !== 0);
    });

    // Dynamite toggle
    html.find(".mh-dynamite-toggle").on("click", async () => {
      const current = game.settings.get(MODULE_ID, SETTINGS.ROLL_IS_DYNAMITE);
      await game.settings.set(MODULE_ID, SETTINGS.ROLL_IS_DYNAMITE, !current);
      html.find(".mh-dynamite-toggle img").attr("src",
        !current ? "modules/mist-hud/ui/Dynamite-ON.webp"
                 : "modules/mist-hud/ui/Dynamite-OFF.webp"
      );
    });
  }

  /**
   * Roll a move through the system's CityRoll, without the system's roll dialog.
   *
   *  - "standard" moves: `new CityRoll(...).execRoll()` with the HUD selection,
   *    the system's scene selection, help/hurt and NPC influence.
   *  - other subtypes (themeclassroll, SHB, noroll): `CityRoll.execMove()`, which
   *    sets the theme-count / no-roll options itself. It only opens the system
   *    roll dialog when the move allows statuses (ALLOW_STATUS); those moves are
   *    prepared here with CityRoll's own public methods instead, so the HUD
   *    selection is what gets rolled.
   */
  async _executeMove(moveId) {
    if (!this.actor || !moveId || this._rolling) return;

    await systemReady;
    const { CityRoll, CityHelpers, CityDialogs } = sys;
    if (!CityRoll || !CityHelpers) {
      ui.notifications.error(game.i18n.localize("MistHUD.notify.rollApiUnavailable"));
      return;
    }

    this._rolling = true;
    try {
      const move = CityHelpers.getMoves().find(m => m.id === moveId);
      if (!move) throw new Error(`Move ${moveId} not found`);

      const state    = getOrCreateState(this.key);
      const subtype  = move.system.subtype;
      const standard = subtype === "standard";

      // Help/hurt and NPC influence only apply to standard (tag-based) rolls.
      const { list, burnIds, extraBurn, usedBonuses } =
        state.buildRollList(this.actor, { modifiers: standard });

      const options = {
        modifier:        state.modifier,
        // 0 = roll the dice. The system's roll dialog always sets it, and its chat
        // template only prints the dice when setRoll === 0 (blank box otherwise).
        setRoll:         0,
        dynamiteAllowed: game.settings.get(MODULE_ID, SETTINGS.ROLL_IS_DYNAMITE) || move.isAutoDynamite(),
      };

      let result;
      if (standard) {
        if (burnIds.length) {
          options.burnTag = burnIds[0];
          // Classic burn is "burn for a hit": the system's roll dialog fixes the
          // dice at 7 for it (roll-dialog.js updateModifierPopup).
          if (!isOtherscapeBurn()) options.setRoll = 7;
        }
        result = await new CityRoll(moveId, this.actor, list, options).execRoll();
      } else {
        if (subtype === "SHB") {
          // Same prompts as the system sheet: which theme type / which theme.
          if (!CityDialogs) throw new Error("System dialogs are not available");
          if (game.settings.get("city-of-mist", "baseSystem") === "city-of-mist") {
            const type = await CityDialogs.SHBDialog(this.actor);
            if (!type) return;
            options.newtype = type;
          } else {
            const theme = await CityDialogs.BlazeDialog(this.actor);
            if (!theme) return;
            options.newtype      = theme.getThemeType();
            options.BlazeThemeId = theme.id;
          }
        }

        const known = ["SHB", "themeclassroll", "noroll"].includes(subtype);
        if (known && move.hasEffectClass("ALLOW_STATUS")) {
          const roll = new CityRoll(moveId, this.actor, list, options);
          if (subtype === "noroll") roll.noRoll();
          else roll.themeClassRoll(options.newtype ?? move.system.theme_class);
          options.noStatus = false;
          result = await roll.execRoll();
        } else {
          result = await CityRoll.execMove(moveId, this.actor, list, options);
        }
      }
      if (!result) return; // cancelled

      await this._postRollCleanup({
        list,
        burnIds,
        extraBurn:    standard ? extraBurn : [],
        clearBonuses: standard && usedBonuses,
      });
    } catch (e) {
      console.error("Mist HUD | Error executing roll:", e);
      ui.notifications.error(game.i18n.format("MistHUD.notify.rollFailed", { error: e?.message ?? e }));
    } finally {
      this._rolling = false;
    }
  }

  /**
   * After a roll. The system has already burned the `burnTag`, burned/deleted
   * temporary tags and statuses per its own settings, and granted attention
   * for weaknesses; none of that is repeated here.
   *
   * @param {object}   [opts]
   * @param {object[]} [opts.list]         The list that was rolled
   * @param {string[]} [opts.burnIds]      Every tag that was marked "to burn" for this roll
   * @param {string[]} [opts.extraBurn]    Tag ids burned beyond CityRoll's single burnTag
   * @param {boolean}  [opts.clearBonuses] Help/hurt was used and must be cleared
   */
  async _postRollCleanup({ list = [], burnIds = [], extraBurn = [], clearBonuses = false } = {}) {
    for (const tagId of extraBurn) {
      const row = list.find(x => x.tagId === tagId);
      if (!row) continue;
      try {
        await sys.CityHelpers.getOwner(row.ownerId, row.tokenId)?.burnTag(tagId);
      } catch (e) {
        console.warn(`Mist HUD | Could not burn tag ${row.name}:`, e);
      }
    }

    // Tags still in the "to burn" state were not burned by this roll (classic
    // burn rules burn only one tag per roll; a non-standard move burns none).
    // Put them back to unburned so they do not stay half-marked.
    const state = getOrCreateState(this.key);
    for (const tagId of burnIds) {
      try {
        const tag = state._resolveTag(tagId, this.actor);
        if (tag && !isTagBurned(tag) && tag.system.burn_state === 1) {
          await tag.update({ "system.burn_state": 0, "system.burned": false });
        }
      } catch (e) {
        console.warn(`Mist HUD | Could not reset burn state of tag ${tagId}:`, e);
      }
    }

    state.clear();
    clearSystemSelection();
    if (clearBonuses) BonusManager.clearBonuses(this.actor.id);

    if (game.settings.get(MODULE_ID, SETTINGS.ROLL_IS_DYNAMITE)) {
      await game.settings.set(MODULE_ID, SETTINGS.ROLL_IS_DYNAMITE, false);
    }
    this.render({ force: true });
  }

  // ── Create / Delete ───────────────────────────────────────────────────────

  _bindCreateDeleteListeners(html) {
    html.find(".mh-create-story-tag").on("click",  ev => { ev.stopPropagation(); this._createStoryTag(); });
    html.find(".mh-create-status").on("click",     ev => { ev.stopPropagation(); this._createStatus(); });

    html.find(".mh-story-tag").on("contextmenu",   async ev => {
      ev.preventDefault();
      const id = ev.currentTarget.dataset.id;
      if (!id) return;
      // Right-click sits next to click-to-select: confirm before deleting.
      // Covers story tags and the side panel's relationship tags.
      const name = Handlebars.escapeExpression(this.actor.getTag?.(id)?.name ?? "");
      const ok = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.localize("MistHUD.hud.deleteTag") },
        content: `<p>${game.i18n.format("MistHUD.hud.deleteTagConfirm", { tag: name })}</p>`,
      });
      if (ok) await this.actor.deleteTag(id);
    });

    // Otherscape essence: burn / restore it on the sheet (system.essence.isBurned).
    html.find(".mh-essence-burn").on("click", async ev => {
      ev.stopPropagation();
      if (!this.actor.isOwner) return;
      await this.actor.setEssenceBurn(!this.actor.isEssenceBurned);
    });

    // Legend quintessence uses: a filled pip spends one use (and posts the
    // quintessence to chat, like the sheet), a hollow pip gives one back.
    html.find(".mh-quint-pip").on("click", async ev => {
      ev.stopPropagation();
      if (!this.actor.isOwner) return;
      const id  = ev.currentTarget.closest(".mh-quintessence")?.dataset.id;
      const imp = this.actor.items.get(id);
      if (!imp) return;
      if (ev.currentTarget.classList.contains("spent")) {
        const max = imp.system.uses?.max ?? 0;
        const current = Math.min(max, (imp.system.uses?.current ?? 0) + 1);
        await imp.update({ "system.uses.current": current, "system.uses.expended": current <= 0 });
        return;
      }
      if (imp.getImprovementUses() <= 0) return;
      await imp.decrementImprovementUses();
      const left = imp.getImprovementUses();
      const body = await foundry.applications.handlebars.renderTemplate(
        "systems/city-of-mist/templates/improvement-chat-description.html",
        { improvement: imp, data: imp.system });
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        content: `${body}<div class="mh-quint-uses-left">${
          game.i18n.format("MistHUD.hud.quintessenceUsesLeft", { left, max: imp.system.uses.max })}</div>`,
      });
    });

    // Relationship tags: header "+" (no character) or an open slot (that character)
    html.find(".mh-create-relationship").on("click", ev => {
      ev.stopPropagation();
      this._createRelationshipTag(ev.currentTarget.dataset.targetId || null);
    });
    html.find(".mh-story-tag").on("dblclick",       async ev => {
      ev.preventDefault();
      const tag = this.actor.getTag?.(ev.currentTarget.dataset.id);
      if (tag) await sys.CityDialogs.itemEditDialog(tag);
    });

    // Clues
    html.find(".create-clue").on("click",            ev => { ev.stopPropagation(); this._createClue(); });
    html.find(".clue-delete").on("click",            ev => this._deleteClue(ev));
    html.find(".clue-container").on("dblclick",      ev => this._editClue(ev));

    // Juice
    html.find(".create-juice").on("click",           ev => { ev.stopPropagation(); this._createJuice(); });
    html.find(".juice-delete").on("click",           ev => this._deleteJuice(ev));
    html.find(".juice-container").on("dblclick",     ev => this._editJuice(ev));

    // Help / Hurt checkboxes
    html.find(".help-toggle, .hurt-toggle").on("change", async ev => {
      const t = ev.currentTarget;
      if (!t.dataset.actorId || !t.dataset.targetId) {
        ui.notifications.warn(game.i18n.localize("MistHUD.notify.bonusPartiesUnknown"));
        t.checked = !t.checked;
        return;
      }
      const type = t.classList.contains("help-toggle") ? "help" : "hurt";
      const max  = Number(t.dataset.amount) || 0;
      let amount = max;
      // Like the system's Help/Hurt dialog: choose how many points to give.
      if (t.checked && max > 1) {
        amount = await this._askHelpHurtAmount(type, t.dataset.targetName, max);
        if (!amount) { t.checked = false; return; }
      }
      if (t.checked && amount <= 0) { t.checked = false; return; }
      BonusManager.applyBonus(t.dataset.actorId, t.dataset.targetId, type, amount, t.checked);
    });
  }

  /**
   * Ask how many Help/Hurt points to give (1..max).
   * @returns {Promise<number>} 0 when cancelled
   */
  async _askHelpHurtAmount(type, targetName, max) {
    const label = game.i18n.format("MistHUD.hud.helpHurtAmount", {
      type: game.i18n.localize(type === "help" ? "CityOfMist.terms.help" : "CityOfMist.terms.hurt"),
      target: Handlebars.escapeExpression(targetName ?? ""),
      max,
    });
    const value = await foundry.applications.api.DialogV2.prompt({
      window:  { title: game.i18n.localize(type === "help" ? "CityOfMist.terms.help" : "CityOfMist.terms.hurt") },
      content: `<p>${label}</p><input type="number" name="amount" min="1" max="${max}" step="1" value="${max}" autofocus>`,
      ok:      { callback: (_ev, button) => button.form.elements.amount.valueAsNumber },
      rejectClose: false,
    });
    const n = Math.floor(Number(value) || 0);
    return n > 0 ? Math.min(n, max) : 0;
  }

  async _createStoryTag() {
    const result = await this.actor.createStoryTag?.("New Tag");
    const id     = Array.isArray(result) ? result[0]?.id : result?.id;
    if (!id) return;
    const tag = this.actor.items.get(id);
    if (tag) {
      const updated = await sys.CityHelpers.itemDialog(tag);
      if (!updated) await this.actor.deleteTag(id);
    }
  }

  /** @param {string|null} targetId  Character the relationship is with, if known */
  async _createRelationshipTag(targetId) {
    const result = await this.actor.createRelationshipTag?.(
      game.i18n.localize("MistHUD.hud.newRelationship"));
    const id     = Array.isArray(result) ? result[0]?.id : result?.id;
    if (!id) return;
    const tag = this.actor.items.get(id);
    if (!tag) return;
    if (targetId) await tag.setFlag(MODULE_ID, FLAG_KEYS.RELATIONSHIP_TARGET, targetId);
    const updated = await sys.CityHelpers.itemDialog(tag);
    if (!updated) await this.actor.deleteTag(id);
  }

  async _createStatus() {
    const result = await this.actor.createNewStatus?.("New Status");
    const id     = Array.isArray(result) ? result[0]?.id : result?.id;
    if (!id) return;
    const status = this.actor.items.get(id);
    if (!status) return;
    const updated = await sys.CityHelpers.itemDialog(status);
    if (!updated) await this.actor.deleteStatus?.(id);
  }

  async _createClue() {
    const result = await this.actor.createNewClue?.({ name: "Unnamed Clue" });
    const id     = Array.isArray(result) ? result[0]?.id : result?.id;
    if (!id) return;
    const clue = this.actor.getClue?.(id);
    if (!clue) return;
    const updated = await sys.CityHelpers.itemDialog(clue);
    if (updated) sys.CityHelpers.modificationLog(this.actor, "Created", clue, `${clue.system.amount}`);
    else await this.actor.deleteClue?.(id);
  }

  async _deleteClue(ev) {
    ev.stopPropagation();
    const clueId  = ev.currentTarget.closest("[data-clue-id]")?.dataset.clueId;
    const ownerId = ev.currentTarget.closest("[data-owner-id]")?.dataset.ownerId;
    const owner   = ownerId ? game.actors.get(ownerId) : this.actor;
    if (!clueId || !owner) return;
    const clue = owner.getClue?.(clueId);
    await owner.deleteClue?.(clueId);
    if (clue) sys.CityHelpers.modificationLog(owner, "Removed", clue);
  }

  async _editClue(ev) {
    ev.preventDefault(); ev.stopPropagation();
    const ownerId = ev.currentTarget.dataset.ownerId;
    const owner   = ownerId ? game.actors.get(ownerId) : this.actor;
    const clue    = owner?.getClue?.(ev.currentTarget.dataset.clueId);
    if (clue) await sys.CityDialogs.itemEditDialog(clue);
  }

  async _createJuice() {
    const result = await this.actor.createNewJuice?.("Unnamed Juice");
    const id     = Array.isArray(result) ? result[0]?.id : result?.id;
    if (!id) return;
    const juice = this.actor.getJuice?.(id);
    if (!juice) return;
    const updated = await sys.CityHelpers.itemDialog(juice);
    if (updated) sys.CityHelpers.modificationLog(this.actor, "Created", juice, `${juice.system.amount}`);
    else await this.actor.deleteJuice?.(id);
  }

  async _deleteJuice(ev) {
    ev.stopPropagation();
    const juiceId = ev.currentTarget.closest("[data-juice-id]")?.dataset.juiceId;
    const ownerId = ev.currentTarget.closest("[data-owner-id]")?.dataset.ownerId;
    const owner   = ownerId ? game.actors.get(ownerId) : this.actor;
    if (!juiceId || !owner) return;
    const juice = owner.getJuice?.(juiceId);
    await owner.deleteJuice?.(juiceId);
    if (juice) sys.CityHelpers.modificationLog(owner, "Removed", juice);
  }

  async _editJuice(ev) {
    ev.preventDefault(); ev.stopPropagation();
    const ownerId = ev.currentTarget.dataset.ownerId;
    const owner   = ownerId ? game.actors.get(ownerId) : this.actor;
    const juice   = owner?.getJuice?.(ev.currentTarget.dataset.juiceId);
    if (!juice) return;
    const old     = { name: juice.name, amount: juice.system.amount };
    const updated = await sys.CityDialogs.itemEditDialog(juice);
    if (updated) sys.CityHelpers.modificationLog(owner, "Edited", juice,
      `${old.name} (${old.amount}) → ${updated.name} (${updated.system?.amount})`);
  }

  // ── Tooltip ───────────────────────────────────────────────────────────────

  /** How long the pointer rests on a theme icon before its tooltip opens. */
  static TOOLTIP_DELAY = 4000;

  _bindTooltipListeners(html) {
    html.find(".mh-theme-icon").each((_, el) => {
      const themeId   = el.dataset.themeId;
      const themeType = el.dataset.themeType;
      $(el).off("mouseenter mouseleave").on({
        mouseenter: ev => {
          this._cancelTooltipShow();
          // Back on the icon of the open tooltip: keep it.
          const open = this._currentTooltip?.data();
          if (open?.themeId === themeId && open?.themeType === themeType) return this._cancelTooltipHide();
          this._tooltipShowTimer = setTimeout(async () => {
            if (!el.isConnected) return;
            this._cancelTooltipHide();
            this._removeTooltip();
            try {
              const data = this._tooltipData(themeId, themeType);
              this._currentTooltip = await this._showTooltip(ev, data);
              this._currentTooltip.data({ themeId, themeType });
              if (!el.matches(":hover")) this._scheduleTooltipHide();
            } catch { /* ignore */ }
          }, PlayerHUD.TOOLTIP_DELAY);
        },
        mouseleave: () => {
          this._cancelTooltipShow();
          this._scheduleTooltipHide();
        },
      });
    });
  }

  _tooltipData(themeId, themeType) {
    if (themeType === "extra")
      return getExtraThemes(this.actor).find(t => t.id === themeId) ?? { mysteryText: "" };
    return themeType === "crew"
      ? (getCrewThemes(this.actor).find(t => t.id === themeId) ?? { mysteryText: "" })
      : getMysteryFromTheme(this.actor, themeId);
  }

  _removeTooltip() {
    if (this._currentTooltip) { this._currentTooltip.remove(); this._currentTooltip = null; }
    $(".mh-tooltip").remove();
  }

  _scheduleTooltipHide() {
    this._cancelTooltipHide();
    this._tooltipHideTimer = setTimeout(() => this._removeTooltip(), 250);
  }

  _cancelTooltipHide() {
    clearTimeout(this._tooltipHideTimer);
    this._tooltipHideTimer = null;
  }

  _cancelTooltipShow() {
    clearTimeout(this._tooltipShowTimer);
    this._tooltipShowTimer = null;
  }

  async _showTooltip(event, data) {
    $(".mh-tooltip").remove();
    const content = await foundry.applications.handlebars.renderTemplate("modules/mist-hud/templates/mh-tooltip-theme.hbs", data);
    const tooltip = $(`<div class="mh-tooltip">${content}</div>`);
    $("body").append(tooltip);
    const ww = $(window).width(), wh = $(window).height();
    const tw = tooltip.outerWidth(), th = tooltip.outerHeight();
    let top  = event.pageY + 8, left = event.pageX + 6;
    if (left + tw > ww) left = ww - tw - 10;
    if (top  + th > wh) top  = wh - th - 10;
    tooltip.css({ top, left, position: "fixed" });

    // Interactive: stay open while hovered; click a track box to add/remove a point.
    tooltip.on({
      mouseenter: () => this._cancelTooltipHide(),
      mouseleave: () => this._scheduleTooltipHide(),
    });
    tooltip.on("click", ".mh-box[data-track]", ev => this._onTrackBoxClick(ev, tooltip));
    tooltip.on("click", ".mh-upgrade-btn", ev => this._onUpgradeAction(ev, tooltip));
    return tooltip;
  }

  /** Spend an unspent upgrade: pick an improvement, or reset crack/fade. */
  async _onUpgradeAction(ev, tooltip) {
    ev.preventDefault(); ev.stopPropagation();
    const action  = ev.currentTarget.dataset.action;
    const root    = tooltip.find(".mh-tooltip-theme")[0];
    const themeId = root?.dataset.themeId;
    const owner   = game.actors.get(root?.dataset.ownerId) ?? this.actor;
    const theme   = owner?.getTheme?.(themeId);
    if (!theme) return;
    if (!owner.isOwner) return ui.notifications.warn(game.i18n.localize("MistHUD.notify.noThemePermission"));
    // Dialogs outlive the hover: keep the tooltip from vanishing underneath them.
    this._cancelTooltipHide();
    try {
      if (action === "choose-improvement") {
        const choice = await sys.CityDialogs.improvementOrTagChoiceList(owner, theme, "improvement");
        if (choice == null) return;
        const created = await owner.addImprovement(themeId, Number(choice));
        const imp = owner.getImprovement(created.id);
        if (imp) {
          await sys.CityHelpers.itemDialog(imp);
          await sys.CityHelpers.modificationLog(owner, "Created", imp);
        }
      } else if (action === "reset-crack") {
        const ok = await foundry.applications.api.DialogV2.confirm({
          window: { title: game.i18n.localize("MistHUD.tooltip.resetCrack") },
          content: `<p>${game.i18n.format("MistHUD.tooltip.resetCrackConfirm", { theme: theme.name })}</p>`,
        });
        if (!ok) return;
        await owner.resetFade(themeId);
        await sys.CityHelpers.modificationLog(owner, "Spent Theme Upgrade to Reset Fade", theme);
      }
    } catch (e) { console.error("mist-hud | upgrade action failed", e); return; }
    await this._refreshTooltip(tooltip);
  }

  async _refreshTooltip(tooltip) {
    if (!this._currentTooltip || this._currentTooltip[0] !== tooltip[0]) return;
    const { themeId, themeType } = tooltip.data();
    const data = this._tooltipData(themeId, themeType);
    tooltip.html(await foundry.applications.handlebars.renderTemplate("modules/mist-hud/templates/mh-tooltip-theme.hbs", data));
  }

  /** Filled box → remove a point; empty box → add one (system rules handle wrap-around/improvements). */
  async _onTrackBoxClick(ev, tooltip) {
    ev.preventDefault(); ev.stopPropagation();
    const box     = ev.currentTarget;
    const track   = box.dataset.track;
    const filled  = box.classList.contains("active");
    const root    = tooltip.find(".mh-tooltip-theme")[0];
    const themeId = root?.dataset.themeId;
    const owner   = game.actors.get(root?.dataset.ownerId) ?? this.actor;
    if (!themeId || !owner) return;
    if (!owner.isOwner) return ui.notifications.warn(game.i18n.localize("MistHUD.notify.noThemePermission"));

    const fn = {
      attention: filled ? "removeAttention" : "addAttention",
      crack:     filled ? "removeFade"      : "addFade",
      milestone: filled ? "removeMilestone" : "addMilestone",
    }[track];
    if (typeof owner[fn] !== "function") return;
    try { await owner[fn](themeId); } catch (e) { console.error("mist-hud | track update failed", e); return; }

    await this._refreshTooltip(tooltip);
  }

  // ── Drag ──────────────────────────────────────────────────────────────────

  _bindDragListeners(html) {
    html.find(".mh-status").each((_, el) => {
      el.setAttribute("draggable", "true");
      el.addEventListener("dragstart", ev => {
        ev.dataTransfer.setData("text/plain", JSON.stringify({
          type: "status", name: el.dataset.statusName,
          tier: parseInt(el.dataset.tier) || 1,
          actorId: el.dataset.ownerId || this.actor?.id,
        }));
      });
    });

    html.find(".mh-story-tag").each((_, el) => {
      el.setAttribute("draggable", "true");
      el.addEventListener("dragstart", ev => {
        const $el = $(el);
        ev.dataTransfer.setData("text/plain", JSON.stringify({
          type: "story-tag", name: $el.text().trim(),
          isInverted: $el.hasClass("inverted"),
          actorId:    $el.data("actor-id") || this.actor?.id,
          temporary:  $el.data("temporary") || false,
          permanent:  $el.data("permanent") || false,
        }));
      });
    });
  }

  // ── Power display ─────────────────────────────────────────────────────────

  _updatePowerDisplay(html) {
    if (!html) html = $(this.element);
    const state = getOrCreateState(this.key);
    const power = state.previewPower(this.actor);
    const str   = power > 0 ? `+${power}` : `${power}`;
    html.find(".mh-power-indicator").text(str);

    // Panel ear badge: relationship tags selected inside the (maybe closed) panel
    const picked = html.find(".mh-relationship-tag.selected").length;
    html.find(".mh-panel-badge").text(picked || "").toggleClass("visible", picked > 0);
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.element.style.setProperty("--mh-hud-top", `${this.position.top}px`);
    attachFoldBehaviour(this);
    // Deck cards and system draggables (chat statuses, tags) dropped on the
    // HUD go to its actor, the system's way (non-owners ask a GM).
    bindDropTarget(this.element, () => this.actor);
  }

  /** Keep the loadout popup attached to its header when the HUD moves, and remember where it is. */
  _onPosition(position) {
    super._onPosition?.(position);
    if (this._loadoutPopup) this._positionLoadoutPopup();
    this._savePosition ??= foundry.utils.debounce(() => {
      const { left, top } = this.position;
      if (left === this._defaultSpot?.left && top === this._defaultSpot.top) return;
      this._defaultSpot = null;
      savePosition(this.key, { left, top });
    }, 500);
    this._savePosition();
  }

  async maximize() {
    await super.maximize();
    scheduleFold(this);
  }

  async close(options) {
    cancelFold(this);
    this._closeLoadoutPopup();
    this._cancelTooltipShow();
    this._cancelTooltipHide();
    $(".mh-tooltip").remove();
    // Only remove our own entry (a newer HUD may already own the key)
    if (this.key && playerHudRegistry.get(this.key) === this) playerHudRegistry.delete(this.key);
    return super.close(options);
  }
}

// ── Factory ──────────────────────────────────────────────────────────────────

/**
 * Get existing HUD or create a new one for an actor.
 * @param {CityActor} actor
 * @returns {PlayerHUD|null}
 */
export function getOrCreateHud(actor) {
  if (!actor || actor.type !== "character") return null;
  const existing = playerHudRegistry.get(hudKey(actor));
  if (existing) return existing;
  return new PlayerHUD(actor);
}

/**
 * Show an actor's HUD: open it, or unfold it and bring it to the front.
 * @param {CityActor} actor
 * @returns {PlayerHUD|null}
 */
export function openHud(actor) {
  const hud = getOrCreateHud(actor);
  if (!hud) return null;
  if (!hud.rendered) hud.render({ force: true });
  else {
    if (hud.minimized) hud.maximize();
    hud.bringToFront();
  }
  return hud;
}

/** The wide-layout setting changed: every HUD this user has open follows. */
export function applyWideLayoutAll() {
  for (const hud of playerHudRegistry.values()) {
    if (!hud.rendered) continue;
    hud._applyWideLayout($(hud.element));
    // Re-clamp to the viewport: the window doubles in width.
    hud.setPosition();
  }
}

/** Close every open player HUD (the "HUD for player characters" setting turned off). */
export function closeAllHuds() {
  for (const hud of [...playerHudRegistry.values()]) {
    if (hud.rendered) void hud.close();
  }
}

/**
 * Keyboard shortcut: unfold/open the HUD, or fold (or close) it when it is already showing.
 * @param {CityActor} actor
 */
export function toggleHud(actor) {
  const hud = playerHudRegistry.get(hudKey(actor));
  if (hud?.rendered && !hud.minimized) return foldAway(hud);
  return openHud(actor);
}

// ── Saved positions ──────────────────────────────────────────────────────────
// Per character (hudKey), per user and browser: a client setting.

function savedPositions() {
  try { return game.settings.get(MODULE_ID, SETTINGS.HUD_POSITIONS) ?? {}; }
  catch { return {}; }
}

function savePosition(key, { left, top } = {}) {
  if (!key || !Number.isFinite(left) || !Number.isFinite(top)) return;
  const all = savedPositions();
  const prev = all[key];
  if (prev && prev.left === Math.round(left) && prev.top === Math.round(top)) return;
  game.settings.set(MODULE_ID, SETTINGS.HUD_POSITIONS,
    { ...all, [key]: { left: Math.round(left), top: Math.round(top) } });
}

/** The move tabs and the portrait reach this far out of a HUD's left side. */
const HUD_OVERHANG = 60;

/** Where the user left a HUD; null when it was never moved. */
function movedPosition(key) {
  const { left, top } = savedPositions()[key] ?? {};
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
  // Earlier versions saved the default place as soon as a HUD opened.
  const base = PlayerHUD.DEFAULT_OPTIONS.position;
  return left === base.left && top === base.top ? null : { left, top };
}

/** The default spot, cascaded past the HUDs already open and clear of the scene strip. */
function defaultPosition() {
  const base   = PlayerHUD.DEFAULT_OPTIONS.position;
  const offset = 32 * ([...playerHudRegistry.values()].filter(h => h.rendered).length % 10);
  return clearOfStrip({ left: base.left + offset, top: base.top + offset }, { overhang: HUD_OVERHANG });
}
