// npc-card-context.js — the NPC card's render context (docs/npc-card-plan.md
// § 2): what each face shows, read from the system's documents. Nothing here
// writes. The move groups come from npc-moves.js (shared with the NPC HUD)
// and the move text from parseMoveText (npc-helpers.js), so the card shows
// exactly what the HUD shows.

import { groupNpcMoves } from "../npc-moves.js";
import { moveMarkerHtml, parseMoveText } from "../npc-helpers.js";
import { getSelectionDirection, isTagBurned, selectionInfluence } from "../hud-state.js";

const loc = key => game.i18n.localize(key);

/** The core's placeholder portrait: the card uses the token image instead. */
const DEFAULT_IMG = "icons/svg/mystery-man.svg";

/** Collective size / Scale goes 0–6. */
const COLLECTIVE_MAX = 6;

/** The actor image, else the token image, else the placeholder (plan § 2.1). */
export function npcPortrait(actor) {
  const img = actor.img && actor.img !== DEFAULT_IMG ? actor.img : null;
  const token = actor.token?.texture?.src ?? actor.prototypeToken?.texture?.src;
  return img || token || actor.img || DEFAULT_IMG;
}

/** The template an inherited document comes from (its owner), or null when it is the actor's own. */
function templateOf(doc, actor) {
  const owner = doc?.parent;
  return owner && owner !== actor && owner.id !== actor.id ? owner : null;
}

/** "positive" / "negative" / "" from the system's selection. */
function selectionClass(doc) {
  const direction = getSelectionDirection(doc);
  return direction > 0 ? "positive" : direction < 0 ? "negative" : "";
}

/** What parseMoveText needs about the actor. */
function textContext(actor) {
  return {
    collectiveSize: actor.system.collectiveSize,
    name: actor.name,
    pronouns: actor.pronouns ?? [],
  };
}

// ── Front ─────────────────────────────────────────────────────────────────────

/** Spectrums (City of Mist) or limits (Otherscape, Legend): own and inherited. */
function spectrumChips(actor) {
  const list = typeof actor.getSpectrums === "function"
    ? [...actor.getSpectrums()]
    : actor.items.filter(i => i.type === "spectrum");
  return list.map(s => {
    const template = templateOf(s, actor);
    const max = Number(s.system.maxTier);
    return {
      id: s.id,
      name: s.name,
      tier: !max || max >= 999 ? "–" : max,
      template: template?.name ?? "",
    };
  });
}

/**
 * One move, as the card shows it. `marked`: the template draws the › / »
 * marker. A list move whose name is hidden gets its subtype's marker
 * (`marker`, HTML) instead: in play, the name or the marker posts the move.
 */
function moveView(move, actor, { marked = false } = {}) {
  const id = move._id ?? move.id;
  const own = actor.ownsMove?.(id) ?? true;
  const template = own ? null : actor.getGMMoves?.().find(m => m.id === id)?.parent;
  const showName = !move.system?.hideName;
  const subtype = move.system?.subtype ?? "";
  const ownMarker = !marked && !showName;
  return {
    id,
    name: move.name,
    showName,
    subtype,
    marker: ownMarker ? moveMarkerHtml(subtype) : "",
    html: parseMoveText(move.system?.description ?? "", { ...textContext(actor), move, marked: marked || ownMarker }),
    template: template?.name ?? (own ? "" : "?"),
  };
}

/** A threat (soft move) with its consequences. */
function threatView(threat, actor) {
  return {
    ...moveView(threat, actor, { marked: true }),
    consequences: (threat.consequences ?? []).map(c => moveView(c, actor, { marked: true })),
  };
}

/**
 * The move sections of the front, in the game's order (plan § 2.5):
 * [{ key, label, kind: "list" | "threats" | "might", moves }].
 * Otherscape and Legend limit moves are returned apart (`limitMoves`): they
 * go under the limit chips.
 */
function moveSections(actor, game) {
  const groups = groupNpcMoves(actor, game);
  const sections = [];
  const add = (key, label, kind, moves) => {
    if (moves?.length) sections.push({ key, label, kind, moves });
  };

  if (game === "otherscape" || game === "legend") {
    const limitMoves = (groups.Limits ?? []).map(m => moveView(m, actor, { marked: true }));
    const threats = (groups.Threats ?? []).map(t => threatView(t, actor));
    const specials = (groups.Specials ?? []).map(m => moveView(m, actor));
    if (game === "legend") {
      // Might lines: the -G- / -O- / -A- markers are already icons (npc-moves.js).
      add("might", loc("MistHUD.npcCard.might"), "might", (groups.Custom ?? []).map(m => ({
        id: m._id ?? m.id, name: m.name, html: m.legendCustom?.processedDescription ?? "",
      })));
      add("specials", loc("MistHUD.npcCard.specialFeatures"), "list", specials);
      add("threats", loc("MistHUD.npcCard.threatsConsequences"), "threats", threats);
    } else {
      add("specials", loc("MistHUD.npcHud.specials"), "list", specials);
      add("threats", loc("MistHUD.npcCard.threatsConsequences"), "threats", threats);
      add("custom", loc("MistHUD.npcHud.customMoves"), "list",
        (groups.Custom ?? []).map(m => moveView(m, actor)));
    }
    return { sections, limitMoves };
  }

  // City of Mist: one section per subtype, in npc-moves.js's fixed order.
  for (const [label, moves] of Object.entries(groups)) {
    const subtype = moves[0]?.system?.subtype || "default";
    add(subtype, label === "default" ? loc("MistHUD.npcCard.otherMoves") : label, "list",
      moves.map(m => moveView(m, actor)));
  }
  return { sections, limitMoves: [] };
}

/**
 * Tags & Statuses (plan § 2.3, user 2026-11-28): the starting entries and
 * the assigned items in ONE list, with no duplicates. An assigned item whose
 * name matches a starting entry carries the starting mark; a starting entry
 * with no item (removed in play) shows faded. Hidden ones are for the GM only.
 */
function tagsAndStatuses(actor, isGM) {
  const defaults = actor.allDefaultTagsAndStatuses?.() ?? [
    ...(actor.system.defaultTags ?? []),
    ...(actor.system.defaultStatuses ?? []),
  ];
  const startingOf = (kind, name) =>
    defaults.find(d => ("tier" in d ? "status" : "tag") === kind && d.name === name);
  const used = new Set();
  const entries = [];

  for (const item of actor.items) {
    const kind = item.type === "status" ? "status"
      : item.type === "tag" && item.system.subtype === "story" ? "tag" : null;
    if (!kind) continue;
    const hidden = !!item.system.hidden;
    if (hidden && !isGM) continue;
    const starting = startingOf(kind, item.name);
    if (starting) used.add(starting);
    const burned = kind === "tag" && isTagBurned(item);
    entries.push({
      id: item.id,
      kind,
      name: item.name,
      tier: kind === "status" ? item.system.tier : "",
      label: kind === "status" ? `${item.name}-${item.system.tier}` : item.name,
      selection: burned ? "burned" : selectionClass(item),
      temporary: !!item.system.temporary,
      permanent: !!item.system.permanent,
      hidden,
      starting: !!starting,
      collective: item.system.specialType === "collective",
      sort: kind === "tag" ? 0 : 1,
    });
  }

  for (const entry of defaults) {
    if (used.has(entry)) continue;
    if (entry.hidden && !isGM) continue;
    const kind = "tier" in entry ? "status" : "tag";
    const template = entry.parent?.parent;
    entries.push({
      kind,
      name: entry.name,
      tier: kind === "status" ? entry.tier : "",
      label: kind === "status" ? `${entry.name}-${entry.tier}` : entry.name,
      missing: true,
      starting: true,
      hidden: !!entry.hidden,
      template: template && template !== actor && template.id !== actor.id ? template.name : "",
      sort: kind === "tag" ? 0 : 1,
    });
  }

  // Tags first, then statuses; each in its order.
  return entries.sort((a, b) => a.sort - b.sort);
}

/** The game's labels and icon for a theme type (the system's themeTypes()). */
function themeTypeInfo(type) {
  let types = {};
  try { types = globalThis.SystemModule?.active?.themeTypes?.() ?? {}; } catch { types = {}; }
  const info = types[type] ?? {};
  return {
    typeLabel: info.localization ? loc(info.localization) : type,
    motivationLabel: info.identityName ? loc(info.identityName) : "",
  };
}

/**
 * The threat's themes (§ 10 item 7), read-only: name, type, power and
 * weakness tags, and the motivation (Mystery / Identity / Itch / Quest…).
 * In Otherscape and Legend the first power tag is the theme's title.
 */
function themeViews(actor, game) {
  let themes = [];
  try { themes = actor.mainThemes ?? []; } catch { themes = []; }
  const titleTag = game === "otherscape" || game === "legend";
  return themes
    .filter(t => !t.isLoadoutTheme?.())
    .map(theme => {
      let type = "";
      try { type = theme.getThemeType(); } catch { type = theme.system.subtype || ""; }
      let book = null;
      try { book = theme.getThemebookOrTK?.() ?? theme.themebook; } catch { book = null; }
      const bookLabel = book?.system?.locale_name
        ? loc(book.system.locale_name.replace(/^#/, ""))
        : book?.name ?? theme.system.themebook_name ?? "";
      const tagView = tag => ({
        id: tag.id,
        name: tag.name,
        note: (tag.system.description ?? "").replace(/<[^>]*>/g, "").trim(),
        burned: isTagBurned(tag),
      });
      let power = [];
      let weakness = [];
      try { power = [...theme.powerTags]; } catch { power = []; }
      try { weakness = [...theme.weaknessTags]; } catch { weakness = []; }
      const titleTagDoc = titleTag ? power.shift() : null;
      let title = theme.name;
      try { title = titleTagDoc?.name ?? theme.displayedName ?? theme.name; } catch { /* keep */ }
      const { typeLabel, motivationLabel } = themeTypeInfo(type);
      return {
        id: theme.id,
        title,
        type,
        typeKey: type.toLowerCase(),
        typeLabel,
        bookLabel: bookLabel || typeLabel,
        iconClass: `mh-theme-icon ${type}`,
        power: power.map(tagView),
        weakness: weakness.map(tagView),
        motivation: (theme.system.mystery ?? "").trim(),
        motivationLabel,
      };
    });
}

/** The front face (play): everything the MC needs at the table. */
export function buildFrontContext(actor, { game, isGM }) {
  const sys = actor.system;
  const limitsGame = game === "otherscape" || game === "legend";
  const { sections, limitMoves } = isGM ? moveSections(actor, game) : { sections: [], limitMoves: [] };
  const collective = Math.max(0, Math.min(COLLECTIVE_MAX, Number(sys.collectiveSize) || 0));
  return {
    shortDescription: (sys.short_description ?? "").trim(),
    spectrumLabel: loc(limitsGame ? "MistHUD.moveTerms.limits" : "CityOfMist.terms.spectrums"),
    spectrums: spectrumChips(actor),
    limitMoves,
    showCollective: game !== "legend",
    collectiveLabel: loc(game === "otherscape" ? "Otherscape.terms.collective" : "CityOfMist.terms.collectiveSize"),
    collectiveShape: game === "otherscape" ? "circle" : "square",
    collectiveBar: Array.from({ length: COLLECTIVE_MAX }, (_, i) => ({ value: i + 1, active: i < collective })),
    influence: selectionInfluence(actor).totalInfluence,
    tagsStatuses: tagsAndStatuses(actor, isGM),
    canRefresh: actor.isOwner,
    canPlay: actor.isOwner,
    showMoves: isGM,
    moveSections: sections,
    themes: themeViews(actor, game),
  };
}

// ── Back ──────────────────────────────────────────────────────────────────────

/** The back face (story): portrait, identity lines, description and biography. */
export async function buildBackContext(actor, { game, isGM }) {
  const sys = actor.system;
  const enrich = html => (html?.trim()
    ? foundry.applications.ux.TextEditor.implementation.enrichHTML(html, {
      secrets: actor.isOwner, relativeTo: actor, rollData: actor.getRollData?.() ?? {},
    })
    : "");
  const identity = [
    { key: "mythos", label: loc(game === "city-of-mist" ? "CityOfMist.terms.mythos" : "MistHUD.npcCard.mythosOther"),
      icon: "modules/mist-hud/ui/icons/mythos_icn.svg", text: (sys.mythos ?? "").trim() },
    { key: "logos", label: loc(game === "city-of-mist" ? "CityOfMist.terms.logos" : "MistHUD.npcCard.logosOther"),
      icon: "modules/mist-hud/ui/icons/logos_icn.svg", text: (sys.logos ?? "").trim() },
  ].filter(line => line.text);
  const [description, biography, gmnotes] = await Promise.all([
    enrich(sys.description),
    enrich(sys.biography),
    isGM ? enrich(sys.gmnotes) : "",
  ]);
  return {
    identity,
    shortDescription: (sys.short_description ?? "").trim(),
    description,
    biography,
    gmnotes,
    gmnotesLabel: loc("MistHUD.npcCard.gmNotes"),
    hasText: !!(description || biography || gmnotes),
  };
}
