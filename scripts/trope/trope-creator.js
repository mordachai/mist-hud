/**
 * TropeCreator — the creator dialog (docs/trope-plan.md § 8), for GM and players.
 *
 * 1. Pick a trope (every loaded Item compendium plus world items of type
 *    `mist-hud.trope`, filtered by the active game, with search), or open
 *    already on one.
 * 2. Choose: the "Choose One" groups, the loadout alternatives, and either
 *    the new hero's name / portrait (Create hero) or the character that gets
 *    the trope (Apply to…).
 * 3. Apply: builds `selections` and calls applyTrope.
 *
 * Not a form (the window frame of the trope sheet is one, which breaks
 * styleSystemSheet); the per-game look is toggled on this.element like the
 * trope sheet's.
 */
import { MODULE_ID, getActiveSystem } from "../constants.js";
import { externalStyleOn } from "../settings.js";
import { TROPE_TYPE } from "./trope-data.js";
import { applyTrope } from "./apply-trope.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const TEMPLATE = `modules/${MODULE_ID}/templates/trope/trope-creator.hbs`;
const PLACEHOLDER_ART = /(item-bag|mystery-man)\.svg$/;
const DEFAULT_PORTRAIT = "icons/svg/mystery-man.svg";

const L = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
const safe = fn => { try { return fn(); } catch { return null; } };

export const TROPE_CREATOR_TEMPLATES = [TEMPLATE];

/** Can this user create character actors? (some worlds only let the GM) */
export function canCreateHero() {
  return !!safe(() => CONFIG.Actor.documentClass.canUserCreate(game.user));
}

export class TropeCreator extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "mh-trope-creator",
    classes: ["mh-trope-creator", "app", "window-app", "city-of-mist", "sheet", "item"],
    position: { width: 540, height: 700 },
    window: { resizable: true, icon: false, title: "MistHUD.trope.creator.title" },
    actions: {
      pickTrope: TropeCreator.#onPickTrope,
      back: TropeCreator.#onBack,
      pickPortrait: TropeCreator.#onPickPortrait,
      submit: TropeCreator.#onSubmit,
    },
  };

  static PARTS = {
    body: { template: TEMPLATE, scrollable: [".mh-tc-scroll", ".mh-tc-list"] },
  };

  #trope = null;       // the chosen trope item
  #fromPick = false;   // reached through the list: Back returns to it
  #mode = "create";    // "create" | "apply"
  #tropes = null;      // cached list for the pick step
  #query = "";
  #allGames = false;
  #name = "";
  #img = "";
  #actorUuid = "";
  #choices = [];       // per group: [uuid…]
  #groups = {};        // loadout group → loadout index
  #busy = false;
  #kitCache = new Map();

  /**
   * @param {object} [options]
   * @param {Item|string} [options.trope]   trope item or its uuid: opens on the choose step
   * @param {"create"|"apply"} [options.mode]
   * @param {Actor} [options.actor]         preselected character for "apply"
   */
  constructor({ trope = null, mode = "create", actor = null, picks = null, ...options } = {}) {
    super(options);
    this.#mode = mode === "apply" ? "apply" : "create";
    this.#actorUuid = actor?.uuid ?? "";
    if (trope?.type === TROPE_TYPE) {
      this.#setTrope(trope);
      // Picks made on the trope sheet (choices per group, loadout group → index)
      if (picks?.choices) this.#choices = this.#choices.map((def, i) => (picks.choices[i]?.length ? [...picks.choices[i]] : def));
      if (picks?.groups) Object.assign(this.#groups, picks.groups);
    }
  }

  get title() { return L(this.#mode === "apply" ? "MistHUD.trope.creator.titleApply" : "MistHUD.trope.creator.title"); }

  // ── State ─────────────────────────────────────────────────────────────────

  #setTrope(trope) {
    this.#trope = trope;
    this.#name = trope.name;
    this.#img = "";
    this.#choices = trope.system.choices.map(c => c.options.slice(0, Math.max(1, c.pick)));
    this.#groups = {};
    trope.system.loadout.forEach((e, i) => { if (e.group && !(e.group in this.#groups)) this.#groups[e.group] = i; });
  }

  async #loadTropes() {
    if (this.#tropes) return this.#tropes;
    const list = [];
    const add = (doc, source) => list.push({
      uuid: doc.uuid, name: doc.name, img: doc.img, system: doc.system?.system ?? "any", source,
    });
    for (const item of game.items) if (item.type === TROPE_TYPE && item.visible) add(item, L("MistHUD.trope.creator.world"));
    for (const pack of game.packs) {
      if (pack.documentName !== "Item" || !pack.visible) continue;
      const index = await pack.getIndex().catch(() => []);
      for (const entry of index) {
        if (entry.type !== TROPE_TYPE) continue;
        const doc = await pack.getDocument(entry._id).catch(() => null);
        if (doc) add(doc, pack.title);
      }
    }
    list.sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
    return (this.#tropes = list);
  }

  async #kitInfo(uuid) {
    if (this.#kitCache.has(uuid)) return this.#kitCache.get(uuid);
    const kit = await fromUuid(uuid).catch(() => null);
    let info = { uuid, broken: true };
    if (kit?.type === "themekit") {
      const book = safe(() => kit.themebook);
      info = { uuid, broken: false, name: kit.name, book: book?.type === "themebook" ? (book.displayedName ?? book.name) : "" };
    }
    this.#kitCache.set(uuid, info);
    return info;
  }

  #actorOptions() {
    const found = new Map();
    const add = a => {
      if (!a || a.type !== "character" || !a.isOwner || found.has(a.uuid)) return;
      found.set(a.uuid, { uuid: a.uuid, name: a.isToken ? `${a.name} (${L("MistHUD.trope.creator.token")})` : a.name });
    };
    safe(() => canvas.tokens?.controlled)?.forEach(t => add(t.actor));
    add(game.user.character);
    game.actors.forEach(add);
    return [...found.values()];
  }

  // ── Context ───────────────────────────────────────────────────────────────

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.picking = !this.#trope;
    context.mode = this.#mode;
    context.busy = this.#busy;
    if (context.picking) return Object.assign(context, await this.#pickContext());
    return Object.assign(context, await this.#chooseContext());
  }

  async #pickContext() {
    const active = getActiveSystem();
    const all = await this.#loadTropes();
    const tropes = all
      .filter(t => this.#allGames || t.system === "any" || t.system === active)
      .map(t => ({
        ...t,
        game: t.system === "any" ? "" : L(`MistHUD.trope.system.${t.system}`),
        showImg: !!t.img && !PLACEHOLDER_ART.test(t.img),
        search: `${t.name} ${t.source}`.toLowerCase(),
      }));
    return { tropes, query: this.#query, allGames: this.#allGames };
  }

  async #chooseContext() {
    const trope = this.#trope;
    const sys = trope.system;
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const fixed = await Promise.all(sys.fixed.map(u => this.#kitInfo(u)));
    const choices = await Promise.all(sys.choices.map(async (c, i) => {
      const picked = this.#choices[i] ?? [];
      const pick = Math.max(1, c.pick);
      const full = picked.length >= pick;
      const options = await Promise.all(c.options.map(async uuid => {
        const info = await this.#kitInfo(uuid);
        const checked = picked.includes(uuid);
        return { ...info, checked, disabled: info.broken || (!checked && full && pick > 1) };
      }));
      return { index: i, label: c.label, pick, multi: pick > 1, options, count: picked.length };
    }));
    // Loadout: alternatives (same non-empty group) are a radio; the rest is listed.
    const entry = (e, i) => ({ index: i, name: e.name, description: e.description, weaknesses: e.weaknesses });
    const groups = [];
    const plain = [];
    const byGroup = new Map();
    sys.loadout.forEach((e, i) => {
      if (!e.name?.trim() && !e.description?.trim()) return;
      if (!e.group) return plain.push(entry(e, i));
      if (!byGroup.has(e.group)) { const g = { id: groups.length, group: e.group, options: [] }; byGroup.set(e.group, g); groups.push(g); }
      byGroup.get(e.group).options.push({ ...entry(e, i), checked: this.#groups[e.group] === i });
    });
    const art = trope.img && !PLACEHOLDER_ART.test(trope.img) ? trope.img : "";
    const TE = TextEditor;
    const create = this.#mode === "create";
    const actors = create ? [] : this.#actorOptions();
    if (!create && !actors.some(a => a.uuid === this.#actorUuid)) this.#actorUuid = actors[0]?.uuid ?? "";
    return {
      tropeName: trope.name,
      description: sys.description ? await TE.enrichHTML(sys.description, { relativeTo: trope }) : "",
      fixed, choices, loadoutGroups: groups, loadoutPlain: plain,
      loadoutLabel: L(sys.system === "legend" ? "MistHUD.trope.read.backpack" : "MistHUD.trope.read.loadout"),
      hasLoadout: !!(groups.length || plain.length),
      create, name: this.#name,
      portrait: this.#img || art || DEFAULT_PORTRAIT,
      canCreate: canCreateHero(),
      actors: actors.map(a => ({ ...a, selected: a.uuid === this.#actorUuid })),
      noActors: !create && !actors.length,
      fromPick: this.#fromPick,
      ready: create ? (canCreateHero() && !!this.#name.trim()) : !!this.#actorUuid,
      choicesDone: choices.every(c => c.count >= Math.min(c.pick, c.options.filter(o => !o.broken).length)),
    };
  }

  // ── Render / events ───────────────────────────────────────────────────────

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.element.classList.toggle("mh-themed-sheet", externalStyleOn());
    const root = this.element;
    const refresh = () => this.render();
    root.querySelector("form")?.addEventListener("submit", ev => ev.preventDefault());

    root.querySelector('[data-field="query"]')?.addEventListener("input", ev => {
      this.#query = ev.currentTarget.value;
      const q = this.#query.trim().toLowerCase();
      let shown = 0;
      root.querySelectorAll(".mh-tc-list li[data-search]").forEach(li => {
        const hit = !q || li.dataset.search.includes(q);
        li.hidden = !hit;
        if (hit) shown++;
      });
      root.querySelector(".mh-tc-nomatch")?.toggleAttribute("hidden", shown > 0);
    });
    root.querySelector('[data-field="query"]')?.dispatchEvent(new Event("input"));
    root.querySelector('[data-field="allGames"]')?.addEventListener("change", ev => {
      this.#allGames = ev.currentTarget.checked;
      refresh();
    });

    root.querySelectorAll('[data-field="mode"]').forEach(el => el.addEventListener("change", ev => {
      this.#mode = ev.currentTarget.value;
      refresh();
    }));
    root.querySelector('[data-field="name"]')?.addEventListener("input", ev => {
      this.#name = ev.currentTarget.value;
      this.#syncSubmit();
    });
    root.querySelector('[data-field="actor"]')?.addEventListener("change", ev => {
      this.#actorUuid = ev.currentTarget.value;
      this.#syncSubmit();
    });
    root.querySelectorAll("[data-choice]").forEach(el => el.addEventListener("change", ev => {
      const input = ev.currentTarget;
      const i = Number(input.dataset.choice);
      const group = this.#trope.system.choices[i];
      const pick = Math.max(1, group.pick);
      let list = this.#choices[i] ?? [];
      if (pick === 1) list = [input.value];
      else if (input.checked) list = [...list, input.value].slice(-pick);
      else list = list.filter(u => u !== input.value);
      this.#choices[i] = list;
      refresh();
    }));
    root.querySelectorAll("[data-lgroup]").forEach(el => el.addEventListener("change", ev => {
      this.#groups[ev.currentTarget.dataset.lgroup] = Number(ev.currentTarget.value);
    }));
  }

  /** Enable / disable the primary button without a full render (keeps the typing caret). */
  #syncSubmit() {
    const button = this.element.querySelector('[data-action="submit"]');
    if (!button) return;
    const ok = this.#mode === "create" ? (canCreateHero() && !!this.#name.trim()) : !!this.#actorUuid;
    button.disabled = !ok || this.#busy;
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  static async #onPickTrope(event, target) {
    const trope = await fromUuid(target.dataset.uuid).catch(() => null);
    if (!trope) return;
    this.#fromPick = true;
    this.#setTrope(trope);
    this.render();
  }

  static #onBack() {
    this.#trope = null;
    this.render();
  }

  static #onPickPortrait() {
    const FilePicker = foundry.applications.apps.FilePicker.implementation;
    new FilePicker({
      type: "image",
      current: this.#img,
      callback: path => { this.#img = path; this.render(); },
    }).browse();
  }

  /** The selections applyTrope reads (see apply-trope.js). */
  #selections() {
    return { choices: this.#choices.map(list => [...list]), groups: { ...this.#groups } };
  }

  static async #onSubmit() {
    if (this.#busy || !this.#trope) return;
    const create = this.#mode === "create";
    if (create && !canCreateHero()) { ui.notifications.warn(L("MistHUD.trope.creator.cannotCreate")); return; }
    this.#busy = true;
    this.render();
    let actor = null;
    let made = false;
    try {
      if (create) {
        const art = this.#img || (this.#trope.img && !PLACEHOLDER_ART.test(this.#trope.img) ? this.#trope.img : "");
        const data = {
          name: this.#name.trim() || this.#trope.name,
          type: "character",
          ownership: { default: 0, [game.user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
        };
        if (art) data.img = art;
        actor = await CONFIG.Actor.documentClass.create(data);
        made = !!actor;
      } else {
        actor = await fromUuid(this.#actorUuid).catch(() => null);
        if (actor?.documentName === "Token") actor = actor.actor;
      }
      if (!actor) { ui.notifications.error(L("MistHUD.trope.creator.noActor")); return; }
      const report = await applyTrope(this.#trope, actor, this.#selections());
      if (!report) { if (made) await actor.delete(); return; }
      made = false;
      actor.sheet?.render({ force: true });
      this.close();
    } catch (err) {
      console.error(`${MODULE_ID} | trope creator failed`, err);
      ui.notifications.error(L("MistHUD.trope.creator.failed", { error: err.message }));
      if (made) await actor.delete().catch(() => {});
    } finally {
      this.#busy = false;
      if (this.rendered) this.render();
    }
  }
}

/**
 * Create a character from a trope in one step (the sheet's Create hero button):
 * named after the trope, with its art, and the picks made on the sheet applied.
 * A user who can't create actors gets the creator on "Apply to…" instead.
 * @returns {Promise<Actor|null>}
 */
export async function createHeroFromTrope(trope, picks = null) {
  if (!canCreateHero()) { await openTropeCreator({ trope, mode: "apply", picks }); return null; }
  let actor = null;
  try {
    const data = {
      name: trope.name,
      type: "character",
      ownership: { default: 0, [game.user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
    };
    if (trope.img && !PLACEHOLDER_ART.test(trope.img)) data.img = trope.img;
    actor = await CONFIG.Actor.documentClass.create(data);
    if (!actor) return null;
    const selections = picks ? { choices: picks.choices.map(l => [...l]), groups: { ...picks.groups } } : undefined;
    const report = await applyTrope(trope, actor, selections);
    if (!report) { await actor.delete(); return null; }
    actor.sheet?.render({ force: true });
    return actor;
  } catch (err) {
    console.error(`${MODULE_ID} | create hero failed`, err);
    ui.notifications.error(L("MistHUD.trope.creator.failed", { error: err.message }));
    await actor?.delete().catch(() => {});
    return null;
  }
}

let current = null;

/**
 * Open the creator dialog (one at a time).
 * @param {object} [options]  see the TropeCreator constructor
 */
export async function openTropeCreator(options = {}) {
  if (typeof options.trope === "string") options = { ...options, trope: await fromUuid(options.trope).catch(() => null) };
  if (options.mode !== "apply" && !canCreateHero() && !options.force) {
    // The dialog still opens (a player can switch to "Apply to…"), but say why up front.
    ui.notifications.warn(L("MistHUD.trope.creator.cannotCreate"));
    options = { ...options, mode: "apply" };
  }
  current?.close();
  current = new TropeCreator(options);
  current.render({ force: true });
  return current;
}

export async function preloadCreatorTemplates() {
  await foundry.applications.handlebars.loadTemplates(TROPE_CREATOR_TEMPLATES);
}
