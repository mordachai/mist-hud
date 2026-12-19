// card-sheet-context.js — render context of the card sheet, built from getters.js.
//
// Layer 1: the character's four main themes as two-sided cards.
// Layer 2: the character card, the crew theme(s) and every extra theme.
// Edit mode (phase 3) is the system's unlocked state (`actor.system.locked`
// false). Every card says what this user may do on it: `edit` = the edit
// controls, `own` = the play controls the system sheet also shows when
// locked. Shared by every game; what differs per game (art, fonts, labels,
// character card fields) comes from the system's own terms, CHARACTER_CARD
// below and the per-system CSS.

import { getActiveSystem } from "../constants.js";
import {
  getThemesAndTags, getMysteryFromTheme, getThemeImprovements,
  getCrewThemes, getAllExtraThemes, getBuildUpImprovements,
  getRelationshipTags, applyBurnState, getEssence,
} from "../getters.js";
import { gameTerms, isTagSelectable } from "./system-adapter.js";
import { getSelectionDirection } from "../hud-state.js";
import { canPick } from "../picks.js";
import { kitChoices } from "../theme-kit.js";

/** Layer 1 always shows four slots, like the system sheet (mainFourThemes). */
const MAIN_SLOTS = 4;

/** The character card and the compact sheet header use the same icon. */
export function characterCardIcon(system = getActiveSystem()) {
  return { legend: "fa-leaf", otherscape: "fa-user" }[system] ?? "fa-user-secret";
}

const pips = track => (track ?? []).map(v => ({ filled: !!v }));

/**
 * A theme's third track (Legend: Milestone), when the game has one: its
 * pips and its name, or null.
 */
function milestoneTrack(theme) {
  // Legend only: a Legend themebook used in another game (a Fellowship
  // crew in Otherscape) still names the track, but the game has none.
  if (getActiveSystem() !== "legend") return null;
  let label = "";
  try { label = theme?.getThemePropertyTerm?.("milestone") ?? ""; } catch { label = ""; }
  if (!label) return null;
  return { label, pips: pips(theme.system?.milestone) };
}

/**
 * Legend and Otherscape (the Mist Engine games): the theme's first power tag
 * is its title tag (getters.js isTitle), shown in place of the title, and the
 * card is laid out as on the printed theme cards: title tag, tags and
 * weakness on the paper; tracks, quest and the theme's notes on the colour.
 */
const MIST_ENGINE = new Set(["legend", "otherscape"]);

/**
 * The tags of a theme card: the title tag (Mist Engine games) apart from the
 * other power tags, the theme's notes (system.description, an HTML field)
 * as plain text for the textarea under the quest.
 */
function mistEngineView(theme, powerTags, { noTitle = false } = {}) {
  if (!MIST_ENGINE.has(getActiveSystem())) return { mistEngine: false, powerTags };
  const titleTag = noTitle ? null : powerTags.find(t => t.isTitle) ?? null;
  return {
    mistEngine:  true,
    titleTag,
    powerTags:   titleTag ? powerTags.filter(t => t !== titleTag) : powerTags,
    hasDescription: !!theme && "description" in (theme.system ?? {}),
    description: htmlToText(theme?.system?.description ?? ""),
  };
}

/**
 * The heading over a theme's improvements, per game: Otherscape calls them
 * Theme Specials (user, 2026-11-20).
 */
const IMPROVEMENTS_LABEL = { otherscape: "MistHUD.cardSheet.themeSpecials" };
const improvementsLabel = () =>
  game.i18n.localize(IMPROVEMENTS_LABEL[getActiveSystem()] ?? "CityOfMist.terms.improvements");

/** An HTML field as plain text (paragraphs and line breaks as new lines). */
export function htmlToText(html) {
  const value = String(html ?? "");
  if (!/[<&]/.test(value)) return value;
  // DOMParser: an inert document (no image loads, no handlers run).
  const doc = new DOMParser().parseFromString(
    value.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>\s*/gi, "\n"), "text/html");
  return (doc.body?.textContent ?? "").replace(/\n+$/, "");
}

/** Plain text (a textarea) back to an HTML field: one paragraph per line. */
export function textToHtml(text) {
  const value = String(text ?? "").replace(/\s+$/, "");
  if (!value) return "";
  return value.split("\n").map(line => `<p>${foundry.utils.escapeHTML(line)}</p>`).join("");
}

/**
 * The card type (the type class that picks the art in the per-system CSS) of
 * a crew theme, per game: the Legend crew theme is the Fellowship.
 */
const CREW_TYPE = { legend: "fellowship" };

/** Edit mode: the system's unlocked state. */
export const isEditMode = actor => !actor?.system?.locked;

/**
 * What this user may do on a card whose data belongs to `owner` (the
 * character, a crew, a danger): `own` = the play controls (attention +,
 * burn, send an improvement to chat…), `edit` = the edit controls too.
 */
function permissions(actor, owner) {
  const own = !!owner?.isOwner;
  return { own, edit: own && isEditMode(actor), forActor: actor };
}

/**
 * One tag. `burnAction`: "burn" (an unburned power tag), "unburn" (a burned
 * one), or null (weakness tags, or no ownership). The system sheet shows
 * burning in play mode only; the card sheet shows it in both.
 */
function tagView(t, owner, perms) {
  const doc = owner?.items.get(t.id);
  let burnAction = null;
  if (perms.own && doc) {
    if (t.burnState !== "unburned") burnAction = "unburn";
    else if (doc.isBurnable) burnAction = "burn";
  }
  const burnLabel = burnAction === "burn"
    ? game.i18n.format("MistHUD.cardSheet.burnTitle", { name: t.tagName })
    : burnAction === "unburn" ? game.i18n.localize("MistHUD.cardSheet.unburnTitle") : "";
  return {
    id:        t.id,
    name:      t.tagName,
    burnState: t.burnState,
    burned:    t.burnState === "burned",
    depth:     t.depth ?? 0,
    isTitle:   !!t.isTitle,
    crispy:    !!t.crispy,
    burnAction,
    burnLabel,
    edit:      perms.edit,
    // The tag's kit letter (the system's question_letter); "_" for bonus tags.
    letter:    doc?.system?.custom_tag ? "_" : doc?.system?.question_letter ?? "_",
    ...selectionView(doc, perms.edit, perms.forActor),
  };
}

// ── Theme kits (theme-kit.js) ───────────────────────────────────────────────

/**
 * Edit mode on a theme made from a kit (user, 2026-12-11): every tag of the
 * kit, the active ones (its tag items) ticked, the others unticked in letter
 * order; ticking makes the tag, unticking deletes it. Subtags stay under
 * their tag, bonus tags after the kit's.
 * @param {object[]} views   the theme's tagViews of one subtype, in order
 * @param {object[]} entries kitChoices().power / .weakness
 */
function mergeKitTags(views, entries) {
  const byLetter = new Map(entries.filter(e => e.active).map(e => [e.letter, e]));
  const blocks = [];
  for (const view of views) {
    if (view.depth > 0 && blocks.length) { blocks.at(-1).rows.push(view); continue; }
    const entry = view.letter !== "_" ? byLetter.get(view.letter) : null;
    const row = entry ? { ...view, isTitle: false, kitActive: true, kitLetter: entry.letter, kitLabel:
      game.i18n.format("MistHUD.themeKit.deactivate", { name: entry.name }) } : { ...view, isTitle: false };
    blocks.push({ letter: view.letter === "_" ? "\uffff" : view.letter, rows: [row] });
  }
  for (const entry of entries) {
    if (entry.active) continue;
    blocks.push({ letter: entry.letter, rows: [{
      id:        `kit-${entry.subtype}-${entry.letter}`,
      kitChoice: true,
      kitLetter: entry.letter,
      subtype:   entry.subtype,
      name:      entry.name,
      note:      entry.note,
      kitLabel:  game.i18n.format("MistHUD.themeKit.activate", { name: entry.name }),
    }] });
  }
  blocks.sort((a, b) => a.letter.localeCompare(b.letter));
  return blocks.flatMap(b => b.rows);
}

/** The kit's improvements on the back: ticked when the theme has them, the theme's others after. */
function mergeKitImprovements(views, entries) {
  const used = new Set();
  const rows = entries.map(entry => {
    const label = game.i18n.format(entry.active ? "MistHUD.themeKit.deactivate" : "MistHUD.themeKit.activate", { name: entry.name });
    const view = entry.active ? views.find(v => v.id === entry.improvementId) : null;
    if (view) {
      used.add(view.id);
      return { ...view, kitActive: true, kitNumber: entry.number, kitLabel: label };
    }
    return {
      id: `kit-imp-${entry.number}`, kitChoice: true, kitNumber: entry.number,
      name: entry.name, description: entry.description, uses: entry.uses, kitLabel: label,
    };
  });
  return [...rows, ...views.filter(v => !used.has(v.id))];
}

/** A kit theme in edit mode: its tags and improvements with the kit's choices; otherwise null. */
function kitView(owner, theme, perms, powerTags, weaknessTags, improvements) {
  // Player characters' themes (main and extra); not crews or dangers.
  if (!perms.edit || owner.system?.type !== "character") return null;
  const choices = kitChoices(owner, theme);
  if (!choices) return null;
  return {
    powerTags:    mergeKitTags(powerTags, choices.power),
    weaknessTags: mergeKitTags(weaknessTags, choices.weakness),
    improvements: mergeKitImprovements(improvements, choices.improvements),
  };
}

/**
 * How a tag is picked for the next roll (play mode, plan § 6.1; picks.js),
 * by anyone. A crew's or a danger's tag: for the character `forActor`.
 * Burned tags (any burn_state) can't be selected, as on the system sheet.
 * Also used for the deck's statuses and story tags (tags-deck.js).
 */
export function selectionView(doc, edit, forActor = null) {
  const selectable = !edit && isTagSelectable(doc) && canPick(doc, forActor);
  const direction = doc ? getSelectionDirection(doc, forActor) : 0;
  return {
    selectable,
    noSelect:  !edit && !!doc && !isTagSelectable(doc),
    selection: direction > 0 ? "positive" : direction < 0 ? "negative" : "",
    selectionLabel: direction > 0 ? game.i18n.localize("MistHUD.cardSheet.selectedPositive")
      : direction < 0 ? game.i18n.localize("MistHUD.cardSheet.selectedNegative") : "",
  };
}

/**
 * One improvement. In edit mode its name opens the edit dialog and it can be
 * deleted; in play mode (owner) its name posts it to chat, as on the system
 * sheet.
 */
function improvementView(imp, perms) {
  const uses = imp.uses ?? {};
  return {
    id:          imp.id,
    name:        imp.name,
    choice:      imp.choiceItem,
    description: imp.description,
    uses:        uses.max > 0 ? `${uses.current ?? 0}/${uses.max}` : "",
    expended:    !!uses.expended,
    edit:        perms.edit,
    send:        perms.own && !perms.edit,
  };
}

/**
 * Theme-level controls (main and linked themes): the theme type toggle, the
 * themebook / theme kit edit buttons, fade reset, adding tags and
 * improvements. Like the system sheet, new power tags and improvements are
 * offered whenever there are unspent upgrades, locked or not; weakness and
 * bonus tags only in edit mode.
 */
function themeControls(actor, theme, perms, unspent, crack) {
  const tbOrKit = theme?.getThemebookOrTK?.() ?? null;
  const isKit = !!tbOrKit?.isThemeKit?.();
  // Edit mode on a kit theme: the kit's choices replace the add buttons.
  const kitEdit = perms.edit && isKit && theme?.parent?.system?.type === "character";
  let customThemebook = false;
  try { customThemebook = !!theme?.hasCustomThemebook?.(); } catch { customThemebook = false; }
  let typeToggle = false;
  try { typeToggle = !!tbOrKit?.canHaveVariableThemeType?.(); } catch { typeToggle = false; }
  return {
    ...perms,
    typeToggle:        perms.edit && typeToggle,
    // A player character's theme kit: the MC only (CitySheet._editThemeKit).
    editKit:           perms.edit && isKit && (game.user.isGM || !actor.isPC?.()),
    editThemebook:     perms.edit && customThemebook,
    canResetFade:      perms.edit && unspent > 0 && (crack ?? []).some(Boolean),
    canAddPower:       perms.own && unspent > 0 && !kitEdit,
    canAddImprovement: perms.own && unspent > 0 && !kitEdit,
    kitEdit,
  };
}

/**
 * A theme card's tags and improvements (main and linked cards); a kit theme
 * in edit mode shows the kit's choices with them (kitView).
 */
function tagsAndImprovements(owner, theme, perms, t) {
  const power = (t.powerTags ?? []).map(tag => tagView(tag, owner, perms));
  const weakness = (t.weaknessTags ?? []).map(tag => tagView(tag, owner, perms));
  const improvements = owner ? getThemeImprovements(owner, t.id).map(imp => improvementView(imp, perms)) : [];
  const kit = owner && theme ? kitView(owner, theme, perms, power, weakness, improvements) : null;
  if (!kit) return { ...mistEngineView(theme, power), weaknessTags: weakness, improvements };
  const view = mistEngineView(theme, kit.powerTags, { noTitle: true });
  // Mist Engine: the kit's first tag (A, the title tag once taken) stands in
  // the title's place, taken or not, so it isn't the title and a row too
  // (user, 2026-12-11).
  const title = view.mistEngine ? view.powerTags.find(r => r.kitLetter && !r.depth) : null;
  if (title) {
    view.titleTag = title;
    view.powerTags = view.powerTags.filter(r => r !== title);
  }
  return {
    ...view,
    weaknessTags: kit.weaknessTags,
    improvements: kit.improvements,
    picks:        picksLeft(theme, weakness),
  };
}

/**
 * The selections a kit theme still asks for, shown in the row under the band:
 * power tags are the system's unspent upgrades (so a title tag given back
 * counts again), weakness tags one per theme. Null when there are none left.
 */
function picksLeft(theme, weaknessTags) {
  const power = Number(theme.system.unspent_upgrades) || 0;
  const weakness = weaknessTags.length ? 0 : 1;
  return power || weakness ? { power, weakness } : null;
}

/**
 * The motivation as the locked card shows it: inside quotes, any quotes the
 * player typed around it dropped first. Empty: the system's hint, unquoted.
 */
function motivationText(motivation, hint) {
  const text = String(motivation ?? "").trim().replace(/^["“”'‘’]+|["“”'‘’]+$/g, "").trim();
  return text ? `“${text}”` : hint;
}

/**
 * One theme card (front and back faces).
 * @param {Actor}  actor
 * @param {object} t      one entry of getThemesAndTags().themes
 * @param {object} flips  { [cardId]: true } for the cards showing their back
 */
function themeCard(actor, t, flips) {
  const info = getMysteryFromTheme(actor, t.id);
  const theme = actor.items.get(t.id);
  const motivation = theme?.system?.mystery ?? "";
  const unspent = t.unspent_upgrades || 0;
  const perms = permissions(actor, actor);
  // A themebook without a type (custom ones): the type the system gives the
  // theme (CityItem.getThemeType), as its own sheet does.
  let category = t.category;
  if (!category || /^(default|unknown)$/i.test(category)) {
    try { category = theme?.getThemeType?.() || category; } catch { /* keep it */ }
  }
  return {
    id:              t.id,
    empty:           false,
    ownerId:         actor.id,
    ...themeControls(actor, theme, perms, unspent, info.crack),
    topRow:          perms.edit,
    flipped:         !!flips[t.id],
    // Picks the background art in the per-system CSS (mythos, logos, mist…)
    type:            String(category ?? "default").toLowerCase(),
    category,
    themebook:       t.themebookLabel,
    title:           t.themeName,
    motivationLabel: info.prefix,
    motivation:      motivation || info.mysteryText,
    motivationText:  motivationText(motivation, info.mysteryText),
    motivationRaw:   motivation,
    motivationEmpty: !motivation,
    attentionLabel:  info.attentionLabel,
    crackLabel:      info.crackLabel,
    attention:       pips(info.attention),
    crack:           pips(info.crack),
    milestone:       milestoneTrack(theme),
    ...tagsAndImprovements(actor, theme, perms, t),
    improvementsLabel: improvementsLabel(),
    unspent,
    unspentLabel:    unspent > 0 ? game.i18n.format("MistHUD.cardSheet.unspentUpgrades", { count: unspent }) : "",
  };
}

/**
 * A crew or extra theme card: the theme lives on another actor (the crew, a
 * danger, or the character itself for its own extras).
 * @param {object} t      one entry of getCrewThemes() / getAllExtraThemes()
 * @param {object} flips  { [cardId]: true }
 * @param {Actor}  actor  the sheet's character (for the active-extra switch)
 */
function linkedThemeCard(t, flips, actor) {
  const owner = game.actors.get(t.actorId);
  const isExtra = t.category === "Extra";
  const unspent = t.unspent_upgrades || 0;
  const perms = permissions(actor, owner);
  const theme = owner?.items.get(t.id);
  const canOpenOwner = !!owner && owner.id !== actor.id && owner.testUserPermission(game.user, "OBSERVER");
  return {
    id:              t.id,
    empty:           false,
    ...themeControls(actor, theme, perms, unspent, t.crack),
    flipped:         !!flips[t.id],
    // Crew and extra themes use the extras art, whatever their themebook type.
    type:            isExtra ? "extra" : CREW_TYPE[getActiveSystem()] ?? "crew",
    category:        t.category,
    themebook:       t.themebookLabel,
    title:           t.name,
    ownerId:         t.actorId,
    ownerName:       owner && owner.id !== actor.id ? owner.name : "",
    // The Legend Fellowship (its actor is named like the theme), or a crew
    // named like its theme: the name once, as the title; the open-sheet
    // button keeps only its icon (the name in its tooltip).
    ownerSame:       !!owner && ((!isExtra && getActiveSystem() === "legend")
      || owner.name.trim().toLowerCase() === String(t.name ?? "").trim().toLowerCase()),
    // The crew's / danger's own sheet (CityCharacterSheet.openOwnerSheet).
    canOpenOwner,
    // The row under the band: the extra's state, the owner's sheet, the edit controls.
    topRow:          isExtra || canOpenOwner || perms.edit,
    motivationLabel: t.prefix,
    motivation:      t.mysteryText,
    motivationText:  motivationText(t.mystery, t.mysteryText),
    motivationRaw:   t.mystery ?? "",
    motivationEmpty: !t.mystery,
    attentionLabel:  t.attentionLabel,
    crackLabel:      t.crackLabel,
    attention:       pips(t.attention),
    crack:           pips(t.crack),
    milestone:       milestoneTrack(theme),
    ...tagsAndImprovements(owner, theme, perms, t),
    improvementsLabel: improvementsLabel(),
    unspent,
    unspentLabel:    unspent > 0 ? game.i18n.format("MistHUD.cardSheet.unspentUpgrades", { count: unspent }) : "",
    extra:           isExtra ? { active: !!t.active, canActivate: !t.active && actor.isOwner } : null,
  };
}

// ── Character card ───────────────────────────────────────────────────────────

/**
 * What the character card shows, per game. City of Mist: Mythos and Logos,
 * Help/Hurt per crewmate, story tags; the build-up track on the back.
 * Legend (phase 6): the Hero card of docs/character_card-hero_card.png:
 * name, player, the Fellowship relationships (companion | relationship
 * tag), Promise (the system's build-up track) and the Quintessences (the
 * improvements bought with it), all on the front; story tags only in the
 * deck. Otherscape (phase 7.3): name, player, Essence and the Crew
 * Relationships; Evolution and the Specials on the back.
 */
const CHARACTER_CARD = {
  "city-of-mist": {
    fields: [
      { key: "mythos", label: "CityOfMist.terms.mythos" },
      { key: "logos",  label: "CityOfMist.terms.logos" },
    ],
    helpHurt: true,
    // The build-up track and the improvements bought with it (system.buildup, unspentBU).
    buildUp: true,
  },
  legend: {
    label: "MistHUD.cardSheet.heroCard",
    fields: [],
    storyTags: false,
    relationships: "fellowship",
    // The build-up track on the front, as Promise and Quintessences.
    promise: true,
  },
  // Phase 7.3 (docs/character_card-OTHERSCAPE.png): name, player, Essence,
  // Crew Relationships on the front; Evolution (the checklist) and the
  // Specials on the back, no short description or biography there (the
  // biography is under the portrait).
  otherscape: {
    label: "MistHUD.cardSheet.characterCard",
    fields: [],
    storyTags: false,
    relationships: "crew",
    essence: true,
    evolution: true,
  },
};

/** The strings of the relationships table, per game (Legend: Fellowship). */
const RELATIONSHIP_STRINGS = {
  fellowship: "MistHUD.cardSheet.fellowship",
  crew:       "MistHUD.cardSheet.crewRel",
};

// ── Otherscape: Essence and Evolution ───────────────────────────────────────

/**
 * The essences on the HUD's essence chart (ui/essences/*.svg, getEssence):
 * a cube seen from a corner, Self the bottom face, Mythos the upper-left
 * face, Noise the upper-right one. Each essence sits where its theme types
 * meet: a single type at that face's outer corner, two types at the corner
 * their faces share, all three in the centre. `at` = the CSS class that
 * places its label. The HUD's description string (MistHUD.essence.<cls>).
 */
const ESSENCES = [
  { key: "Transhuman",   at: "top",         cls: "transhuman" },
  { key: "Singularity",  at: "upper-right", cls: "singularity" },
  { key: "Cyborg",       at: "lower-right", cls: "cyborg" },
  { key: "Real",         at: "bottom",      cls: "real" },
  { key: "Spiritualist", at: "lower-left",  cls: "spiritualist" },
  { key: "Avatar",       at: "upper-left",  cls: "avatar-conduit" },
  { key: "Conduit",      at: "upper-left-2", cls: "avatar-conduit" },
  { key: "Nexus",        at: "center",      cls: "nexus" },
];

/**
 * The character card's Essence (Otherscape): the HUD's chart for the theme
 * mix (getEssence), the eight essences around it with the actor's own
 * marked, burned or not (system.essence). The owner burns / restores it
 * (setEssenceBurn); in edit mode a click on an essence sets it (setEssence).
 */
function essenceView(actor, perms) {
  const themes = actor.items.filter(i => i.type === "theme");
  const { imageName, className } = getEssence(actor, themes);
  const active = actor.essence?.system?.systemName ?? "";
  const burned = !!actor.isEssenceBurned;
  const db = globalThis.CityDB;
  const nameOf = key => {
    let item = null;
    try { item = db?.getEssenceBySystemName?.(key) ?? null; } catch { item = null; }
    return item?.localizedName ?? item?.name ?? key;
  };
  const hint = cls => htmlToText(game.i18n.localize(`MistHUD.essence.${cls}`));
  return {
    image:  `modules/mist-hud/ui/essences/${imageName}`,
    name:   active && className !== "undefined" ? nameOf(active)
      : game.i18n.localize("Otherscape.message.noEssenceSelected"),
    burned,
    canBurn: perms.own && !!active,
    burnLabel: game.i18n.localize(burned ? "MistHUD.essence-burned" : "MistHUD.essence-burn"),
    canChoose: perms.edit,
    points: ESSENCES.map(e => ({
      key:    e.key,
      at:     e.at,
      label:  nameOf(e.key),
      active: e.key === active,
      hint:   hint(e.cls),
    })),
  };
}

/**
 * The Moments of Evolution printed on the back of the Otherscape character
 * card, in its order. `match`: the system's improvement names (its lang
 * key, and the compendium's English name) that tick the line; the three
 * Veteran Special lines are ticked by the Specials taken (any other
 * build-up improvement).
 */
const EVOLUTION = [
  { key: "NewEssence",          match: ["Otherscape.improvement.NewEssence.name", "Create a new type of Essence"] },
  { key: "ExtraBroadTag",       match: ["Otherscape.improvement.ExtraBroadTag.name", "Create Another Broad Power Tag"] },
  { key: "veteran" },
  { key: "veteran" },
  { key: "veteran" },
  { key: "RideOff",             match: ["Otherscape.improvement.RideOff.name", "Ride Off into the Sunset"] },
  { key: "SunderTheCosmology",  match: ["Otherscape.improvement.SunderTheCosmology.name", "Sunder the Cosmology"] },
  { key: "TotalReconstitution", match: ["Otherscape.improvement.TotalReconstitution.name", "Total Reconstitution"] },
];

const norm = s => String(s ?? "").trim().toLowerCase();

/** The Moment of Evolution an improvement name is, or "" (a Special). */
export function evolutionKeyOf(name) {
  const n = norm(name);
  const hit = EVOLUTION.find(e => e.match?.some(m => norm(game.i18n.localize(m)) === n));
  return hit?.key ?? "";
}

/**
 * The back of the Otherscape character card: the Evolution checklist (the
 * build-up improvements the character took, ticked with the X mark), the
 * Evolution Points (the build-up track) beside its heading, and the
 * Specials (the Veteran Specials taken) on ruled lines.
 */
function evolutionView(actor, perms) {
  const buildUp = buildUpView(actor, perms);
  const owned = getBuildUpImprovements(actor);
  const moments = new Map();
  const specials = [];
  for (const imp of owned) {
    const key = evolutionKeyOf(imp.name);
    if (key && !moments.has(key)) moments.set(key, imp);
    else specials.push(imp);
  }
  let veteran = 0;
  const lines = EVOLUTION.map(e => {
    const imp = e.key === "veteran" ? specials[veteran++] ?? null : moments.get(e.key) ?? null;
    return {
      key:     e.key,
      label:   game.i18n.localize(`MistHUD.cardSheet.evolution.${e.key}`),
      done:    !!imp,
      impId:   imp?.id ?? "",
      impName: imp?.name ?? "",
      // An open line is ticked by taking that improvement (unspent points).
      canTake: !imp && buildUp.canAdd,
      canDelete: !!imp && perms.edit,
    };
  });
  return {
    ...buildUp,
    lines,
    specials: specials.map(imp => improvementView(imp, perms)),
  };
}

/** The players who own this character (non-GM owners). */
const playerNames = actor => game.users
  .filter(u => !u.isGM && actor.testUserPermission(u, "OWNER"))
  .map(u => u.name)
  .join(", ");

/**
 * Help and Hurt this character holds, one line per crewmate a Help or Hurt
 * of theirs points at (the "+" next to the Crew title adds one; fixes
 * 2026-11-19). A Help / Hurt with no target yet gets a "?" line.
 */
function crewmates(actor) {
  const juice = actor.items.filter(i => i.type === "juice"
    && (i.system?.subtype === "help" || i.system?.subtype === "hurt"));
  const amount = (kind, id) => juice
    .filter(i => i.system.subtype === kind && (i.system.targetCharacterId ?? "") === id)
    .reduce((sum, i) => sum + (Number(i.system.amount) || 0), 0);
  const ids = [...new Set(juice.map(i => i.system.targetCharacterId ?? ""))];
  return ids
    .map(id => ({
      id,
      name: game.actors.get(id)?.name ?? "?",
      help: amount("help", id),
      hurt: amount("hurt", id),
    }))
    .sort((a, b) => (a.id ? 0 : 1) - (b.id ? 0 : 1) || a.name.localeCompare(b.name));
}

/** The build-up track, its unspent improvements and the improvements bought with it. */
function buildUpView(actor, perms) {
  const sys = actor.system ?? {};
  const terms = gameTerms();
  const unspent = Number(sys.unspentBU) || 0;
  return {
    label:             terms.buildUpPoints,
    improvementsLabel: terms.evolution,
    pips:              pips(sys.buildup),
    unspent,
    unspentLabel:      unspent > 0 ? game.i18n.format("MistHUD.cardSheet.unspentBuildUp", { count: unspent }) : "",
    canAdd:            perms.own && unspent > 0,
    improvements:      getBuildUpImprovements(actor).map(imp => improvementView(imp, perms)),
  };
}

/**
 * The Fellowship relationships (Legend), one row per companion: the
 * relationship tags (subtype "relationship"; the companion is the module
 * flag RELATIONSHIP_TARGET, as in the HUD), then the other player
 * characters with no tag yet (an empty row; "+" makes their tag).
 */
function relationshipsView(actor, perms, newTag, kind = "fellowship") {
  const { tags, openSlots } = getRelationshipTags(actor);
  const rows = tags.map(t => ({
    id:         t.id,
    name:       t.tagName,
    burnState:  t.burnState,
    targetId:   t.targetId ?? "",
    targetName: t.targetName || "?",
    isNew:      !!newTag && t.id === newTag,
    edit:       perms.edit,
    ...selectionView(actor.items.get(t.id), perms.edit),
  }));
  const open = openSlots.map(a => ({ targetId: a.id, targetName: a.name }));
  // The companions a row may name (edit mode): the other player characters,
  // plus anyone a tag already names.
  const companions = game.actors
    .filter(a => a.type === "character" && a.id !== actor.id
      && (a.hasPlayerOwner || rows.some(r => r.targetId === a.id)))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(a => ({ id: a.id, name: a.name }));
  for (const row of rows) {
    row.companions = companions.map(c => ({ ...c, selected: c.id === row.targetId }));
  }
  const base = RELATIONSHIP_STRINGS[kind] ?? RELATIONSHIP_STRINGS.fellowship;
  const strings = Object.fromEntries(["title", "companion", "tag", "tagPlaceholder", "add", "none"]
    .map(k => [k, game.i18n.localize(`${base}.${k}`)]));
  strings.addFor = `${base}.addFor`;
  return { kind, rows, open, strings };
}

async function characterCard(actor, flips, storyTags, newStoryTag) {
  const system = getActiveSystem();
  const config = CHARACTER_CARD[system] ?? {};
  const sys = actor.system ?? {};
  const perms = permissions(actor, actor);
  const TextEditor = foundry.applications.ux.TextEditor.implementation;
  const biography = sys.biography
    ? await TextEditor.enrichHTML(sys.biography, { secrets: actor.isOwner, relativeTo: actor })
    : "";
  return {
    id:          "character",
    character:   true,
    ownerId:     actor.id,
    ...perms,
    type:        "character",
    flipped:     !!flips.character,
    category:    "Character",
    fontIcon:    characterCardIcon(system),
    themebook:   game.i18n.localize(config.label ?? "MistHUD.cardSheet.characterCard"),
    title:       actor.name,
    player:      playerNames(actor),
    fields:      (config.fields ?? []).map(f => ({
      key:   f.key,
      label: game.i18n.localize(f.label),
      value: sys[f.key] ?? "",
    })),
    helpHurt:    !!config.helpHurt,
    crewmates:   config.helpHurt ? crewmates(actor) : [],
    showStoryTags: config.storyTags !== false,
    relationships: config.relationships ? relationshipsView(actor, perms, newStoryTag, config.relationships) : null,
    essence:     config.essence ? essenceView(actor, perms) : null,
    evolution:   config.evolution ? evolutionView(actor, perms) : null,
    // The back's short description and biography (not on the Otherscape card).
    showBackText: !config.evolution,
    // The game's name at the foot of the front (Legend: in its CSS).
    footer:      config.evolution ? "Otherscape" : "",
    // Story tags: "+" for the owner (both modes; the new tag's name is a
    // field here), edit and delete in edit mode, as on the theme cards.
    storyTags:   storyTags.map(t => ({
      id:        t.id,
      name:      t.tagName,
      burnState: t.burnState,
      temporary: !!t.temporary,
      permanent: !!t.permanent,
      isNew:     !!newStoryTag && t.id === newStoryTag,
      edit:      perms.edit,
      ...selectionView(actor.items.get(t.id), perms.edit),
    })),
    shortDescription: sys.short_description ?? "",
    biography,
    biographyText: htmlToText(sys.biography ?? ""),
    buildUp:     config.buildUp ? buildUpView(actor, perms) : null,
    promise:     config.promise ? {
      ...buildUpView(actor, perms),
      // The Hero card names them Quintessences (the system: Moments of Fulfillment).
      improvementsLabel: game.i18n.localize("MistHUD.cardSheet.quintessences"),
    } : null,
  };
}

// ── Backpack (Legend) and loadout (Otherscape) ──────────────────────────────

/**
 * The games with a backpack / loadout card: the system's loadout theme
 * (actor.loadout). Legend's backpack is tucked behind the cards and slides
 * up (toggleBackpack); Otherscape's loadout always shows (`fixed`, phase
 * 7.2, user 2026-11-20), in the room over the last two cards.
 */
const BACKPACK = {
  legend: {
    label: "Legend.terms.loadoutTheme.name", fallback: "MistHUD.cardSheet.backpack",
    type: "backpack", icon: "Backpack",
    add: "MistHUD.cardSheet.addLoadoutTag", empty: "MistHUD.cardSheet.noLoadoutTags",
    create: "MistHUD.cardSheet.createBackpack",
  },
  otherscape: {
    label: "Otherscape.terms.loadoutTheme.name", fallback: "MistHUD.cardSheet.loadout",
    type: "loadout", icon: "Loadout", fixed: true,
    add: "MistHUD.cardSheet.addLoadoutTagOS", empty: "MistHUD.cardSheet.noLoadoutTagsOS",
    create: "MistHUD.cardSheet.createLoadout",
  },
};

/**
 * The backpack (Legend, phase 6) or loadout (Otherscape, phase 7.2) card:
 * the loadout theme's tags as rows, each followed by its subtags, as the
 * system sheet nests them (system.parentId). A subtag is whatever its
 * subtype says: a weakness tag (the system's "add weakness"), or a loadout
 * tag the player put under another one in the tag's edit dialog, which is
 * carried or left at home on its own. A tag whose parent is gone is listed
 * at the top. Null in games without one.
 * @param {Actor} actor
 */
export function buildBackpackContext(actor) {
  const config = BACKPACK[getActiveSystem()];
  if (!config || !actor) return null;
  const theme = actor.loadout ?? null;
  const perms = permissions(actor, actor);
  const all = theme?.tags?.() ?? [];
  const sorted = list => [...list].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  const ids = new Set(all.map(t => t.id));
  const parentOf = t => (ids.has(t.system?.parentId) ? t.system.parentId : null);
  const isWeakness = t => t.system?.subtype === "weakness";
  const childrenOf = id => sorted(all.filter(t => parentOf(t) === id));
  // Play mode (both games) and Legend's backpack always: what is equipped
  // first (user, 2026-12-05: easier to see all at once), at every level. A
  // branch counts as equipped when its tag or any subtag in it is carried;
  // it moves as a whole, its weaknesses with it. Otherscape's edit mode
  // keeps the system's order, so a row stays put when it is toggled.
  const equippedFirst = !isEditMode(actor) || !config.fixed;
  const byEquipped = list => {
    if (!equippedFirst) return list;
    const on = b => b.some(r => r.carried);
    return [...list.filter(on), ...list.filter(b => !on(b))];
  };
  const view = (tag, depth) => {
    const subtype = tag.system?.subtype ?? "loadout";
    const weakness = subtype === "weakness";
    const base = applyBurnState(actor, tag.id, subtype);
    return {
      ...tagView({ ...base, depth }, actor, perms),
      weakness,
      carried: !weakness && !!tag.system?.activated_loadout,
      // The system's canTakeLoadoutWeakness: a loadout tag without subtags.
      canAddWeakness: subtype === "loadout" && !all.some(t => t.system?.parentId === tag.id),
    };
  };
  // A loadout tag and everything under it (seen: a parent cycle can't
  // loop): its weaknesses right below it, then its loadout subtags (user,
  // 2026-12-05: a weakness must follow its parent). A weakness steps in at
  // most one level: on its own it lines up with the tags, under a tag or a
  // subtag with the subtags.
  const seen = new Set();
  const branch = (tag, depth) => {
    if (seen.has(tag.id)) return [];
    seen.add(tag.id);
    const kids = childrenOf(tag.id);
    const weak = kids.filter(isWeakness).flatMap(t => branch(t, depth + 1));
    const subs = byEquipped(kids.filter(t => !isWeakness(t)).map(t => branch(t, depth + 1)));
    return [view(tag, isWeakness(tag) ? Math.min(depth, 1) : depth), ...weak, ...subs.flat()];
  };
  const branches = childrenOf(null).map(tag => branch(tag, 0));
  // Anything left (a parent cycle) still shows, at the top level.
  for (const t of sorted(all)) if (!seen.has(t.id)) branches.push(branch(t, 0));
  // Legend keeps the carried tags first in edit mode too (user, 2026-11-20):
  // the first rows peek out above the cards while the backpack is tucked away.
  const tags = byEquipped(branches.filter(b => b.length)).flat();
  let label = game.i18n.localize(config.label);
  if (label === config.label) label = game.i18n.localize(config.fallback);
  // The loadout's two columns are filled column by column: rows per column.
  const rowCount = tags.length;
  return {
    id:       "backpack",
    themeId:  theme?.id ?? "",
    ownerId:  actor.id,
    ...perms,
    exists:   !!theme,
    type:     config.type,
    icon:     config.icon,
    fixed:    !!config.fixed,
    rows:     Math.max(1, Math.ceil(rowCount / 2)),
    strings:  {
      add:    game.i18n.localize(config.add),
      empty:  game.i18n.localize(config.empty),
      create: game.i18n.localize(config.create),
    },
    label,
    tags,
  };
}

/**
 * Layer 2: the character card, then the crew theme(s), then every extra
 * theme (the active one marked).
 * @param {Actor}  actor
 * @param {object} flips  { [cardId]: true }
 * @param {object} [options]
 * @param {string} [options.newStoryTag]  a story tag just made from the character card (its name is a field)
 * @returns {Promise<{activeSystem: string, cards: object[], owners: string[]}>}
 *   owners: ids of the other actors whose themes are shown (crew, dangers),
 *   so the sheet can re-render when they change.
 */
export async function buildLayer2Context(actor, flips = {}, { newStoryTag = null } = {}) {
  // newStoryTag: a story tag, or (Legend) a relationship tag, just made on
  // the character card (its name is a field).
  const { storyTags } = getThemesAndTags(actor);
  const linked = [...getCrewThemes(actor), ...getAllExtraThemes(actor)];
  const cards = [
    await characterCard(actor, flips, storyTags, newStoryTag),
    ...linked.map(t => linkedThemeCard(t, flips, actor)),
  ];
  const owners = [...new Set(linked.map(t => t.actorId).filter(id => id && id !== actor.id))];
  return { activeSystem: getActiveSystem(), cards, owners };
}

/**
 * Layer 1: the four main themes in the system's order (actor.mainThemes:
 * sorted by theme type, without extras or the loadout), padded with empty
 * slots.
 * @param {Actor}  actor
 * @param {object} flips  { [cardId]: true }
 */
export function buildLayer1Context(actor, flips = {}) {
  const { themes } = getThemesAndTags(actor);
  const byId = new Map(themes.map(t => [t.id, t]));
  const order = actor.mainThemes?.map(th => th.id) ?? themes.map(t => t.id);
  const cards = order
    .filter(id => byId.has(id))
    .slice(0, MAIN_SLOTS)
    .map(id => themeCard(actor, byId.get(id), flips));
  // An empty slot adds a theme (the system sheet offers it locked or not).
  const canAdd = !!actor.isOwner;
  while (cards.length < MAIN_SLOTS) cards.push({ id: `empty-${cards.length}`, empty: true, canAdd });
  return { activeSystem: getActiveSystem(), cards };
}

/** The crew sheet's slots: the system's crew sheet takes up to three themes. */
export const CREW_SLOTS = 3;

/**
 * The crew card sheet (user, 2026-11-29): the crew's themes as the same
 * theme cards (the crew art, as on the characters' layer 2), padded in edit
 * mode with empty slots that add a theme. More themes than slots fan out.
 * @param {Actor}  actor  the crew
 * @param {object} flips  { [cardId]: true }
 */
export function buildCrewLayerContext(actor, flips = {}) {
  const { themes } = getThemesAndTags(actor);
  const byId = new Map(themes.map(t => [t.id, t]));
  const order = actor.mainThemes?.map(th => th.id) ?? themes.map(t => t.id);
  const type = CREW_TYPE[getActiveSystem()] ?? "crew";
  const cards = order
    .filter(id => byId.has(id))
    .map(id => ({ ...themeCard(actor, byId.get(id), flips), type }));
  // The empty Add Theme slots only in edit mode (user, 2026-11-30): in play
  // mode the crew shows just its themes, from the left (card-sheet.css).
  if (actor.isOwner && isEditMode(actor)) {
    while (cards.length < CREW_SLOTS) cards.push({ id: `empty-${cards.length}`, empty: true, canAdd: true });
  }
  return { activeSystem: getActiveSystem(), cards };
}

/**
 * The NPC card's Themes tab (user, 2026-11-29): a danger's main themes as
 * the same theme cards the players have, in the system's order, with no
 * empty slots. Tags hidden from the players stay off a non-GM's cards.
 * @param {Actor}  actor  the danger
 * @param {object} flips  { [cardId]: true }
 */
export function buildDangerThemeCards(actor, flips = {}) {
  const { themes } = getThemesAndTags(actor);
  const byId = new Map(themes.map(t => [t.id, t]));
  const shown = t => game.user.isGM || !actor.items.get(t.id)?.system?.hidden;
  return (actor.mainThemes ?? [])
    .map(th => byId.get(th.id))
    .filter(Boolean)
    .slice(0, MAIN_SLOTS)
    .map(t => {
      const card = themeCard(actor, {
        ...t,
        powerTags:    (t.powerTags ?? []).filter(shown),
        weaknessTags: (t.weaknessTags ?? []).filter(shown),
      }, flips);
      // A theme from a Loadout themebook is still a theme card here, not
      // the loadout's backpack card (its art and layout): the neutral card.
      if (card.type === "loadout") card.type = "default";
      return card;
    });
}
