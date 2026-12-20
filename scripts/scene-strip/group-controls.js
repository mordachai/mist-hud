// group-controls.js — the controls on the groups of tags and statuses that
// group.hbs draws (plan § 6): the chips' menu, the "+" text field, names,
// limits and drops. One instance per app showing groups: the scene strip and
// the token card.
//
// The app redraws often, whatever the user is doing. The menu stands outside
// the app's HTML and follows its chip; the text field is one live element,
// moved into each new drawing, so neither is lost (plan § 9).

import {
  addTyped, centreOn, cyclePick, dropOnGroup, editTyped, menuEntries,
  openEditDialog, openSheet, toggleLimit, typedForm,
} from "./strip-actions.js";
import { currentSystemDraggable } from "../card-sheet/system-adapter.js";

const L = (key, data) => game.i18n.format(`MistHUD.sceneStrip.${key}`, data);

const MIDDLE = 1;
const RIGHT  = 2;

/** Report what went wrong in an action nobody awaits. */
const run = promise => void Promise.resolve(promise)
  .catch(error => console.error("Mist HUD | Scene strip:", error));

export class GroupControls {
  /** Redraws the app. */
  #redraw;
  /** Starts the ids of what is drawn: two apps may show the same group. */
  #prefix;
  /** Told when the menu closes or the text field loses the focus: `busy` may have changed. */
  #onIdle;
  /** The app's element, which outlives its redraws. @type {HTMLElement|null} */
  #root = null;

  /** What is drawn: the chips' items and the groups, by key. @type {Map<string, Item>} */
  #items = new Map();
  /** @type {Map<string, object>} */
  #groups = new Map();

  /** The text field in use: { group, chip (the one edited, or null), input, start (its first text) }. */
  #field = null;
  /** The open menu: { chip, el, ids }. */
  #menu = null;

  /**
   * @param {() => void} redraw
   * @param {object}     [options]
   * @param {string}     [options.prefix]  this app's own start of every id
   * @param {() => void} [options.onIdle]
   */
  constructor(redraw, { prefix = "mh-ss", onIdle = () => {} } = {}) {
    this.#redraw = redraw;
    this.#prefix = prefix;
    this.#onIdle = onIdle;
  }

  /** The app's click actions (DEFAULT_OPTIONS.actions); `of` gets an app's GroupControls. */
  static actions(of) {
    return {
      pick:   function (_event, target) { cyclePick(of(this).#items.get(target.dataset.chip)); },
      add:    function (_event, target) { of(this).#openField(target.dataset.group); },
      limit:  function (_event, target) {
        const { group, limit } = target.dataset;
        run(toggleLimit(of(this).#groups.get(group)?.actor, limit));
      },
      centre: function (_event, target) { of(this).centre(target.dataset.group); },
    };
  }

  /** Whether a click on this group's name can select its token: the user owns it and it has a token here. */
  canCentre(key) {
    const { actor, token } = this.#groups.get(key) ?? {};
    return !!actor?.isOwner && !!token?.object;
  }

  centre(key) {
    run(centreOn(this.#groups.get(key) ?? {}));
  }

  // ── Drawing ────────────────────────────────────────────────────────────────

  /** Forget what was drawn: a new drawing starts. */
  reset() {
    this.#items.clear();
    this.#groups.clear();
  }

  /** The group whose text field is in use: its row must stay. */
  get keep() {
    return this.#field?.group ?? null;
  }

  /** The groups whose text field or menu is open. */
  get inUse() {
    const menuGroup = this.#menu && this.#chipEl(this.#menu.chip)?.closest("[data-group]")?.dataset.group;
    return [this.keep, menuGroup].filter(Boolean);
  }

  /** The menu is open, or the text field has the focus or text of the user's in it. */
  get busy() {
    const { input, start } = this.#field ?? {};
    return !!this.#menu || (!!input && (document.activeElement === input || input.value !== start));
  }

  /** While an input method composes a character, moving the field would break it. */
  get composing() {
    return !!this.#field?.composing;
  }

  /**
   * One group as group.hbs draws it. The documents stay here.
   * @param {object}  group
   * @param {object}  [options]
   * @param {boolean} [options.side]    on the side strip, where a double-click
   *   on the name folds its rows
   * @param {boolean} [options.folded]  only its name and how much it holds
   * @param {boolean} [options.hot]     its token is under the pointer
   * @param {boolean} [options.card]    on the token card, which draws the name
   *   in its own heading
   */
  view({ actor, token, ...group }, { side = false, folded = false, hot = false, card = false } = {}) {
    const { key, scene = false } = group;
    const gm     = game.user.isGM;
    const owned  = !scene && !!actor?.isOwner;
    const mayAdd = scene ? gm : owned && !group.showcased;
    this.#groups.set(key, { key, scene, actor, token, mayAdd });

    const name = group.name ?? L("unnamed");
    const canCentre = this.canCentre(key);
    const nameTip = [
      (side || card) && name,   // it may be cut
      group.hidden ? L(card ? "hiddenToken" : "hiddenRow") : group.turn && L("turn"),
      canCentre && L("centre"),
      side && L(`${folded ? "unfold" : "fold"}${canCentre ? "Double" : ""}`),
      owned && L("openSheet"),
    ].filter(Boolean).join(" · ");
    const field = mayAdd && !folded && this.#field?.group === key;
    const limits = group.limits ?? [];
    const view = {
      ...group, owned, name, nameTip, field, folded, hot,
      prefix:     this.#prefix,
      ownHeading: card,
      nameAction: side ? "sideName" : owned ? "centre" : null,
      foldable:   side,
      count:   limits.length + group.chips.length,
      unnamed: !scene && group.name === null,
      add:    mayAdd && !field && !folded,
      addTip: scene ? L("addToScene") : L("addTo", { name }),
      limits: limits.map(limit => ({
        ...limit, gm,
        tip: `${limit.label}. ${gm ? L(limit.shown ? "limit.shown" : "limit.hidden") : L("limit.name")}`,
      })),
      chips: group.chips.map(({ item, ...chip }) => {
        this.#items.set(chip.key, item);
        const states = [
          chip.hidden && "hidden",
          chip.burned ? "burned" : chip.positive ? "positive" : chip.negative ? "negative" : chip.mayPick && "neutral",
        ].filter(Boolean);
        return {
          ...chip, menu: item.isOwner,
          still: chip.burned || !chip.mayPick,
          tip: [chip.label, states.map(s => L(`chip.${s}`)).join(", ")].filter(Boolean).join(": "),
        };
      }),
    };
    // Their items stay known: a text field on one of them waits for its row.
    return folded ? { ...view, limits: [], chips: [] } : view;
  }

  /**
   * Carry the text field into a new drawing. `restoreFocus` is the app's own
   * focus step, which finds the field by its id.
   * @param {HTMLElement} html  the new drawing, already in the page
   */
  carryField(html, restoreFocus) {
    const field = this.#field;
    // Its group, or the item it edits, is gone.
    if (field && (!this.#groups.get(field.group)?.mayAdd || (field.chip && !this.#items.has(field.chip)))) {
      this.#field = null;
      this.#redraw();   // this drawing left a slot where the "+" goes
    }
    if (!this.#field) return restoreFocus();
    const { input } = field;
    const { selectionStart, selectionEnd } = input;
    // No slot while its row is folded: the field waits.
    html.querySelector(".mh-ss-slot")?.replaceWith(input);
    restoreFocus();
    if (document.activeElement === input) input.setSelectionRange(selectionStart, selectionEnd);
  }

  /** After a redraw: the menu follows its chip, and closes with it. */
  followChip() {
    const menu = this.#menu;
    if (!menu) return;
    const entries = menuEntries(this.#items.get(menu.chip));
    const chip    = this.#chipEl(menu.chip);
    if (!entries.length || !chip) return this.closeMenu();
    if (entries.map(e => e.id).join() !== menu.ids) this.#fillMenu(entries);
    chip.setAttribute("aria-expanded", "true");
    this.placeMenu();
  }

  /** Scroll what is in use into view: the app's layout changed. */
  reveal() {
    const el = this.#field?.input ?? (this.#menu && this.#chipEl(this.#menu.chip));
    if (el?.isConnected) el.scrollIntoView({ block: "nearest", inline: "nearest" });
    this.placeMenu();
  }

  /** After a redraw: rows that grew above the field being typed in don't push it out of view. */
  revealTyping() {
    if (this.#field?.input.matches(":focus")) this.reveal();
  }

  #chipEl(key) {
    return this.#root?.querySelector(`[data-chip="${CSS.escape(key)}"]`) ?? null;
  }

  // ── Listeners ──────────────────────────────────────────────────────────────

  /** Once, on the app's element: redraws only replace what is inside. */
  bind(root) {
    this.#root = root;
    const chipOf = event => this.#items.get(event.target.closest("[data-chip]")?.dataset.chip);

    // Also the context-menu key and Shift+F10.
    root.addEventListener("contextmenu", event => {
      const chip = event.target.closest("[data-chip]");
      const name = event.target.closest(".mh-ss-name[data-group]");
      if (!chip && !name) return;
      event.preventDefault();
      event.stopPropagation();
      if (chip) this.#openMenu(chip.dataset.chip, { keyboard: event.button !== RIGHT });
      else run(openSheet(this.#groups.get(name.dataset.group) ?? {}));
    });

    root.addEventListener("mousedown", event => {
      if (event.button === MIDDLE && chipOf(event)) event.preventDefault();   // no autoscroll
    });
    root.addEventListener("auxclick", event => {
      const item = event.button === MIDDLE && chipOf(event);
      if (!item) return;
      event.preventDefault();
      run(openEditDialog(item));
    });

    // Tooltips are drawn over the menu: none while it is open.
    root.addEventListener("pointerenter", () => {
      if (this.#menu) game.tooltip.deactivate();
    }, { capture: true });
    root.addEventListener("scroll", () => this.placeMenu(), { capture: true, passive: true });
    this.#bindDrops(root);
  }

  /** Close the menu and the field, with what was typed. */
  dismiss() {
    this.closeMenu();
    this.#field = null;
  }

  /** The app closes: so do the menu and the field. */
  close() {
    this.dismiss();
    this.#root = null;
  }

  // ── The menu ───────────────────────────────────────────────────────────────

  #openMenu(chipKey, { keyboard }) {
    this.closeMenu();
    const entries = menuEntries(this.#items.get(chipKey));
    if (!entries.length) return;
    game.tooltip.deactivate();

    const el = document.createElement("div");
    el.className = "mh-ss-menu";
    el.role = "menu";
    el.tabIndex = -1;
    el.addEventListener("click", event => {
      const id = event.target.closest("[data-entry]")?.dataset.entry;
      if (id) this.#choose(id);
    });
    el.addEventListener("keydown", event => this.#onMenuKey(event));
    document.body.append(el);
    document.addEventListener("pointerdown", this.#onOutside, { capture: true });
    window.addEventListener("resize", this.#onResize);

    this.#menu = { chip: chipKey, el, ids: "" };
    this.#fillMenu(entries);
    this.#chipEl(chipKey)?.setAttribute("aria-expanded", "true");
    this.placeMenu();
    (keyboard ? el.firstElementChild : el).focus({ preventScroll: true });
  }

  #fillMenu(entries) {
    const { el } = this.#menu;
    const focused = el.contains(document.activeElement) && document.activeElement.dataset.entry;
    this.#menu.ids = entries.map(e => e.id).join();
    el.replaceChildren(...entries.map(({ id }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.role = "menuitem";
      button.tabIndex = -1;
      button.dataset.entry = id;
      button.textContent = L(`menu.${id}`);
      return button;
    }));
    if (focused) (el.querySelector(`[data-entry="${focused}"]`) ?? el).focus({ preventScroll: true });
  }

  /** Under its chip, inside the window. The app calls it when it moves. */
  placeMenu() {
    const chip = this.#menu && this.#chipEl(this.#menu.chip);
    if (!chip) return;
    const { el } = this.#menu;
    const box = chip.getBoundingClientRect();
    const top = box.bottom + 2 + el.offsetHeight > window.innerHeight ? box.top - 2 - el.offsetHeight : box.bottom + 2;
    el.style.left = `${Math.max(0, Math.min(box.left, window.innerWidth - el.offsetWidth - 4))}px`;
    el.style.top  = `${Math.max(0, top)}px`;
  }

  #onOutside = event => {
    if (this.#root?.contains(event.target) && event.target.closest(".mh-ss-grip")) return;   // dragged along
    if (!this.#menu?.el.contains(event.target)) this.closeMenu();
  };
  #onResize = () => this.placeMenu();

  #onMenuKey(event) {
    const buttons = [...this.#menu.el.children];
    const at = buttons.indexOf(document.activeElement);
    const to = {
      ArrowDown: (at + 1) % buttons.length,
      ArrowUp:   (Math.max(at, 0) - 1 + buttons.length) % buttons.length,
      Home: 0,
      End: buttons.length - 1,
    }[event.key];
    if (to !== undefined) buttons[to].focus();
    else if (event.key === "Escape" || event.key === "Tab") this.closeMenu({ focusChip: true });
    else if (event.key !== "Enter" && event.key !== " ") return;
    else return event.stopPropagation();   // the button's own click; not Foundry's keybindings
    event.preventDefault();
    event.stopPropagation();
  }

  #choose(id) {
    const { chip } = this.#menu;
    const item = this.#items.get(chip);
    const entry = menuEntries(item).find(e => e.id === id);
    this.closeMenu({ focusChip: true });
    if (!entry) return;
    if (entry.run) run(entry.run());
    else this.#openField(this.#chipEl(chip)?.closest("[data-group]")?.dataset.group, chip);
  }

  closeMenu({ focusChip = false } = {}) {
    if (!this.#menu) return;
    const { chip, el } = this.#menu;
    this.#menu = null;
    el.remove();
    document.removeEventListener("pointerdown", this.#onOutside, { capture: true });
    window.removeEventListener("resize", this.#onResize);
    const chipEl = this.#chipEl(chip);
    chipEl?.removeAttribute("aria-expanded");
    if (focusChip) chipEl?.focus({ preventScroll: true });
    this.#onIdle();
  }

  // ── The text field ─────────────────────────────────────────────────────────

  /** Open the field in a group: empty ("+"), or on one of its chips (Edit). */
  #openField(groupKey, chipKey = null) {
    const group = this.#groups.get(groupKey);
    if (!group?.mayAdd) return;
    const item = chipKey ? this.#items.get(chipKey) : null;
    game.tooltip.deactivate();   // the "+" it belongs to goes away

    const input = document.createElement("input");
    input.type = "text";
    input.id = `${this.#prefix}-field`;
    input.className = "mh-ss-field mh-mark-field";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = L("field.placeholder");
    input.setAttribute("aria-label", item ? L("field.edit", { name: item.name }) : L("field.new"));
    if (item) input.value = typedForm(item);
    input.addEventListener("keydown", event => this.#onFieldKey(event));
    input.addEventListener("compositionstart", () => { if (this.#field) this.#field.composing = true; });
    input.addEventListener("compositionend", () => {
      if (this.#field) this.#field.composing = false;
      this.#redraw();
    });

    input.addEventListener("blur", () => this.#onIdle());

    this.#field = { group: groupKey, chip: chipKey, input, start: input.value, composing: false };
    const row = this.#groupEl(groupKey);
    row?.ownerDocument.getElementById(input.id)?.remove();   // one field at a time
    const plus = row?.querySelector(".mh-ss-add");
    if (plus) plus.replaceWith(input);
    else row?.append(input);
    input.focus();
    if (item) input.select();
    this.#redraw();   // gives a field's old group its "+" back
  }

  #groupEl(key) {
    return this.#root?.querySelector(`.mh-ss-group[data-group="${CSS.escape(key)}"]`) ?? null;
  }

  #onFieldKey(event) {
    if (event.isComposing) return;
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Enter") run(this.#submitField());
    else this.#closeField();
  }

  async #submitField() {
    const field = this.#field;
    if (!field || field.input.readOnly) return;
    const text = field.input.value.trim();
    if (text) {
      const group = this.#groups.get(field.group);
      const item  = field.chip && this.#items.get(field.chip);
      field.input.readOnly = true;
      try {
        // Refused (a second tag of the same name): the text stays, to be corrected.
        const done = item ? await editTyped(item, text) : await addTyped(group, text);
        if (!done) return;
      } finally {
        field.input.readOnly = false;
      }
    }
    if (this.#field === field) this.#closeField();
  }

  /** Put the "+" back, with the focus the field had. */
  #closeField() {
    const { group, input } = this.#field;
    const focused = document.activeElement === input;
    this.#field = null;
    const plus = document.createElement("button");
    plus.type = "button";
    plus.id = `${this.#prefix}-add-${group}`;
    plus.className = "mh-ss-add";
    plus.textContent = "+";
    input.replaceWith(plus);   // until the redraw brings the real one
    if (focused) plus.focus({ preventScroll: true });
    this.#redraw();
  }

  // ── Drops ──────────────────────────────────────────────────────────────────

  #bindDrops(root) {
    let over = null;
    const mark = el => {
      if (el === over) return;
      over?.classList.remove("is-drop");
      over = el;
      over?.classList.add("is-drop");
    };
    /** The group under the pointer that takes this drag: the whole row counts for the scene. */
    const targetOf = event => {
      const el = event.target.closest(".mh-ss-group[data-group]") ?? event.target.closest(".mh-ss-section[data-group]");
      if (!el || !this.#groups.get(el.dataset.group)?.mayAdd) return null;
      const dragging = currentSystemDraggable();
      const fits = dragging
        ? ["tag", "status"].includes(dragging.data("draggableType"))
        : event.dataTransfer?.types.includes("text/plain");
      return fits ? el : null;
    };
    root.addEventListener("dragover", event => {
      const el = targetOf(event);
      mark(el);
      if (el) event.preventDefault();
    });
    root.addEventListener("dragleave", event => {
      if (!root.contains(event.relatedTarget)) mark(null);
    });
    root.addEventListener("drop", event => {
      const el = targetOf(event);
      mark(null);
      if (!el) return;
      event.preventDefault();
      event.stopPropagation();
      run(dropOnGroup(this.#groups.get(el.dataset.group), event));
    });
  }
}
