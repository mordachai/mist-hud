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
 * City of Mist tropes are halves (half-tropes.js, plan § 11): a Mythos or Mist
 * half and a Logos half are picked one after the other (a half with only one
 * candidate is taken at once), then the level and the open steps, over a live
 * list of the four themes; applyHalves builds the character.
 *
 * Not a form (the window frame of the trope sheet is one, which breaks
 * styleSystemSheet); the per-game look is toggled on this.element like the
 * trope sheet's.
 */
import { MODULE_ID, getActiveSystem } from "../constants.js";
import { externalStyleOn } from "../settings.js";
import { TROPE_TYPE } from "./trope-data.js";
import { applyTrope, applyHalves } from "./apply-trope.js";
import { HALF_LEVELS, HALF_THEMES, isHalf, joinHalves } from "./half-tropes.js";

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
      changeHalf: TropeCreator.#onChangeHalf,
      openKit: TropeCreator.#onOpenKit,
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

  // City of Mist: the two halves instead of #trope
  #halves = { first: null, logos: null };
  #picks = { first: [], logos: [] };   // per half, per `choices` group: [uuid…]
  #level = 2;          // themes from the first half
  #slot = null;        // the half being changed ("first" | "logos"), null otherwise
  #kind = "mythos";    // the pick list's Rift / Gatekeeper switch
  #nameTouched = false;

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
    if (trope?.type === TROPE_TYPE && isHalf(trope.system)) {
      this.#setHalf(trope, picks?.choices);
    } else if (trope?.type === TROPE_TYPE) {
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

  /** Put a half in its place, with the picks made on its sheet. */
  #setHalf(trope, choices = null) {
    const slot = trope.system.side === "logos" ? "logos" : "first";
    this.#trope = null;
    this.#slot = null;
    this.#halves[slot] = trope;
    this.#picks[slot] = (choices ?? []).map(list => [...(list ?? [])]);
    if (slot === "first") {
      this.#kind = trope.system.side;
      if (!this.#nameTouched) this.#name = trope.name;
    }
  }

  get #onHalves() { return !!(this.#halves.first || this.#halves.logos); }

  /** The halves that fit a slot, of the same game as the other half. */
  async #candidates(slot) {
    const game = this.#halves[slot === "first" ? "logos" : "first"]?.system.system ?? getActiveSystem();
    return (await this.#loadTropes()).filter(t => isHalf(t)
      && (t.side === "logos") === (slot === "logos")
      && (game === "any" || t.system === "any" || t.system === game));
  }

  /**
   * What the pick list is for: "any" (a trope to start with), "first" / "logos"
   * (a half), or null when everything is chosen. A missing half with a single
   * candidate is taken without asking.
   */
  async #pickSlot() {
    if (this.#slot) return this.#slot;
    if (this.#trope) return null;
    if (!this.#onHalves) return "any";
    for (const slot of ["first", "logos"]) {
      if (this.#halves[slot]) continue;
      const found = await this.#candidates(slot);
      const only = found.length === 1 ? await fromUuid(found[0].uuid).catch(() => null) : null;
      if (!only) return slot;
      this.#setHalf(only);
    }
    return null;
  }

  async #loadTropes() {
    if (this.#tropes) return this.#tropes;
    const list = [];
    const add = (doc, source) => list.push({
      uuid: doc.uuid, name: doc.name, img: doc.img, system: doc.system?.system ?? "any",
      side: doc.system?.side ?? "", source,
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
    const slot = await this.#pickSlot();
    context.picking = !!slot;
    context.mode = this.#mode;
    context.busy = this.#busy;
    if (context.picking) return Object.assign(context, await this.#pickContext(slot));
    return Object.assign(context, await (this.#onHalves ? this.#halvesContext() : this.#chooseContext()));
  }

  async #pickContext(slot) {
    const active = getActiveSystem();
    // The first list offers whole tropes and first halves; the Logos half comes after.
    const pool = slot === "any"
      ? (await this.#loadTropes()).filter(t => t.side !== "logos" && (this.#allGames || t.system === "any" || t.system === active))
      : await this.#candidates(slot);
    // Rift or Gatekeeper: asked only when both are there
    const kinds = ["mythos", "mist"].every(side => pool.some(t => t.side === side))
      ? ["mythos", "mist"].map(side => ({ side, label: L(`MistHUD.trope.creator.kind.${side}`), checked: side === this.#kind }))
      : [];
    const tropes = pool
      .filter(t => !kinds.length || !t.side || t.side === this.#kind)
      .map(t => ({
        ...t,
        game: [
          t.system === "any" || slot !== "any" ? "" : L(`MistHUD.trope.system.${t.system}`),
          t.side ? L(`MistHUD.trope.side.${t.side}`) : "",
        ].filter(Boolean).join(" · "),
        showImg: !!t.img && !PLACEHOLDER_ART.test(t.img),
        search: `${t.name} ${t.source}`.toLowerCase(),
      }));
    return {
      tropes, kinds, query: this.#query, allGames: this.#allGames, anyTrope: slot === "any",
      heading: L(`MistHUD.trope.creator.${{ any: "pick", first: "pickFirst", logos: "pickLogos" }[slot]}`),
      emptyText: L(slot === "any" ? "MistHUD.trope.creator.noTropes" : "MistHUD.trope.creator.noHalf"),
      canBack: !!this.#slot || (slot !== "any" && this.#fromPick),
    };
  }

  /** A half as joinHalves reads it, without the missing kits of its choices. */
  async #halfData(slot) {
    const trope = this.#halves[slot];
    const { side, fixed, choices } = trope.system.toObject();
    for (const choice of choices) {
      const infos = await Promise.all(choice.options.map(u => this.#kitInfo(u)));
      choice.options = infos.filter(i => !i.broken).map(i => i.uuid);
    }
    return { name: trope.name, side, fixed, choices };
  }

  /** Two halves: their cards, the level and the four themes they give now. */
  async #halvesContext() {
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const { first, logos } = this.#halves;
    const data = { first: await this.#halfData("first"), logos: await this.#halfData("logos") };
    const joined = joinHalves(data.first, data.logos, this.#level, this.#picks);
    const steps = await Promise.all(joined.steps.map(async (s, i) => {
      const side = data[s.half].side;
      const options = s.open ? await Promise.all(s.options.map(u => this.#kitInfo(u))) : [];
      return {
        number: i + 1, half: s.half, group: s.group, slot: s.slot, open: s.open, label: s.label,
        side, sideLabel: L(`MistHUD.trope.side.${side}`),
        kit: s.uuid ? await this.#kitInfo(s.uuid) : { broken: true },
        options: options.map(o => ({ ...o, selected: o.uuid === s.uuid })),
      };
    }));
    const halves = await Promise.all([["first", first], ["logos", logos]].map(async ([slot, t]) => ({
      slot, name: t.name, side: t.system.side, sideLabel: L(`MistHUD.trope.side.${t.system.side}`),
      img: this.#artOf(t),
      description: t.system.description ? await TextEditor.enrichHTML(t.system.description, { relativeTo: t }) : "",
      canChange: (await this.#candidates(slot)).length > 1,
    })));
    const kind = data.first.side;
    const found = steps.filter(s => !s.kit.broken).length;
    return {
      halves, steps,
      levels: HALF_LEVELS.map(n => ({
        value: n, checked: n === this.#level, label: L(`MistHUD.trope.level.${kind}.${n}`),
        split: L("MistHUD.trope.creator.split", { n, side: L(`MistHUD.trope.side.${kind}`), m: HALF_THEMES - n, logos: L("MistHUD.trope.side.logos") }),
      })),
      incomplete: found < HALF_THEMES ? L("MistHUD.trope.incomplete", { n: found, total: HALF_THEMES }) : "",
      ...this.#heroContext(this.#artOf(first) || this.#artOf(logos)),
      choicesDone: true,
    };
  }

  #artOf(trope) {
    return trope?.img && !PLACEHOLDER_ART.test(trope.img) ? trope.img : "";
  }

  /** The new hero's name and portrait, or the character that gets the trope. */
  #heroContext(art) {
    const create = this.#mode === "create";
    const actors = create ? [] : this.#actorOptions();
    if (!create && !actors.some(a => a.uuid === this.#actorUuid)) this.#actorUuid = actors[0]?.uuid ?? "";
    return {
      create, name: this.#name,
      portrait: this.#img || art || DEFAULT_PORTRAIT,
      canCreate: canCreateHero(),
      actors: actors.map(a => ({ ...a, selected: a.uuid === this.#actorUuid })),
      noActors: !create && !actors.length,
      fromPick: this.#fromPick,
      ready: create ? (canCreateHero() && !!this.#name.trim()) : !!this.#actorUuid,
    };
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
    return {
      tropeName: trope.name,
      description: sys.description ? await TextEditor.enrichHTML(sys.description, { relativeTo: trope }) : "",
      fixed, choices, loadoutGroups: groups, loadoutPlain: plain,
      loadoutLabel: L(sys.system === "legend" ? "MistHUD.trope.read.backpack" : "MistHUD.trope.read.loadout"),
      hasLoadout: !!(groups.length || plain.length),
      ...this.#heroContext(this.#artOf(trope)),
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
      this.#nameTouched = true;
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
    // City of Mist halves: Rift / Gatekeeper, the level, and the open steps
    root.querySelectorAll('[data-field="kind"]').forEach(el => el.addEventListener("change", ev => {
      this.#kind = ev.currentTarget.value;
      refresh();
    }));
    root.querySelectorAll('[data-field="level"]').forEach(el => el.addEventListener("change", ev => {
      this.#level = Number(ev.currentTarget.value);
      refresh();
    }));
    root.querySelectorAll("select[data-step]").forEach(el => el.addEventListener("change", ev => {
      const { half, group, slot } = ev.currentTarget.dataset;
      (this.#picks[half][group] ??= [])[slot] = ev.currentTarget.value;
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
    if (!this.#onHalves) this.#fromPick = true;
    this.#query = "";
    if (isHalf(trope.system)) this.#setHalf(trope);
    else this.#setTrope(trope);
    this.render();
  }

  static #onBack() {
    if (this.#slot) this.#slot = null; // changing a half: keep the one it had
    else {
      this.#trope = null;
      this.#halves = { first: null, logos: null };
      this.#picks = { first: [], logos: [] };
    }
    this.#query = "";
    this.render();
  }

  static #onChangeHalf(event, target) {
    this.#slot = target.dataset.slot;
    this.#query = "";
    this.render();
  }

  static async #onOpenKit(event, target) {
    const kit = await fromUuid(target.dataset.uuid).catch(() => null);
    kit?.sheet?.render({ force: true });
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
    const { first, logos } = this.#halves;
    if (this.#busy || !(this.#trope || (first && logos))) return;
    const create = this.#mode === "create";
    if (create && !canCreateHero()) { ui.notifications.warn(L("MistHUD.trope.creator.cannotCreate")); return; }
    this.#busy = true;
    this.render();
    let actor = null;
    let made = false;
    try {
      if (create) {
        const art = this.#img || this.#artOf(this.#trope) || this.#artOf(first) || this.#artOf(logos);
        const data = {
          name: this.#name.trim() || (this.#trope ?? first).name,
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
      const report = this.#trope
        ? await applyTrope(this.#trope, actor, this.#selections())
        : await applyHalves({
          first: await this.#halfData("first"), logos: await this.#halfData("logos"), level: this.#level, picks: this.#picks,
        }, actor);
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
 * A user who can't create actors gets the creator on "Apply to…" instead, and a
 * half (City of Mist) the creator, which asks for the rest.
 * @returns {Promise<Actor|null>}
 */
export async function createHeroFromTrope(trope, picks = null) {
  if (isHalf(trope.system)) { await openTropeCreator({ trope, picks }); return null; }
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
