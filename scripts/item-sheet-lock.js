// item-sheet-lock.js — a locked / unlocked mode for the system's item sheets.
//
// The system's themebook, theme kit, move, improvement and GM move sheets
// are forms: every field is an input, even when nobody is editing.
// Locked, the form is hidden and a short read view of the same item shows in
// its place; unlocked, the system's form is back, untouched (it still does
// all the editing). The lock button sits in the window header.
//
//   World item, editable ........ opens unlocked; the button toggles.
//   Compendium, pack unlocked ... opens locked; the button toggles.
//   Not editable ................ always locked (a locked pack, a player
//                                 looking at an item they don't own); no button.
//
// The state belongs to the open window and is never saved.

import { MODULE_ID } from "./constants.js";
import { formatNpcBiography } from "./npc-helpers.js";

// Essences have no system sheet (Foundry's placeholder opens), so none here.
const LOCKABLE_TYPES = new Set(["themebook", "themekit", "move", "improvement", "gmmove"]);
const TEMPLATE = `modules/${MODULE_ID}/templates/item-read-view.hbs`;
const LOCKED_CLASS = "mh-item-locked";

/** Open window → locked? Only set once the window has opened. */
const lockState = new WeakMap();
/** Open window → the build in flight, so a late one never wins. */
const buildToken = new WeakMap();

Hooks.once("init", () => {
  foundry.applications.handlebars.loadTemplates([TEMPLATE]);
});

const itemOf = app => app.document ?? app.item ?? app.object;
const isLockable = app => LOCKABLE_TYPES.has(itemOf(app)?.type);
const canToggle = app => !!app.isEditable;

function isLocked(app) {
  if (!canToggle(app)) return true;
  if (!lockState.has(app)) lockState.set(app, !!itemOf(app)?.pack);
  return lockState.get(app);
}

// ── Header button ────────────────────────────────────────────────────────

Hooks.on("getItemSheetHeaderButtons", (app, buttons) => {
  if (!isLockable(app) || !canToggle(app)) return;
  const locked = isLocked(app);
  buttons.unshift({
    label: locked ? "MistHUD.itemLock.unlock" : "MistHUD.itemLock.lock",
    class: "mh-item-lock",
    icon: locked ? "fa-solid fa-lock" : "fa-solid fa-lock-open",
    onclick: () => toggleLock(app),
  });
});

/** The header button shows the state: a closed lock while locked. */
function syncButton(app) {
  const button = app.element?.[0]?.querySelector(".window-header .header-button.mh-item-lock");
  if (!button) return;
  const locked = isLocked(app);
  const label = game.i18n.localize(locked ? "MistHUD.itemLock.unlock" : "MistHUD.itemLock.lock");
  const hint = game.i18n.localize(locked ? "MistHUD.itemLock.unlockHint" : "MistHUD.itemLock.lockHint");
  button.innerHTML = `<i class="${locked ? "fa-solid fa-lock" : "fa-solid fa-lock-open"}" inert></i>${foundry.utils.escapeHTML(label)}`;
  button.dataset.tooltip = hint;
  button.setAttribute("aria-label", hint);
  button.setAttribute("aria-pressed", String(locked));
}

async function toggleLock(app) {
  // A field still being typed in saves on blur; the update re-renders the
  // sheet, and the render hook builds the view again from the saved data.
  document.activeElement?.blur?.();
  lockState.set(app, !isLocked(app));
  await applyLock(app);
}

// ── Render ───────────────────────────────────────────────────────────────

Hooks.on("renderItemSheet", (app) => {
  if (!isLockable(app)) return;
  applyLock(app);
});

/** Shows the read view or the form, as the window's state says. */
async function applyLock(app) {
  const win = app.element?.[0];
  const form = win?.querySelector(".window-content > form");
  if (!form) return;
  syncButton(app);
  const locked = isLocked(app);
  win.classList.toggle(LOCKED_CLASS, locked);
  form.querySelector(":scope > .mh-item-read")?.remove();
  if (!locked) return;

  const token = Symbol();
  buildToken.set(app, token);
  let html;
  try {
    html = await foundry.applications.handlebars.renderTemplate(TEMPLATE, await readContext(itemOf(app), form));
  } catch (err) {
    console.error(`${MODULE_ID} | item read view failed`, err);
    win.classList.remove(LOCKED_CLASS);
    return;
  }
  if (buildToken.get(app) !== token || !form.isConnected || !isLocked(app)) return;
  form.querySelector(":scope > .mh-item-read")?.remove();
  form.insertAdjacentHTML("afterbegin", html);
}

// ── Read view data ───────────────────────────────────────────────────────

const has = s => typeof s === "string" && s.trim() !== "";
const loc = key => game.i18n.localize(key);
const safe = fn => { try { return fn(); } catch { return null; } };
/** The system's "#Key.path" names: a localization key after the hash. */
const localizeHash = s => (typeof s === "string" && s.startsWith("#") ? game.i18n.localize(s.slice(1)) : s ?? "");

/** The label of the option a select of the system's form shows. */
function optionText(form, selector) {
  const select = form.querySelector(selector);
  const option = select?.selectedOptions?.[0];
  if (!option || option.value === "") return "";
  return option.textContent.trim();
}

/**
 * A text field as HTML: rich text is enriched, plain text keeps its lines.
 * [tag], [status-2], [limit:3] and |status-2| show as the move texts' chips.
 */
async function richText(text, { secrets = false } = {}) {
  text = localizeHash(text);
  if (!has(text)) return "";
  const isHTML = /<\/?[a-z][^>]*>/i.test(text);
  const base = isHTML ? text : foundry.utils.escapeHTML(text).replace(/\r?\n/g, "<br>");
  const TextEditor = foundry.applications.ux.TextEditor.implementation;
  const enriched = await TextEditor.enrichHTML(base, { secrets });
  return formatNpcBiography(enriched);
}

/** A themebook's question for a letter (old string form or { question, subtag }). */
function questionOf(entry) {
  if (!entry || entry === "_DELETED_") return null;
  if (typeof entry === "string") return { question: entry, subtag: false };
  return { question: entry.question ?? "", subtag: !!entry.subtag };
}

function improvementRows(list, { inherited = false } = {}) {
  return Object.values(list ?? {})
    .filter(imp => imp && imp !== "_DELETED_" && (has(imp.name) || has(imp.description)))
    .map(imp => ({
      name: localizeHash(imp.name),
      description: localizeHash(imp.description),
      uses: Number(imp.uses) > 0 ? game.i18n.format("MistHUD.itemLock.uses", { n: imp.uses }) : "",
      inherited,
    }));
}

async function readContext(item, form) {
  const secrets = item.isOwner;
  const context = {
    type: item.type,
    img: item.img && !item.img.endsWith("mystery-man.svg") && !item.img.endsWith("item-bag.svg") ? item.img : "",
    // The name, as the system's window title shows it (not displayedName,
    // which is the locale name when there is one: a kit's themebook).
    name: localizeHash(item.name),
    subtitle: "",
    meta: [],
    description: "",
    tagGroups: [],
    improvements: null,
    sections: [],
    listItems: null,
    empty: false,
  };
  const locale = localizeHash(item.system?.locale_name ?? "").trim();
  if (locale && locale !== context.name) context.subtitle = locale;

  const pushMeta = (...values) => context.meta.push(...values.filter(has));

  switch (item.type) {
    case "themekit": {
      pushMeta(
        optionText(form, 'select[name="system.subtype"]'),
        optionText(form, 'select[name="system.motivation"]'),
      );
      const basis = optionText(form, 'select[name="system.themebook_id"]');
      if (basis) pushMeta(game.i18n.format("MistHUD.itemLock.basedOn", { name: basis }));
      context.description = await richText(item.system.description, { secrets });

      const tb = safe(() => item.themebook);
      const book = tb?.type === "themebook" ? tb : null;
      const rows = (list, kind) => (list ?? [])
        .filter(tag => has(tag?.tagname) || has(tag?.description))
        .map(tag => ({
          letter: tag.letter ?? "",
          name: localizeHash(tag.tagname),
          note: localizeHash(tag.description),
          question: localizeHash(questionOf(book?.system?.[`${kind}_questions`]?.[tag.letter])?.question),
        }));
      context.tagGroups = [
        { kind: "power", label: loc("CityOfMist.terms.powerTags"), weakness: false, tags: rows(item.system.power_tagstk, "power") },
        { kind: "weakness", label: loc("CityOfMist.terms.weaknessTags"), weakness: true, tags: rows(item.system.weakness_tagstk, "weakness") },
      ].filter(group => group.tags.length);

      const own = improvementRows(item.system.improvements);
      const inherited = item.system.use_tb_improvements && book
        ? improvementRows(book.system.improvements, { inherited: true }) : [];
      if (own.length || inherited.length) {
        context.improvements = {
          label: loc("CityOfMist.terms.improvements"),
          rows: [...own, ...inherited],
          inheritedNote: inherited.length ? game.i18n.format("MistHUD.itemLock.fromThemebook", { name: book.displayedName ?? book.name }) : "",
        };
      }
      break;
    }

    case "themebook": {
      pushMeta(optionText(form, 'select[name="system.subtype"]'));
      context.description = await richText(item.system.description, { secrets });
      const rows = list => Object.entries(list ?? {})
        .map(([letter, entry]) => ({ letter, q: questionOf(entry) }))
        .filter(({ q }) => q && has(q.question))
        .map(({ letter, q }) => ({ letter, text: localizeHash(q.question), subtag: q.subtag }));
      context.tagGroups = [
        { kind: "power", label: loc("CityOfMist.terms.powerTags"), weakness: false, tags: rows(item.system.power_questions) },
        { kind: "weakness", label: loc("CityOfMist.terms.weaknessTags"), weakness: true, tags: rows(item.system.weakness_questions) },
      ].filter(group => group.tags.length);
      const imps = improvementRows(item.system.improvements);
      if (imps.length) context.improvements = { label: loc("CityOfMist.terms.improvements"), rows: imps, inheritedNote: "" };
      break;
    }

    case "move": {
      pushMeta(
        optionText(form, 'select[name="system.subtype"]'),
        optionText(form, 'select[name="system.theme_class"]'),
        optionText(form, 'select[name="system.category"]'),
      );
      context.description = await richText(item.system.description, { secrets });
      const results = [
        ["always", "CityOfMist.terms.alwaysDisplayed"],
        ["onDynamite", "CityOfMist.terms.onDynamite"],
        ["onSuccess", "CityOfMist.terms.onSuccess"],
        ["onPartial", "CityOfMist.terms.onPartial"],
        ["onMiss", "CityOfMist.terms.onMiss"],
      ];
      for (const [field, label] of results) {
        const html = await richText(item.system[field], { secrets });
        if (html) context.sections.push({ key: field, label: loc(label), html });
      }
      const blocks = [...form.querySelectorAll(".move-conditonal-block")];
      const items = (item.system.listConditionals ?? [])
        .map((entry, index) => {
          const block = blocks.find(b => b.dataset.index === String(index));
          return {
            condition: block ? optionText(block, ".move-condition-input") : "",
            text: entry?.text ?? "",
            cost: block ? optionText(block, ".move-choiceAmt-input") : "",
          };
        })
        .filter(entry => has(entry.text));
      if (items.length) context.listItems = { label: loc("CityOfMist.command.listElements"), items };
      break;
    }

    case "improvement": {
      const uses = item.system.uses ?? {};
      if (item.system.chosen) {
        context.description = await richText(item.description ?? item.system.description, { secrets });
        if (has(item.system.choice_item)) {
          context.sections.push({
            key: "choice",
            label: loc("CityOfMist.terms.choice"),
            html: foundry.utils.escapeHTML(item.system.choice_item),
          });
        }
        if (Number(uses.max) > 0) pushMeta(game.i18n.format("MistHUD.itemLock.usesLeft", { n: uses.current ?? 0, max: uses.max }));
      } else {
        // An empty description shows the themebook's text (the form's placeholder).
        const text = has(item.system.description) ? item.system.description : item.description;
        context.description = await richText(text, { secrets });
        if (Number(uses.max) > 0) pushMeta(game.i18n.format("MistHUD.itemLock.uses", { n: uses.max }));
      }
      break;
    }

    case "gmmove": {
      pushMeta(optionText(form, 'select[name="system.subtype"]'));
      const header = item.system.header !== "default" && optionText(form, 'select[name="system.header"]');
      if (header) pushMeta(`${loc("CityOfMist.gmmove.header")}: ${header}`);
      if (item.system.hideName) pushMeta(loc("CityOfMist.gmmove.hideName"));
      context.description = await richText(item.system.description, { secrets });
      break;
    }
  }

  context.empty = !context.description && !context.tagGroups.length && !context.improvements
    && !context.sections.length && !context.listItems;
  return context;
}
