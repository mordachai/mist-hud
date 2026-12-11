// theme-kit.js — a theme made from a theme kit shows the whole kit (user, 2026-12-11).
//
// The system makes a theme from a kit with no tags: the player adds them one
// by one from a list. Here the kit's tags, weakness tags and improvements
// all show on the theme in edit mode, ticked when they are active; ticking
// one makes it, unticking deletes it. Only the active ones are real items
// (the system's tags and improvements, made and deleted by the system's own
// methods: a power tag or improvement spends an upgrade, deleting one gives
// it back, a second weakness may award an improvement), so the HUDs, rolls
// and the theme's development stay the system's. Locked, a theme shows its
// items only: the active ones.
//
// Both the card sheet (card-sheet-context.js, edit-actions.js) and the
// system's character sheet (the render hook below) show the choices.
// A theme made from a kit also gets the kit's motivation (its description,
// without the "Ritual:" label) when it is created.

import { MODULE_ID } from "./constants.js";
import {
  confirmBox, autoAwardImpForWeakness, improvementDialog, logModification,
} from "./card-sheet/system-adapter.js";

const L = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
const has = s => typeof s === "string" && s.trim() !== "";
/** The system's "#Key.path" names: a localization key after the hash. */
const localizeHash = s => (typeof s === "string" && s.startsWith("#") ? game.i18n.localize(s.slice(1)) : s ?? "");

// ── Reading the kit ──────────────────────────────────────────────────────

/** The theme kit a theme was made from, or null (a themebook theme). */
export function kitOf(theme) {
  try {
    const kit = theme?.getThemebookOrTK?.();
    return kit?.isThemeKit?.() ? kit : null;
  } catch {
    return null;
  }
}

/** HTML (the kit's description) as plain text, paragraphs on their own lines. */
function htmlText(html) {
  if (!has(html)) return "";
  if (!/<\/?[a-z][^>]*>/i.test(html)) return html.trim();
  const div = document.createElement("div");
  div.innerHTML = html.replace(/<\/(p|div|li|h\d)>/gi, "$&\n").replace(/<br\s*\/?>/gi, "\n");
  return (div.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * The kit's motivation for the theme: its description ("Ritual: I must
 * always take a leap of faith…") without the label, which the theme shows
 * already (the kit's motivation type).
 */
export function kitMotivation(kit) {
  const text = htmlText(localizeHash(kit?.system?.description ?? ""));
  return text.replace(/^\s*[^\s:]{1,24}\s*:\s*/u, "").trim();
}

/** The theme's active tag for a kit letter (the system's question_letter), or null. */
function activeKitTag(owner, theme, subtype, letter) {
  return owner.items.find(i => i.type === "tag"
    && i.system.theme_id === theme.id
    && i.system.subtype === subtype
    && i.system.question_letter === letter
    && !i.system.custom_tag
    && !i.system.parentId) ?? null;
}

/** The theme's active improvement for a kit improvement (same name, as addImprovement makes it), or null. */
function activeKitImprovement(owner, theme, imp) {
  return owner.items.find(i => i.type === "improvement"
    && i.system.theme_id === theme.id
    && i.name === imp.name) ?? null;
}

/** The kit's improvements in the system's numbering (its themebook's first when it uses them). */
function kitImprovements(kit) {
  try {
    return (kit.themekit_getImprovements?.() ?? [])
      .filter(imp => imp && imp !== "_DELETED_" && (has(imp.name) || has(imp.description)));
  } catch {
    return [];
  }
}

/**
 * Every entry of the theme's kit, active or not.
 * @returns {{power: object[], weakness: object[], improvements: object[]}|null}
 *   Tags: { letter, name, note, subtype, active, tagId }.
 *   Improvements: { number, name, description, uses, active, improvementId }.
 */
export function kitChoices(owner, theme) {
  const kit = kitOf(theme);
  if (!kit || !owner) return null;
  const tags = subtype => {
    let list = [];
    try { list = kit.themekit_getTags?.(subtype) ?? []; } catch { list = []; }
    return list
      .filter(t => has(t.tagname ?? t.name))
      .map(t => {
        const tag = activeKitTag(owner, theme, subtype, t.letter);
        return {
          letter:  t.letter,
          name:    localizeHash(t.tagname ?? t.name),
          note:    localizeHash(t.description ?? ""),
          subtype,
          active:  !!tag,
          tagId:   tag?.id ?? null,
        };
      });
  };
  return {
    power:    tags("power"),
    weakness: tags("weakness"),
    improvements: kitImprovements(kit).map(imp => {
      const doc = activeKitImprovement(owner, theme, imp);
      return {
        number:      imp.number,
        name:        localizeHash(imp.name),
        description: localizeHash(imp.description ?? ""),
        uses:        Number(imp.uses) > 0 ? L("MistHUD.itemLock.uses", { n: imp.uses }) : "",
        active:      !!doc,
        improvementId: doc?.id ?? null,
      };
    }),
  };
}

// ── Ticking and unticking ────────────────────────────────────────────────

const unspentOf = theme => Number(theme.system.unspent_upgrades) || 0;

function noUpgrade(theme) {
  if (unspentOf(theme) >= 1) return false;
  ui.notifications.warn(L("MistHUD.themeKit.noUpgrades", { name: theme.name }));
  return true;
}

/**
 * Tick or untick a kit tag. A power tag spends an upgrade (none left: a
 * warning); a second weakness tag may award one, as the system asks. Unticking
 * deletes the tag through the system (the upgrade comes back), never a tag
 * that still has subtags.
 */
export async function toggleKitTag(owner, theme, subtype, letter) {
  if (!owner?.isOwner || !theme || (subtype !== "power" && subtype !== "weakness") || !letter) return;
  const tag = activeKitTag(owner, theme, subtype, letter);
  if (tag) {
    if ((tag.subtags?.length ?? 0) > 0) {
      ui.notifications.warn(L("MistHUD.cardSheet.deleteSubtagsFirst"));
      return;
    }
    let removeImprovement = false;
    if (subtype === "weakness" && (theme.weaknessTags?.length ?? 0) >= 2) {
      removeImprovement = (await autoAwardImpForWeakness()) || await confirmBox(
        L("CityOfMist.dialog.deleteTag.confirmExtraImprovementOnWeakness.title"),
        L("CityOfMist.dialog.deleteTag.confirmExtraImprovementOnWeakness.body"),
        { onClose: "reject" });
      if (removeImprovement == null) return;
    }
    await owner.deleteTag(tag.id, { removeImprovement });
    return;
  }
  if (subtype === "power" && noUpgrade(theme)) return;
  let awardImprovement = false;
  if (subtype === "weakness" && (theme.weaknessTags?.length ?? 0) >= 1) {
    awardImprovement = (await autoAwardImpForWeakness()) || await confirmBox(
      L("CityOfMist.dialog.addTag.confirmExtraImprovementOnWeakness.title"),
      L("CityOfMist.dialog.addTag.confirmExtraImprovementOnWeakness.body"),
      { onClose: "reject" });
    if (awardImprovement == null) return;
  }
  await owner.addTag(theme.id, subtype, letter, { awardImprovement, noEdit: true });
}

/**
 * Tick or untick a kit improvement: ticking spends an upgrade (the system's
 * addImprovement) and asks for its choice when it has one; unticking
 * deletes it (the upgrade comes back).
 */
export async function toggleKitImprovement(owner, theme, number) {
  if (!owner?.isOwner || !theme) return;
  const kit = kitOf(theme);
  const imp = kit && kitImprovements(kit).find(x => x.number === Number(number));
  if (!imp) return;
  const existing = activeKitImprovement(owner, theme, imp);
  if (existing) {
    await owner.deleteImprovement(existing.id);
    await logModification(owner, "Deleted", existing);
    return;
  }
  if (noUpgrade(theme)) return;
  const created = await owner.addImprovement(theme.id, Number(number));
  const doc = created && owner.items.get(created.id ?? created[0]?.id);
  if (!doc) return;
  await logModification(owner, "Created", doc);
  if (doc.choiceType) await improvementDialog(doc);
}

// ── A new theme from a kit ───────────────────────────────────────────────

/**
 * The system's own hook when a theme is made (actor.createNewTheme, on the
 * client that made it): a kit theme with no motivation gets the kit's.
 * A player character's sheet then opens in edit mode, so the kit's choices
 * show at once (card sheet and system sheet: the system's lock).
 */
Hooks.on("themeCreated", async (actor, theme) => {
  const kit = kitOf(theme);
  if (!kit || !actor?.isOwner) return;
  try {
    const motivation = kitMotivation(kit);
    if (motivation && !has(theme.system.mystery)) await theme.update({ "system.mystery": motivation });
    // The lock field itself: the system's toggleLockState waits for its
    // lock sound, which never ends where the browser blocks audio.
    if (actor.system?.type === "character" && actor.system.locked) await actor.update({ "system.locked": false });
  } catch (err) {
    console.error(`${MODULE_ID} | theme kit: filling the new theme failed`, err);
  }
});

// ── The system's character sheet ─────────────────────────────────────────

const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

const checkbox = checked =>
  `<i class="mh-kit-box fa-${checked ? "solid fa-square-check" : "regular fa-square"}" aria-hidden="true"></i>`;

/** An inactive kit tag as a row of the system's tag list. */
function systemTagRow(entry) {
  const label = L("MistHUD.themeKit.activate", { name: entry.name });
  return `<li class="mh-kit-choice mh-kit-off" data-kit-letter="${esc(entry.letter)}">`
    + `<a class="mh-kit-toggle" data-kit-kind="${entry.subtype}" data-kit-letter="${esc(entry.letter)}" role="checkbox" aria-checked="false" aria-label="${esc(label)}" data-tooltip="${esc(label)}">`
    + `${checkbox(false)}<span class="mh-kit-name">${esc(entry.name)}</span></a></li>`;
}

/** An inactive kit improvement as a row of the system's improvement list. */
function systemImprovementRow(entry) {
  const label = L("MistHUD.themeKit.activate", { name: entry.name });
  const tip = entry.description ? ` data-tooltip="${esc(entry.description)}"` : "";
  return `<li class="mh-kit-choice mh-kit-off">`
    + `<a class="mh-kit-toggle" data-kit-kind="improvement" data-kit-number="${entry.number}" role="checkbox" aria-checked="false" aria-label="${esc(label)}"${tip}>`
    + `${checkbox(false)}<span class="mh-kit-name">${esc(entry.name)}</span></a></li>`;
}

/** A checked box in place of the trash of an active kit tag / improvement row. */
function checkActive(cell, kind, key, name) {
  if (!cell || cell.querySelector(".mh-kit-toggle")) return;
  const label = L("MistHUD.themeKit.deactivate", { name });
  const a = document.createElement("a");
  a.className = "mh-kit-toggle mh-kit-on";
  a.dataset.kitKind = kind;
  if (kind === "improvement") a.dataset.kitNumber = key; else a.dataset.kitLetter = key;
  a.setAttribute("role", "checkbox");
  a.setAttribute("aria-checked", "true");
  a.setAttribute("aria-label", label);
  a.dataset.tooltip = label;
  a.innerHTML = checkbox(true);
  cell.replaceChildren(a);
}

/** Insert an inactive tag row in letter order among the list's rows. */
function insertByLetter(list, html, letter, letterOf) {
  const rows = [...list.querySelectorAll(":scope > li")];
  const after = rows.find(li => {
    const l = letterOf(li);
    return l && l !== "_" && l.localeCompare(letter) > 0;
  });
  if (after) after.insertAdjacentHTML("beforebegin", html);
  else list.insertAdjacentHTML("beforeend", html);
}

/**
 * Edit mode on the system's character sheet: each kit theme's tag lists get
 * the kit's other tags (unticked, in letter order) and its active kit tags a
 * ticked box in place of the trash; the back's improvement list the same.
 */
function decorateSystemSheet(app, root) {
  const actor = app.actor ?? app.document;
  if (!actor?.isOwner || actor.system?.locked !== false) return;
  for (const block of root.querySelectorAll(".flip-card-inner[data-theme-id]")) {
    const ownerId = block.dataset.ownerId;
    const owner = !ownerId || ownerId === actor.id ? actor : game.actors.get(ownerId);
    if (!owner?.isOwner) continue;
    const theme = owner.items.get(block.dataset.themeId);
    const choices = kitChoices(owner, theme);
    if (!choices) continue;
    block.classList.add("mh-kit-theme");
    const front = block.querySelector(".flip-card-front") ?? block;
    const back = block.querySelector(".flip-card-back");

    const tagLetter = li => {
      const id = li.querySelector(":scope > .main-tag [data-tag-id]")?.dataset.tagId;
      const tag = id ? owner.items.get(id) : null;
      return li.dataset.kitLetter ?? (tag?.system?.custom_tag ? "_" : tag?.system?.question_letter ?? "");
    };

    // Active kit tags: a ticked box in place of the trash.
    for (const entry of [...choices.power, ...choices.weakness]) {
      if (!entry.active) continue;
      const row = front.querySelector(`.main-tag [data-tag-id="${entry.tagId}"]`);
      checkActive(row?.querySelector(".flex-trash"), entry.subtype, entry.letter, entry.name);
    }

    // The tag lists: the power list is the last one holding a power tag (Mist
    // Engine: the title tag sits in its own list above), the weakness list
    // the last list of the face.
    const lists = [...front.querySelectorAll("ul.tag-list")];
    const kindOf = ul => {
      const id = ul.querySelector("[data-tag-id]")?.dataset.tagId;
      return id ? owner.items.get(id)?.system?.subtype : null;
    };
    const weaknessList = lists.find(ul => kindOf(ul) === "weakness") ?? lists.at(-1);
    const powerList = [...lists].reverse().find(ul => ul !== weaknessList && kindOf(ul) !== "weakness") ?? lists[0];
    for (const entry of choices.power) {
      if (!entry.active && powerList) insertByLetter(powerList, systemTagRow(entry), entry.letter, tagLetter);
    }
    for (const entry of choices.weakness) {
      if (!entry.active && weaknessList) insertByLetter(weaknessList, systemTagRow(entry), entry.letter, tagLetter);
    }

    // The back: improvements.
    const impList = back?.querySelector("ul.improvement-list");
    if (impList) {
      for (const entry of choices.improvements) {
        if (entry.active) {
          const row = impList.querySelector(`.improvement-block[data-imp-id="${entry.improvementId}"]`);
          const trash = row?.querySelector(".imp-delete");
          if (trash) {
            const cell = document.createElement("span");
            cell.className = "mh-kit-cell";
            trash.replaceWith(cell);
            checkActive(cell, "improvement", String(entry.number), entry.name);
          }
        } else {
          impList.insertAdjacentHTML("beforeend", systemImprovementRow(entry));
        }
      }
    }

    block.addEventListener("click", event => {
      const toggle = event.target.closest(".mh-kit-toggle");
      if (!toggle || !block.contains(toggle)) return;
      event.preventDefault();
      event.stopPropagation();
      const kind = toggle.dataset.kitKind;
      if (kind === "improvement") void toggleKitImprovement(owner, theme, Number(toggle.dataset.kitNumber));
      else void toggleKitTag(owner, theme, kind, toggle.dataset.kitLetter);
    }, { capture: true });
  }
}

Hooks.on("renderCityCharacterSheet", (app, html) => {
  const root = html?.[0] ?? html;
  if (!(root instanceof HTMLElement)) return;
  try {
    decorateSystemSheet(app, root);
  } catch (err) {
    console.error(`${MODULE_ID} | theme kit: system sheet choices failed`, err);
  }
});
