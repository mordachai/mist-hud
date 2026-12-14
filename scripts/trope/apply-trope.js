/**
 * Apply a trope to an actor (docs/trope-plan.md § 7).
 *
 * A trope is a plain object shaped like the § 4 data model:
 *   { name, fixed: [kitUuid], choices: [{ label, pick, options: [kitUuid] }],
 *     loadout: [{ name, description, weaknesses: [String], group }],
 *     sharedTags: [{ name, kind: "weakness"|"note", members: [loadoutIndex] }] }
 *
 * `selections` = {
 *   choices: [[uuid, …], …]   one array per `choices` group (default: the first `pick` options)
 *   groups:  { [group]: index } the loadout entry kept per `group` (default: the first of the group)
 * }
 *
 * Everything goes through the city-of-mist system's own helpers (addThemeKit,
 * addTag, createLoadoutTheme / Tag / Weakness): no module flags. In Legend and
 * Otherscape, and for City of Mist's joined halves (applyHalves), each new theme
 * starts with its kit's first power tag active. Nothing blocks: a
 * broken UUID is skipped and reported, a kit of another game only warns.
 */
import { MODULE_ID, getActiveSystem } from "../constants.js";
import { joinHalves, HALF_THEMES } from "./half-tropes.js";

const t = (key, data) => data ? game.i18n.format(key, data) : game.i18n.localize(key);

/** Is the actor already a character with themes (a loadout theme does not count)? */
function hasThemes(actor) {
  return actor.items.some(i => i.type === "theme" && !i.isLoadoutTheme?.());
}

async function confirmRewrite(actor, trope) {
  const DialogV2 = foundry.applications.api.DialogV2;
  const esc = foundry.utils.escapeHTML;
  return DialogV2.confirm({
    window: { title: t("MistHUD.trope.confirmTitle") },
    content: `<p>${t("MistHUD.trope.confirmExisting", { actor: esc(actor.name), trope: esc(trope.name ?? "") })}</p>`,
    yes: { label: t("MistHUD.trope.confirmYes"), icon: "fa-solid fa-triangle-exclamation" },
    no:  { label: t("MistHUD.trope.confirmNo") },
    rejectClose: false,
  });
}

/**
 * Remove what a trope builds, so the troupe replaces it: every theme (the loadout theme
 * too) with its embedded kit, tags and improvements, and the loadout tags with their
 * weaknesses. Story tags, relationship tags, statuses, clues and the rest stay.
 */
async function clearBuild(actor) {
  const themeIds = new Set(actor.items.filter(i => i.type === "theme").map(i => i.id));
  const gone = new Set(themeIds);
  const doomed = i => (i.type === "tag" && (themeIds.has(i.system.theme_id) || i.system.subtype === "loadout"))
    || (i.type === "improvement" && themeIds.has(i.system.theme_id));
  for (const i of actor.items) if (i.type === "themekit" || doomed(i)) gone.add(i.id);
  for (const i of actor.items) if (i.type === "tag" && gone.has(i.system.parentId)) gone.add(i.id);
  await actor.deleteEmbeddedDocuments("Item", [...gone]);
}

/** The kit uuids of the fixed list plus each choice group's selection (or its default). */
function kitUuids(trope, selections) {
  const list = [...(trope.fixed ?? [])];
  (trope.choices ?? []).forEach((group, i) => {
    const pick = Math.max(1, Number(group.pick) || 1);
    const chosen = selections?.choices?.[i];
    list.push(...(Array.isArray(chosen) ? chosen : (group.options ?? []).slice(0, pick)));
  });
  return list;
}

/** The loadout entries to apply: ungrouped ones, and one entry per `group`. Returns [{ entry, index }]. */
function loadoutEntries(trope, selections) {
  const entries = (trope.loadout ?? []).map((entry, index) => ({ entry, index }));
  const kept = new Map(); // group → index
  for (const { entry, index } of entries) {
    const g = entry.group;
    if (!g || kept.has(g)) continue;
    kept.set(g, selections?.groups?.[g] ?? index);
  }
  return entries.filter(({ entry, index }) => !entry.group || kept.get(entry.group) === index);
}

/**
 * addThemeKit takes the kit *document*, as the card sheet's drop does: it reads
 * `tk.displayedName`, which a toObject() copy lacks (the theme would be created
 * without a name and fail validation, leaving a stray kit item). Foundry drops
 * the compendium _id on embedding. addThemeKit also returns undefined silently
 * when it refuses, so success is a new theme appearing. Returns that theme.
 */
async function addKit(actor, kit, isExtra) {
  const before = new Set(actor.items.filter(i => i.type === "theme").map(i => i.id));
  await actor.addThemeKit(kit, isExtra);
  return actor.items.find(i => i.type === "theme" && !before.has(i.id)) ?? null;
}

/**
 * Mist Engine: every theme must answer its first power tag question, so activate that tag
 * for the player. It spends one of the new theme's upgrades, as ticking it
 * would, leaving the free picks. A failure is only logged: the theme stands.
 */
async function addFirstPowerTag(actor, theme, kit) {
  try {
    const letter = kit.themekit_getTags?.("power")?.find(x => (x.tagname ?? x.name)?.trim())?.letter;
    if (!letter || !(Number(theme.system.unspent_upgrades) >= 1)) return;
    await actor.addTag(theme.id, "power", letter, { noEdit: true });
  } catch (err) {
    console.warn(`${MODULE_ID} | trope: first power tag of ${kit.name} not added`, err);
  }
}

async function applyLoadout(actor, trope, selections, report) {
  const entries = loadoutEntries(trope, selections);
  if (!entries.length) return;
  if (!globalThis.CityDB?.getLoadoutThemebook?.()) { report.loadoutSkipped = true; return; }
  if (!actor.loadout) await actor.createLoadoutTheme();
  const made = new Map(); // trope loadout index → tag
  for (const { entry, index } of entries) {
    const tag = await actor.createLoadoutTag();
    await tag.update({ name: entry.name, "system.description": entry.description ?? "" });
    made.set(index, tag);
    report.tags.push(entry.name);
    for (const w of entry.weaknesses ?? []) {
      const weak = await actor.createLoadoutWeakness(tag.id);
      await weak.update({ name: w });
      report.weaknesses++;
    }
  }
  for (const shared of trope.sharedTags ?? []) {
    for (const index of shared.members ?? []) {
      const tag = made.get(index);
      if (!tag) continue; // an alternative that was not chosen
      const hasOwn = (trope.loadout[index].weaknesses ?? []).length > 0;
      if (shared.kind === "weakness" && !hasOwn) {
        const weak = await actor.createLoadoutWeakness(tag.id);
        await weak.update({ name: shared.name });
        report.weaknesses++;
      } else {
        const text = shared.kind === "weakness" ? shared.name : `(all: ${shared.name})`;
        const desc = tag.system.description ?? "";
        await tag.update({ "system.description": desc ? `${desc} ${text}` : text });
      }
    }
  }
}

/** A trope item (`mist-hud.trope`) → the plain shape; a plain object passes through. */
function tropeData(trope) {
  if (trope?.documentName !== "Item") return trope;
  const { fixed, choices, loadout, sharedTags } = trope.system.toObject();
  return { name: trope.name, fixed, choices, loadout, sharedTags };
}

/**
 * @param {object} trope       trope data (or a trope item) (see the file header)
 * @param {Actor}  actor
 * @param {object} [selections]
 * @returns {Promise<object|null>} the report, or null when cancelled
 */
export async function applyTrope(trope, actor, selections = {}) {
  trope = tropeData(trope);
  if (!trope || !actor) return null;
  const system = getActiveSystem();
  const report = { themes: [], extra: [], skipped: [], warned: [], tags: [], weaknesses: 0, loadoutSkipped: false };

  // Resolve the kits first, so a broken link never leaves half a character.
  const kits = [];
  for (const uuid of kitUuids(trope, selections)) {
    const kit = await fromUuid(uuid).catch(() => null);
    if (!kit || kit.type !== "themekit") { report.skipped.push(uuid); continue; }
    if (!kit.isSystemCompatible?.(system)) report.warned.push(kit.name);
    kits.push(kit);
  }

  // A character that already has themes: a full rewrite, only after the user agrees.
  if (kits.length && hasThemes(actor)) {
    if (!await confirmRewrite(actor, trope)) return null;
    await clearBuild(actor);
  }
  // Joined halves are a whole new character: `finalized` (set by the first attention
  // marked, never reset) would give each theme one upgrade instead of three.
  if (trope.halves && kits.length && actor.system.finalized) await actor.update({ "system.finalized": false });

  // addThemeKit refuses a fifth main theme silently: count first, pass isExtra.
  let main = actor.getThemes().length;
  for (const kit of kits) {
    const isExtra = main > 3;
    const theme = await addKit(actor, kit, isExtra);
    if (theme) {
      (isExtra ? report.extra : report.themes).push(kit.name);
      if (!isExtra) main++;
      // City of Mist has no first (title) tag: all its power tags are picks, except
      // in its rapid character creation (the joined halves), where each kit gives one.
      if (trope.halves || system === "legend" || system === "otherscape") await addFirstPowerTag(actor, theme, kit);
    } else report.skipped.push(kit.name);
  }

  try {
    await applyLoadout(actor, trope, selections, report);
  } catch (err) {
    console.error(`${MODULE_ID} | trope loadout failed`, err);
    ui.notifications.error(t("MistHUD.trope.loadoutFailed", { error: err.message }));
  }

  notify(trope, actor, report);
  return report;
}

/**
 * City of Mist: join a Mythos or Mist half with a Logos half and apply the result.
 * @param {object} build
 * @param {object} build.first   the Mythos / Mist half (trope item or plain data)
 * @param {object} build.logos   the Logos half
 * @param {number} build.level   1–3, the number of themes from the first half
 * @param {object} [build.picks] { first: [[uuid]], logos: [[uuid]] } per `choices` group
 * @param {Actor} actor
 * @returns {Promise<object|null>} the report, or null when cancelled
 */
export async function applyHalves({ first, logos, level, picks } = {}, actor) {
  first = halfData(first);
  logos = halfData(logos);
  const { kits, complete } = joinHalves(first, logos, level, picks);
  const report = await applyTrope({ name: `${first.name} / ${logos.name}`, fixed: kits, halves: true }, actor);
  if (report && !complete) ui.notifications.warn(t("MistHUD.trope.incomplete", { n: kits.length, total: HALF_THEMES }));
  return report;
}

/** A half as plain data: its name, side and kits. */
function halfData(trope) {
  if (trope?.documentName !== "Item") return trope;
  const { side, fixed, choices } = trope.system.toObject();
  return { name: trope.name, side, fixed, choices };
}

function notify(trope, actor, r) {
  const n = ui.notifications;
  n.info(t("MistHUD.trope.applied", {
    trope: trope.name ?? "", actor: actor.name,
    themes: r.themes.length, extra: r.extra.length, tags: r.tags.length,
  }));
  if (r.skipped.length) n.warn(t("MistHUD.trope.skipped", { list: r.skipped.join(", ") }));
  if (r.warned.length) n.warn(t("MistHUD.trope.otherGame", { list: r.warned.join(", ") }));
  if (r.loadoutSkipped) n.warn(t("MistHUD.trope.noLoadout"));
}

/** Expose for the console: game.modules.get("mist-hud").api.applyTrope(...) / applyHalves(...) */
Hooks.once("init", () => {
  const mod = game.modules.get(MODULE_ID);
  if (mod) mod.api = { ...(mod.api ?? {}), applyTrope, applyHalves };
});
