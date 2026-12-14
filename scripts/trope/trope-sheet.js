/**
 * TropeSheet — the sheet of the module item subtype `mist-hud.trope`
 * (docs/trope-plan.md § 5). Phase 2: the edit view only; the book-style read
 * view (locked) is phase 3.
 *
 * Kits are UUID references: a themekit dropped on a zone adds its uuid to the
 * fixed list or to a "Choose One" group. Every change writes through the
 * document; arrays are rebuilt from the form rows.
 */
import { MODULE_ID } from "../constants.js";
import { externalStyleOn } from "../settings.js";
import { formatNpcBiography } from "../npc-helpers.js";
import { TROPE_SIDES, TROPE_SYSTEMS, TROPE_TYPE } from "./trope-data.js";
import { HALF_LEVELS, isHalf, stepLevels } from "./half-tropes.js";
import { createHeroFromTrope } from "./trope-creator.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;

const TEMPLATE_DIR = `modules/${MODULE_ID}/templates/trope`;
export const TROPE_TEMPLATES = ["trope-sheet", "trope-kit-chip", "trope-read", "trope-kit-read"].map(n => `${TEMPLATE_DIR}/${n}.hbs`);

const L = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
const safe = fn => { try { return fn(); } catch { return null; } };

/** `{0: a, 1: b}` (an expanded form) or an array → array. */
const toArray = v => (Array.isArray(v) ? v : Object.keys(v ?? {}).sort((a, b) => a - b).map(k => v[k]));

/** Games whose tropes are always a whole character. */
const WHOLE_ONLY = ["otherscape", "legend"];

/** "Touched, Borderliner": the levels that use a half's step (0-based). The Logos half names the Rift ones. */
function levelsLabel(side, index) {
  const levels = stepLevels(side, index);
  if (!levels.length) return L("MistHUD.trope.read.unused");
  if (levels.length === HALF_LEVELS.length) return L("MistHUD.trope.read.allLevels");
  return levels.map(n => L(`MistHUD.trope.level.${side === "mist" ? "mist" : "mythos"}.${n}`)).join(", ");
}

export class TropeSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
  static DEFAULT_OPTIONS = {
    tag: "div",
    classes: ["mh-trope-sheet", "app", "window-app", "city-of-mist", "sheet", "item"],
    position: { width: 580, height: 720 },
    window: { resizable: true, icon: false },
    actions: {
      addChoice: TropeSheet.#onAddChoice,
      removeChoice: TropeSheet.#onRemoveChoice,
      removeKit: TropeSheet.#onRemoveKit,
      openKit: TropeSheet.#onOpenKit,
      addLoadout: TropeSheet.#onAddLoadout,
      removeLoadout: TropeSheet.#onRemoveLoadout,
      toggleLock: TropeSheet.#onToggleLock,
      createHero: TropeSheet.#onCreateHero,
      pickKit: TropeSheet.#onPickKit,
      pickAlt: TropeSheet.#onPickAlt,
      addShared: TropeSheet.#onAddShared,
      removeShared: TropeSheet.#onRemoveShared,
    },
  };

  static PARTS = {
    body: { template: TROPE_TEMPLATES[0], scrollable: [".mh-trope-body"] },
  };

  // ── Lock: a world trope opens unlocked, a compendium one locked ──────────
  // The state belongs to the open window and is never saved; a trope that
  // can't be edited is always locked.

  #locked = null;

  get locked() {
    if (!this.isEditable) return true;
    this.#locked ??= true;
    return this.#locked;
  }

  // ── Picks: the locked view's "Choose One" groups and loadout alternatives are
  // selectable; Create hero opens the creator on them. Window state, never saved.

  #picks = null;

  /** The picks, kept in step with the trope (a removed kit drops out; an empty group takes its default). */
  #currentPicks() {
    const sys = this.document.system;
    const old = this.#picks;
    const choices = sys.choices.map((c, i) => {
      const keep = (old?.choices[i] ?? []).filter(u => c.options.includes(u));
      return keep.length ? keep : c.options.slice(0, Math.max(1, c.pick));
    });
    const groups = {};
    sys.loadout.forEach((e, i) => {
      if (!e.group) return;
      const was = old?.groups[e.group];
      groups[e.group] = (was !== undefined && sys.loadout[was]?.group === e.group) ? was : (e.group in groups ? groups[e.group] : i);
    });
    return (this.#picks = { choices, groups });
  }

  static #onPickKit(event, target) {
    const picks = this.#currentPicks();
    const i = Number(target.dataset.choice);
    const pick = Math.max(1, this.document.system.choices[i]?.pick ?? 1);
    const uuid = target.dataset.uuid;
    let list = picks.choices[i] ?? [];
    if (pick === 1) list = [uuid];
    else if (list.includes(uuid)) list = list.filter(u => u !== uuid);
    else list = [...list, uuid].slice(-pick);
    picks.choices[i] = list;
    this.render();
  }

  static #onPickAlt(event, target) {
    this.#currentPicks().groups[target.dataset.group] = Number(target.dataset.index);
    this.render();
  }

  static #onCreateHero() {
    return createHeroFromTrope(this.document, this.#currentPicks());
  }

  static #onToggleLock() {
    document.activeElement?.blur?.();
    this.#locked = !this.locked;
    this.render();
  }

  /**
   * The system sheets' header keys: SHEET, LOCK, CLOSE as `.header-button`s,
   * which every game's External Style file already styles. The V2 frame
   * gives icon-only controls, so they are relabelled once; the lock is ours.
   */
  #syncHeaderButtons() {
    const header = this.element.querySelector(".window-header");
    if (!header) return;
    const key = (el, icon, label, extra = "") => {
      if (el.dataset.mhKey) return;
      el.dataset.mhKey = "1";
      el.className = `header-button ${extra}`.trim();
      el.innerHTML = `<i class="fa-solid ${icon}" inert></i> ${foundry.utils.escapeHTML(label)}`;
    };
    // ⋮ and copy-uuid: links like the system sheets' `.document-id-link`, which the games style
    for (const el of header.querySelectorAll('button.header-control[data-action="toggleControls"], button.header-control[data-action="copyUuid"]')) {
      const link = document.createElement("a");
      for (const { name, value } of el.attributes) if (name !== "class" && name !== "type") link.setAttribute(name, value);
      link.className = "document-id-link";
      link.innerHTML = `<i class="fa-solid ${el.dataset.action === "copyUuid" ? "fa-passport" : "fa-ellipsis-vertical"}" inert></i>`;
      el.replaceWith(link);
    }
    const sheet = header.querySelector('[data-action="configureSheet"]');
    const close = header.querySelector('[data-action="close"]');
    if (sheet) key(sheet, "fa-gear", L("MistHUD.trope.header.sheet"));
    if (close) key(close, "fa-xmark", L("MistHUD.trope.header.close"), "close");
    header.querySelector(".mh-trope-lock-head")?.remove();
    if (!this.isEditable) return;
    const locked = this.locked;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "header-button mh-trope-lock-head";
    button.dataset.action = "toggleLock";
    button.dataset.tooltip = locked ? "MistHUD.itemLock.unlockHint" : "MistHUD.itemLock.lockHint";
    button.innerHTML = `<i class="fa-solid ${locked ? "fa-lock" : "fa-lock-open"}" inert></i> ${foundry.utils.escapeHTML(L(locked ? "MistHUD.itemLock.unlock" : "MistHUD.itemLock.lock"))}`;
    (close ?? header.lastElementChild)?.before(button);
  }

  // ── Context ───────────────────────────────────────────────────────────────

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const item = this.document;
    const system = item.system;
    const kitChip = async uuid => {
      const kit = await fromUuid(uuid).catch(() => null);
      if (!kit || kit.type !== "themekit") return { uuid, broken: true };
      const book = safe(() => kit.themebook);
      return {
        uuid, broken: false, name: kit.name,
        book: book?.type === "themebook" ? (book.displayedName ?? book.name) : "",
      };
    };
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const fixed = await Promise.all(system.fixed.map(kitChip));
    const picks = this.#currentPicks();
    const choices = await Promise.all(system.choices.map(async (c, i) => ({
      index: i, label: c.label, pick: c.pick, multi: c.pick > 1,
      options: (await Promise.all(c.options.map(kitChip))).map(o => ({ ...o, picked: picks.choices[i].includes(o.uuid) })),
    })));
    // City of Mist: a half's kits and groups are numbered steps, each used from some level on
    const half = isHalf(system);
    if (half) {
      let index = 0;
      for (const kit of fixed) Object.assign(kit, { step: index + 1, levels: levelsLabel(system.side, index++) });
      for (const choice of choices) {
        const last = index + Math.max(1, choice.pick);
        Object.assign(choice, { step: choice.pick > 1 ? `${index + 1}–${last}` : index + 1, levels: levelsLabel(system.side, index) });
        index = last;
      }
    }
    return Object.assign(context, {
      half,
      showSide: half || !WHOLE_ONLY.includes(system.system),
      sides: Object.fromEntries(TROPE_SIDES.map(s => [s, `MistHUD.trope.side.${s || "whole"}`])),
      locked: this.locked,
      editable: this.isEditable,
      ...this.#readContext(system, fixed, choices),
      name: item.name,
      img: item.img,
      system: { ...system.toObject() },
      systems: Object.fromEntries(TROPE_SYSTEMS.map(s => [s, `MistHUD.trope.system.${s}`])),
      kinds: { weakness: "MistHUD.trope.kind.weakness", note: "MistHUD.trope.kind.note" },
      enrichedDescription: formatNpcBiography(await TextEditor.enrichHTML(system.description ?? "", { secrets: item.isOwner, relativeTo: item })),
      fixed,
      choices,
      loadout: system.loadout.map((e, i) => ({
        number: i + 1, name: e.name, description: e.description, group: e.group,
        weaknessesText: e.weaknesses.join("\n"),
      })),
      sharedTags: system.sharedTags.map(s => ({
        name: s.name, kind: s.kind, membersText: s.members.map(m => m + 1).join(", "),
      })),
    });
  }

  /** What the locked (read) view shows, as the book prints it. */
  #readContext(system, fixed, choices) {
    const has = v => typeof v === "string" && v.trim() !== "";
    const item = this.document;
    const meta = [
      has(system.system) && system.system !== "any" ? L(`MistHUD.trope.system.${system.system}`) : "",
      isHalf(system) ? L(`MistHUD.trope.side.${system.side}`) : "",
      has(system.sourceBook)
        ? (has(system.sourcePage) ? L("MistHUD.trope.read.bookPage", { book: system.sourceBook, page: system.sourcePage }) : system.sourceBook) : "",
    ].filter(Boolean);
    // Entries sharing a `group` are alternatives: one row, "A or B".
    const rows = [];
    const grouped = new Map();
    const groupPicks = this.#currentPicks().groups;
    system.loadout.forEach((e, i) => {
      if (!has(e.name) && !has(e.description)) return;
      const entry = { name: e.name, description: e.description, weaknesses: e.weaknesses, index: i, picked: groupPicks[e.group] === i };
      if (!e.group) return rows.push({ options: [entry] });
      if (!grouped.has(e.group)) { grouped.set(e.group, { group: e.group, options: [] }); rows.push(grouped.get(e.group)); }
      grouped.get(e.group).options.push(entry);
    });
    rows.forEach(r => { r.alt = r.options.length > 1; });
    const names = idx => system.loadout[idx]?.name;
    const sharedRead = system.sharedTags.filter(t => has(t.name)).map(t => ({
      name: t.name, weak: t.kind === "weakness",
      members: t.members.map(names).filter(Boolean).join(", "),
    }));
    const kitCount = fixed.length + choices.reduce((n, c) => n + c.options.length, 0);
    return {
      meta,
      readImg: !!item.img && !/(item-bag|mystery-man)\.svg$/.test(item.img),
      loadoutRows: rows,
      sharedRead,
      loadoutLabel: L(system.system === "legend" ? "MistHUD.trope.read.backpack" : "MistHUD.trope.read.loadout"),
      empty: !has(system.description) && !kitCount && !rows.length,
    };
  }

  // ── Form ──────────────────────────────────────────────────────────────────

  static async #onSubmit(event, form, formData) {
    const data = foundry.utils.expandObject(formData.object);
    const sys = this.document.system;
    const s = data.system ?? {};
    const lines = text => String(text ?? "").split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const update = {
      name: data.name || this.document.name,
      "system.system": s.system,
      "system.sourceBook": s.sourceBook ?? "",
      "system.sourcePage": s.sourcePage ?? "",
      "system.choices": toArray(s.choices).map((c, i) => ({
        label: c.label ?? "",
        pick: Math.max(1, Math.round(Number(c.pick)) || 1),
        options: sys.choices[i]?.options ?? [],
      })),
      "system.loadout": toArray(s.loadout).map(e => ({
        name: e.name ?? "", description: e.description ?? "", group: (e.group ?? "").trim(),
        weaknesses: lines(e.weaknesses),
      })),
      "system.sharedTags": toArray(s.sharedTags).map(t => ({
        name: t.name ?? "", kind: t.kind === "note" ? "note" : "weakness",
        members: [...new Set(String(t.members ?? "").split(/[\s,;]+/).map(n => parseInt(n, 10) - 1)
          .filter(n => Number.isInteger(n) && n >= 0 && n < toArray(s.loadout).length))],
      })),
    };
    // The other games have no halves; a half's sheet shows no loadout, so keep what is stored.
    if (WHOLE_ONLY.includes(s.system)) update["system.side"] = "";
    else if (s.side !== undefined) update["system.side"] = s.side;
    if (isHalf(sys)) {
      delete update["system.loadout"];
      delete update["system.sharedTags"];
    }
    if (s.description !== undefined) update["system.description"] = s.description;
    await this.document.update(update);
  }

  // ── Drag and drop: a theme kit goes to the hovered zone, else the fixed list ─

  async _onRender(context, options) {
    await super._onRender(context, options);
    // Not styleSystemSheet(): a FORM frame answers element[0] with its first control.
    this.element.classList.toggle("mh-themed-sheet", externalStyleOn());
    this.#syncHeaderButtons();
    if (!this.isEditable) return;
    const root = this.element;
    // The frame is a plain div (the system's .window-content > form rules must match
    // the part's own <form>), so the form is saved here, as submitOnChange would.
    const form = root.querySelector("form.mh-trope-form");
    form?.addEventListener("submit", event => event.preventDefault());
    form?.addEventListener("change", event => {
      if (this.locked) return;
      const data = new foundry.applications.ux.FormDataExtended(form);
      TropeSheet.#onSubmit.call(this, event, form, data);
    });
    const zoneOf = event => event.target.closest?.("[data-drop-zone]");
    const hover = zone => {
      root.querySelectorAll(".mh-trope-zone.mh-over").forEach(z => z !== zone && z.classList.remove("mh-over"));
      zone?.classList.add("mh-over");
    };
    root.addEventListener("dragover", event => { event.preventDefault(); hover(zoneOf(event)); });
    root.addEventListener("dragleave", event => { if (!root.contains(event.relatedTarget)) hover(null); });
    root.addEventListener("drop", event => {
      event.preventDefault();
      const zone = zoneOf(event);
      hover(null);
      this.#onDropKit(event, zone);
    });
  }

  async #onDropKit(event, zone) {
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const data = TextEditor.getDragEventData(event);
    if (data?.type !== "Item" || !data.uuid) return;
    const kit = await fromUuid(data.uuid).catch(() => null);
    if (!kit || kit.type !== "themekit") {
      ui.notifications.warn(L("MistHUD.trope.sheet.notKit"));
      return;
    }
    const sys = this.document.system;
    if (zone?.dataset.dropZone === "choice") {
      const index = Number(zone.dataset.index);
      const choices = sys.toObject().choices;
      if (!choices[index]) return;
      if (choices[index].options.includes(kit.uuid)) return;
      choices[index].options.push(kit.uuid);
      await this.document.update({ "system.choices": choices });
    } else {
      if (sys.fixed.includes(kit.uuid)) return;
      await this.document.update({ "system.fixed": [...sys.fixed, kit.uuid] });
    }
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  static async #onAddChoice() {
    const choices = this.document.system.toObject().choices;
    choices.push({ label: "", pick: 1, options: [] });
    await this.document.update({ "system.choices": choices });
  }

  static async #onRemoveChoice(event, target) {
    const choices = this.document.system.toObject().choices;
    choices.splice(Number(target.dataset.index), 1);
    await this.document.update({ "system.choices": choices });
  }

  static async #onRemoveKit(event, target) {
    const { zone, uuid } = target.dataset;
    if (zone === "choice") {
      const choices = this.document.system.toObject().choices;
      const group = choices[Number(target.dataset.index)];
      if (!group) return;
      group.options = group.options.filter(u => u !== uuid);
      await this.document.update({ "system.choices": choices });
    } else {
      await this.document.update({ "system.fixed": this.document.system.fixed.filter(u => u !== uuid) });
    }
  }

  static async #onOpenKit(event, target) {
    const kit = await fromUuid(target.dataset.uuid).catch(() => null);
    kit?.sheet?.render({ force: true });
  }

  static async #onAddLoadout() {
    const loadout = this.document.system.toObject().loadout;
    loadout.push({ name: "", description: "", weaknesses: [], group: "" });
    await this.document.update({ "system.loadout": loadout });
  }

  /** Removing a loadout entry re-indexes the shared tags' members. */
  static async #onRemoveLoadout(event, target) {
    const index = Number(target.dataset.index);
    const obj = this.document.system.toObject();
    obj.loadout.splice(index, 1);
    const sharedTags = obj.sharedTags.map(t => ({
      ...t, members: t.members.filter(m => m !== index).map(m => (m > index ? m - 1 : m)),
    }));
    await this.document.update({ "system.loadout": obj.loadout, "system.sharedTags": sharedTags });
  }

  static async #onAddShared() {
    const sharedTags = this.document.system.toObject().sharedTags;
    sharedTags.push({ name: "", kind: "weakness", members: [] });
    await this.document.update({ "system.sharedTags": sharedTags });
  }

  static async #onRemoveShared(event, target) {
    const sharedTags = this.document.system.toObject().sharedTags;
    sharedTags.splice(Number(target.dataset.index), 1);
    await this.document.update({ "system.sharedTags": sharedTags });
  }
}

/** The kit-chip partial is used through its path: register both templates. */
export async function preloadTropeTemplates() {
  await foundry.applications.handlebars.loadTemplates(TROPE_TEMPLATES);
}

export { TROPE_TYPE };
