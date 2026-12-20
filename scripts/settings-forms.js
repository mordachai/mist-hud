import { MODULE_ID, SETTINGS, SYSTEM_TOOLTIP, getActiveSystem, tokenTooltipOn, portraitMaskKey } from "./constants.js";
import { TEXT_SIZE, loadStyles, pickedLine, textSize, textSizeKey } from "./scene-strip/strip-style.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const TEMPLATE = "modules/mist-hud/templates/settings-form.hbs";
const get = key => game.settings.get(MODULE_ID, key);
const L = key => game.i18n.localize(key);
const label = id => L(`MistHUD.preferences.${id}`);

// Each choice maps directly to the original settings, so opening or saving
// another field preserves legacy combinations and custom idle times.
function choice(key, title, value, options, updates, hint = "") {
  const choices = {...options};
  if (!(value in choices)) choices[value] = label("existing");
  return {key, name: title, value, hint, updates, options: Object.entries(choices)
    .map(([v, text]) => ({value: v, label: text, selected: v === value}))};
}

/**
 * Two choices are a switch, not a list (user, 2026-12-20). On / Off is a plain
 * one; two named choices stand at its sides, the second one being "on".
 * @returns {object|null} null for a field of any other kind
 */
function switchOf({ name, value, options }) {
  if (options?.length !== 2) return null;
  const plain = options.findIndex(o => o.label === label("on"));
  const on    = options[plain < 0 ? 1 : plain];
  const off   = options.find(o => o !== on);
  const names = plain < 0 ? { off: off.label, on: on.label, title: `${name}: ${on.label}` } : null;
  return { on: on.value, off: off.value, checked: value === on.value, names };
}

/** A registered setting with choices, as one field (null if not registered). */
function registeredChoice(key, showHint = false) {
  const setting = game.settings.settings.get(`${MODULE_ID}.${key}`);
  if (!setting?.choices) return null;
  const options = Object.fromEntries(Object.entries(setting.choices).map(([v, text]) => [v, L(text)]));
  return choice(key, L(setting.name), get(key), options, v => ({[key]: v}), showHint ? L(setting.hint) : "");
}

/** A registered Boolean setting, as an On / Off switch (null if not registered). */
function registeredToggle(key) {
  const setting = game.settings.settings.get(`${MODULE_ID}.${key}`);
  if (!setting) return null;
  return choice(key, L(setting.name), get(key) ? "on" : "off", {on: label("on"), off: label("off")},
    v => ({[key]: v === "on"}), L(setting.hint));
}

/**
 * What shows beside a hovered token: our card, the system's tooltip or nothing.
 * On / off is the system's own setting, so changing it there shows here too.
 */
function tokenTooltipField() {
  const key = SETTINGS.TOKEN_TOOLTIP_SOURCE;
  const field = registeredChoice(key, true);
  if (!field || !game.settings.settings.has(SYSTEM_TOOLTIP)) return field;
  const sources = Object.fromEntries(field.options.map(o => [o.value, o.label]));
  return choice(key, field.name, tokenTooltipOn() ? get(key) : "off", {...sources, off: label("off")},
    v => (v === "off" ? {[SYSTEM_TOOLTIP]: false} : {[key]: v, [SYSTEM_TOOLTIP]: true}), field.hint);
}

/**
 * The scene strip's and the token card's text size: a slider, with a line in
 * each game's fonts under it. A GM's is also the one players start with.
 */
function textSizeField() {
  const key  = textSizeKey();
  const size = textSize();
  const name = "MistHUD.settings.sceneTextSize";
  return {
    key, name: L(`${name}.name`), value: size,
    hint: L(`${name}.${key === SETTINGS.SCENE_TEXT_SIZE ? "hintGM" : "hintPlayer"}`),
    range: TEXT_SIZE, scale: size / 100, line: pickedLine(get(SETTINGS.SCENE_UNDERLINE)),
    samples: ["city-of-mist", "legend", "otherscape"].map(system => ({system, name: L(`${name}.games.${system}`)})),
    updates: v => ({[key]: v}),
  };
}

function personalFields() {
  const S = SETTINGS;
  const gm = game.user.isGM;
  const mode = get(S.OPEN_ON_SELECT);
  const active = mode === "always" || (mode === "auto" && !gm);
  const pc = active && get(S.HUD_FOR_PCS);
  const npc = active && gm && get(S.HUD_FOR_NPCS);
  const opening = pc && npc ? "both" : pc ? "pc" : npc ? "npc" : "off";
  const delay = get(S.AUTO_FOLD_DELAY);
  const idle = delay ? (get(S.AUTO_FOLD_CLOSE) ? "close" : "fold") + delay : "stay";
  const hudText = get(S.USE_TEXT_BUTTONS);
  const sheetText = get(S.CARD_SHEET_TEXT_BUTTONS);
  const fields = [
    choice("opening", label("opening"), opening, gm
      ? {off: label("off"), pc: label("pcs"), npc: label("npcs"), both: label("both")}
      : {off: label("off"), pc: label("on")}, v => ({
        [S.HUD_FOR_PCS]: ["pc","both"].includes(v),
        [S.HUD_FOR_NPCS]: ["npc","both"].includes(v),
        [S.OPEN_ON_SELECT]: v === "off" ? "never" : "always",
      }), label(gm ? "openingGM" : "openingPlayer")),
    choice("idle", label("idle"), idle, {
      stay: label("stay"), fold15: label("fold15"), fold30: label("fold30"), close15: label("close15"),
    }, v => ({[S.AUTO_FOLD_CLOSE]: v === "close15", [S.AUTO_FOLD_DELAY]: Number(v.match(/\d+/)?.[0] ?? 0)})),
    choice("moves", label("moves"), hudText !== sheetText ? "mixed" : hudText ? "text" : "art",
      {art: label("art"), text: label("text")}, v => ({[S.USE_TEXT_BUTTONS]: v === "text", [S.CARD_SHEET_TEXT_BUTTONS]: v === "text"})),
  ];
  if (game.modules.get("dice-so-nice")?.active) {
    const legend = getActiveSystem() === "legend";
    const options = {own: label("ownDice"), themed: label("themedDice")};
    if (legend) options.acorn = L("MistHUD.settings.litmDiceType.acorn");
    const value = !get(S.AUTO_DICE_SET) ? "own" : legend && get(S.LITM_DICE_TYPE) === "acorn" ? "acorn" : "themed";
    fields.push(choice("dice", label("dice"), value, options, v => ({
      [S.AUTO_DICE_SET]: v !== "own",
      ...(legend && v !== "own" ? {[S.LITM_DICE_TYPE]: v === "acorn" ? "acorn" : "litm"} : {}),
    })));
  }
  return fields;
}

class MistSettingsForm extends HandlebarsApplicationMixin(ApplicationV2) {

  /** Intro line at the top of the form (lang key). */
  static INTRO = "";

  /** Reuse an open form when launched from either entry point. */
  constructor(options = {}) {
    const open = foundry.applications.instances.get(new.target.DEFAULT_OPTIONS.id);
    if (open instanceof new.target) return open;
    super(options);
  }

  static DEFAULT_OPTIONS = {
    tag: "form",
    // The card sheet's dialog look of the active game (card-sheet-*.css), for all the forms.
    classes: ["mh-settings-form", "mh-cs-dialog", "mh-cs-settings"],
    window: { icon: "fa-solid fa-gear", contentClasses: ["standard-form"] },
    position: { width: 540, height: "auto" },
    form: { handler: MistSettingsForm.#onSubmit, submitOnChange: false, closeOnSubmit: true },
  };

  static PARTS = {
    form:   { template: TEMPLATE },
    footer: { template: "templates/generic/form-footer.hbs" },
  };

  /** Open the form, or bring it forward. */
  static open() {
    const app = new this();
    if (app.rendered) {
      if (app.minimized) app.maximize();
      app.bringToFront();
    } else {
      app.render({ force: true });
    }
    return app;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.intro = L(this.constructor.INTRO);
    this.fields = this.constructor.fields().filter(Boolean);
    for (const field of this.fields) field.toggle = switchOf(field);
    context.fields = this.fields.map(field => ({...field, id: `${this.id}-${field.key}`}));
    context.buttons = [
      { type: "submit", icon: "fa-solid fa-floppy-disk", label: "MistHUD.settingsForm.save" },
    ];
    return context;
  }

  /** Save: only the values that changed, each with its own onChange. */
  static async #onSubmit(event, form, formData) {
    const data = formData.object;
    for (const field of this.fields) {
      const { toggle } = field;
      const value = toggle ? (form.elements[field.key].checked ? toggle.on : toggle.off) : data[field.key];
      if (value === field.value || (field.options && !field.options.some(o => o.value === value))) continue;
      for (const [key, next] of Object.entries(field.updates(value))) {
        // "namespace.key" is another package's setting.
        const path = key.includes(".") ? key.split(".") : [MODULE_ID, key];
        if (game.settings.get(...path) !== next) await game.settings.set(...path, next);
      }
    }
  }
}

/** HUD Settings: how and when the HUDs open, fold and lay out (client settings). */
export class HudSettingsForm extends MistSettingsForm {
  static DEFAULT_OPTIONS = {
    id: "mist-hud-hud-settings",
    window: { title: "MistHUD.settingsForm.hud.title", icon: "fa-solid fa-square-user" },
  };

  static INTRO = "MistHUD.settingsForm.hud.intro";

  static fields = personalFields;
}

export class WorldSettingsForm extends MistSettingsForm {
  static DEFAULT_OPTIONS = {
    id: "mist-hud-world-settings",
    window: {title: "MistHUD.settingsForm.world.title", icon: "fa-solid fa-globe"},
  };
  static INTRO = "MistHUD.settingsForm.world.hint";

  static fields() {
    const S = SETTINGS;
    const status = get(S.ENABLE_STATUS_NOTIFICATIONS);
    const tags = get(S.ENABLE_TAG_NOTIFICATIONS);
    return [
      registeredChoice(S.PC_SHEET_MODE), registeredChoice(S.NPC_SHEET_MODE),
      choice("animations", label("animations"), status !== tags ? "mixed" : tags ? "on" : "off",
        {on: label("on"), off: label("off")}, v => ({
          [S.ENABLE_STATUS_NOTIFICATIONS]: v === "on", [S.ENABLE_TAG_NOTIFICATIONS]: v === "on",
        })),
    ];
  }
}

/**
 * Scene Tags Settings: the scene strip and the token card. What is the world's
 * is for who may change the world's settings; the underline and the text size
 * are each user's.
 */
export class SceneTagsSettingsForm extends MistSettingsForm {
  static DEFAULT_OPTIONS = {
    id: "mist-hud-scene-tags-settings",
    window: { title: "MistHUD.settingsForm.sceneTags.title", icon: "fa-solid fa-tags" },
  };

  static INTRO = "MistHUD.settingsForm.sceneTags.hint";

  static fields() {
    const S = SETTINGS;
    const world = game.user.can("SETTINGS_MODIFY")
      ? [registeredChoice(S.SCENE_TAGS_SOURCE, true), tokenTooltipField(), registeredToggle(S.SCENE_LIMITS)]
      : [];
    return [...world, registeredToggle(S.SCENE_UNDERLINE), textSizeField()];
  }

  async _preFirstRender(context, options) {
    await super._preFirstRender(context, options);
    await loadStyles();   // the samples'
  }

  /** The samples follow the underline's choice, the slider and the number beside it. */
  async _onRender(context, options) {
    await super._onRender(context, options);
    const preview = this.element.querySelector(".mh-ss-preview");
    const picker  = this.element.querySelector("range-picker");
    for (const type of ["input", "change"]) {
      picker?.addEventListener(type, ({ target }) => {
        const size = Math.clamp(Number(target.value) || TEXT_SIZE.min, TEXT_SIZE.min, TEXT_SIZE.max);
        preview.style.setProperty("--mh-ss-scale", size / 100);
      });
    }
    this.element.elements[SETTINGS.SCENE_UNDERLINE]?.addEventListener("change", ({ target }) => {
      preview.style.setProperty("--mh-ss-picked-line", pickedLine(target.checked));
    });
    // Grown with them, the form may reach out of the window; not while the slider is dragged.
    picker?.addEventListener("change", () => this.setPosition());
  }
}

/**
 * Sheet Settings: how the card sheet looks, for this user (client settings;
 * the Hero Shot mask is the active game's own). Opened from the core list and
 * the card sheet's header.
 */
export class SheetSettingsForm extends MistSettingsForm {
  static DEFAULT_OPTIONS = {
    id: "mist-hud-sheet-settings",
    window: { title: "MistHUD.settingsForm.sheet.title", icon: "fa-solid fa-id-card" },
  };

  static INTRO = "MistHUD.settingsForm.sheet.intro";

  static fields() {
    const S = SETTINGS;
    return [
      registeredChoice(S.CARD_SHEET_BAR_POSITION, true),
      registeredToggle(S.CARD_SHEET_TILT),
      registeredChoice(portraitMaskKey(), true),
      registeredToggle(S.CARD_SHEET_TAG_TINTS),
    ];
  }
}
