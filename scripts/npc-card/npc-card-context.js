// npc-card-context.js — the NPC card's render context (docs/npc-card-plan.md
// § 2): what each face shows, read from the system's documents. Nothing here
// writes. The move groups come from npc-moves.js (shared with the NPC HUD)
// and the move text from parseMoveText (npc-helpers.js), so the card shows
// exactly what the HUD shows.

import { COM_MOVE_GROUPS, groupNpcMoves, npcMoves } from "../npc-moves.js";
import { moveMarkerHtml, parseMoveText } from "../npc-helpers.js";
import { getSelectionDirection, isTagBurned, selectionInfluence } from "../hud-state.js";
import { MODULE_ID } from "../constants.js";
import { getThemeImprovements } from "../getters.js";
import { htmlToText, improvementView, selectionView, themeControls } from "../card-sheet/card-sheet-context.js";

const loc = key => game.i18n.localize(key);

/** The card's one module flag (plan § 2.4, user 2026-11-28): display-only rank and role. */
export const NPC_CARD_FLAG = "npcCard";

/** Rank goes 0–5. */
export const RANK_MAX = 5;

/** The rank's mark per game (Otherscape: its rating, lime crosshairs, user 2026-11-28). */
const RANK_ICONS = { "city-of-mist": "fa-star", legend: "fa-skull", otherscape: "fa-crosshairs" };

/** { rank, role } from the module flag, cleaned. */
export function npcCardFlag(actor) {
  const flag = actor.getFlag?.(MODULE_ID, NPC_CARD_FLAG) ?? {};
  const rank = Math.max(0, Math.min(RANK_MAX, Math.trunc(Number(flag.rank) || 0)));
  return { rank, role: String(flag.role ?? "").trim() };
}

/**
 * The starting-entry rule of the system's threat sheet (#onDefaultTagChange,
 * parseTieredName): "name-N" is a status of tier N, anything else a tag.
 * @returns {{name: string, tier: number|undefined}}
 */
export function parseTieredName(value) {
  const match = String(value ?? "").trim().match(/^(.*?)-(\d+)$/);
  if (!match) return { name: String(value ?? "").trim(), tier: undefined };
  return { name: match[1].trim(), tier: Number(match[2]) };
}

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
function spectrumChips(actor, { newId = null } = {}) {
  const list = typeof actor.getSpectrums === "function"
    ? [...actor.getSpectrums()]
    : actor.items.filter(i => i.type === "spectrum");
  return list.map(s => {
    const template = templateOf(s, actor);
    const max = Number(s.system.maxTier);
    const value = !max || max >= 999 ? 999 : max;
    return {
      id: s.id,
      name: s.name,
      tier: value === 999 ? "–" : value,
      template: template?.name ?? "",
      templateId: template?.id ?? "",
      own: !template,
      isNew: s.id === newId,
      // The edit chevrons' number: 0 is "–" (no max, the system's 999).
      tierValue: value === 999 ? 0 : value,
    };
  });
}

/**
 * One move, as the card shows it. `marked`: the template draws the › / »
 * marker. A list move whose name is hidden gets its subtype's marker
 * (`marker`, HTML) instead: in play, the name or the marker posts the move.
 */
function moveView(move, actor, { marked = false, edit = null } = {}) {
  const id = move._id ?? move.id;
  const own = actor.ownsMove?.(id) ?? true;
  const template = own ? null : actor.getGMMoves?.().find(m => m.id === id)?.parent;
  const showName = !move.system?.hideName;
  const subtype = move.system?.subtype ?? "";
  const ownMarker = !marked && !showName;
  const view = {
    id,
    name: move.name,
    showName,
    subtype,
    marker: ownMarker ? moveMarkerHtml(subtype) : "",
    html: parseMoveText(move.system?.description ?? "", { ...textContext(actor), move, marked: marked || ownMarker }),
    template: template?.name ?? (own ? "" : "?"),
  };
  if (edit) Object.assign(view, moveEditView(move, { own, template, game: edit.game, newId: edit.newId }));
  return view;
}

/** A threat (soft move) with its consequences. */
function threatView(threat, actor, edit = null) {
  return {
    ...moveView(threat, actor, { marked: true, edit }),
    consequences: (threat.consequences ?? []).map(c => moveView(c, actor, { marked: true, edit })),
  };
}

// ── The move editor (plan § 3.2) ──────────────────────────────────────────────

/** The kind pick list's words per game: [value, label key]. Consequence = hard with a threat. */
const MOVE_KINDS = {
  "city-of-mist": [
    ["soft", "CityOfMist.terms.softMove"], ["hard", "CityOfMist.terms.hardMove"],
    ["intrusion", "CityOfMist.terms.intrusion"], ["custom", "CityOfMist.terms.customMove"],
    ["entrance", "CityOfMist.terms.enterScene"], ["downtime", "CityOfMist.terms.downtimeMoves"],
  ],
  otherscape: [
    ["soft", "MistHUD.npcCard.kind.threat"], ["consequence", "MistHUD.npcCard.kind.consequence"],
    ["hard", "MistHUD.npcCard.kind.special"], ["intrusion", "MistHUD.npcCard.kind.limit"],
    ["custom", "CityOfMist.terms.customMove"], ["entrance", "CityOfMist.terms.enterScene"],
  ],
  legend: [
    ["soft", "MistHUD.npcCard.kind.threat"], ["consequence", "MistHUD.npcCard.kind.consequence"],
    ["hard", "MistHUD.npcCard.kind.specialFeature"], ["intrusion", "MistHUD.npcCard.kind.limit"],
    ["custom", "MistHUD.npcCard.might"], ["entrance", "CityOfMist.terms.enterScene"],
  ],
};

/** The header pick list (the system's gmmove `header` field). */
const MOVE_HEADERS = [
  ["default", "MistHUD.npcCard.header.default"],
  ["none", "CityOfMist.settings.gmmoveheaders.choice0"],
  ["symbols", "CityOfMist.settings.gmmoveheaders.choice1"],
  ["text", "CityOfMist.settings.gmmoveheaders.choice2"],
];

/** The kind pick list's value of a move: its subtype, or "consequence" (Otherscape, Legend). */
export function moveKindOf(move, game) {
  const subtype = move.system?.subtype || "soft";
  if (game !== "city-of-mist" && subtype === "hard" && move.system?.superMoveId) return "consequence";
  return subtype;
}

/** What the move editor needs on top of the play view. */
function moveEditView(move, { own, template, game, newId }) {
  const id = move._id ?? move.id;
  const kind = moveKindOf(move, game);
  const kinds = [...(MOVE_KINDS[game] ?? MOVE_KINDS["city-of-mist"])];
  // A kind this game's list doesn't name (Downtime in Otherscape / Legend) stays visible.
  if (!kinds.some(([value]) => value === kind)) kinds.push([kind, kind === "downtime" ? "CityOfMist.terms.downtimeMoves" : kind]);
  const header = move.system?.header || "default";
  return {
    own,
    templateId: template?.id ?? "",
    raw: move.system?.description ?? "",
    hideName: !!move.system?.hideName,
    isNew: id === newId,
    isThreat: game !== "city-of-mist" && kind === "soft",
    kindOptions: kinds.map(([value, label]) => ({ value, label: loc(label), selected: value === kind })),
    headerOptions: MOVE_HEADERS.map(([value, label]) => ({ value, label: loc(label), selected: value === header })),
  };
}

/** Own moves by their `sort` (dragged in edit mode), then the templates' moves. */
function sortedMoves(actor) {
  const own = m => (m.parent === actor || m.parent?.id === actor.id ? 0 : 1);
  return [...npcMoves(actor)].sort((a, b) => own(a) - own(b) || (a.sort ?? 0) - (b.sort ?? 0));
}

/**
 * The move sections of the front, in the game's order (plan § 2.5):
 * [{ key, label, kind: "list" | "threats" | "might", moves, add }].
 * Otherscape and Legend limit moves are returned apart (`limitMoves`): they
 * go under the limit chips. In edit mode every group shows, even empty,
 * with its "+ move" (`add`: the subtype a new move gets), and the moves no
 * group shows (Enter Scene, downtime, a consequence whose threat is gone)
 * get a last "other" group, so they can be fixed.
 * @param {object} [edit]  { game, newId } in edit mode
 */
function moveSections(actor, game, edit = null) {
  const moves = sortedMoves(actor);
  const groups = groupNpcMoves(actor, game, { moves });
  const sections = [];
  const add = (key, label, kind, list, addKind) => {
    if (list?.length || edit) sections.push({ key, label, kind, moves: list ?? [], add: edit ? addKind : null });
  };
  const view = m => moveView(m, actor, { edit });
  const shown = new Set();
  const mark = list => {
    for (const m of list ?? []) {
      shown.add(m._id ?? m.id);
      for (const c of m.consequences ?? []) shown.add(c._id ?? c.id);
    }
  };

  if (game === "otherscape" || game === "legend") {
    for (const key of ["Limits", "Threats", "Specials", "Custom"]) mark(groups[key]);
    const limitMoves = (groups.Limits ?? []).map(m => moveView(m, actor, { marked: true, edit }));
    const threats = (groups.Threats ?? []).map(t => threatView(t, actor, edit));
    const specials = (groups.Specials ?? []).map(view);
    if (game === "legend") {
      // Might lines: the -G- / -O- / -A- markers are already icons (npc-moves.js).
      add("might", loc("MistHUD.npcCard.might"), edit ? "list" : "might", (groups.Custom ?? []).map(m => {
        const might = { id: m._id ?? m.id, name: m.name, html: m.legendCustom?.processedDescription ?? "" };
        return edit ? { ...view(actor.items.get(might.id) ?? m), html: might.html } : might;
      }), "custom");
      add("specials", loc("MistHUD.npcCard.specialFeatures"), "list", specials, "hard");
      add("threats", loc("MistHUD.npcCard.threatsConsequences"), "threats", threats, "soft");
    } else {
      add("specials", loc("MistHUD.npcHud.specials"), "list", specials, "hard");
      add("threats", loc("MistHUD.npcCard.threatsConsequences"), "threats", threats, "soft");
      add("custom", loc("MistHUD.npcHud.customMoves"), "list", (groups.Custom ?? []).map(view), "custom");
    }
    const other = moves.filter(m => !shown.has(m.id));
    if (other.length || edit) {
      sections.push({ key: "other", label: loc("MistHUD.npcCard.enterSceneOther"), kind: "list",
        moves: other.map(view), add: edit ? "entrance" : null });
    }
    return { sections, limitMoves, limitAdd: edit ? "intrusion" : null };
  }

  // City of Mist: one section per subtype, in npc-moves.js's fixed order
  // (edit mode: every subtype, empty ones too).
  const bySubtype = new Map(Object.values(groups).map(list => [list[0]?.system?.subtype || "default", list]));
  for (const { subtype, label } of COM_MOVE_GROUPS) {
    add(subtype, loc(label), "list", (bySubtype.get(subtype) ?? []).map(view), subtype);
    bySubtype.delete(subtype);
  }
  const rest = [...bySubtype.values()].flat();
  if (rest.length) sections.push({ key: "default", label: loc("MistHUD.npcCard.otherMoves"), kind: "list", moves: rest.map(view), add: null });
  return { sections, limitMoves: [], limitAdd: null };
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
  // Where a starting entry lives: its index in the NPC's own list, or the
  // template it comes from (read-only here, plan § 3.4).
  const ownTags = [...(actor.system.defaultTags ?? [])];
  const ownStatuses = [...(actor.system.defaultStatuses ?? [])];
  const origin = (entry, kind) => {
    if (!entry) return { startIndex: -1, template: "", templateId: "" };
    const index = (kind === "status" ? ownStatuses : ownTags).indexOf(entry);
    if (index >= 0) return { startIndex: index, template: "", templateId: "" };
    const template = entry.parent?.parent;
    const inherited = template && template !== actor && template.id !== actor.id ? template : null;
    return { startIndex: -1, template: inherited?.name ?? "", templateId: inherited?.id ?? "" };
  };
  const used = new Set();
  const entries = [];

  for (const item of actor.items) {
    const kind = item.type === "status" ? "status"
      : item.type === "tag" && item.system.subtype === "story" ? "tag" : null;
    if (!kind) continue;
    // The system's collective / Scale status (mist-engine rules) is the pips'
    // job: its tier already adds to the move text (user, 2026-11-28).
    if (item.system.specialType === "collective") continue;
    const hidden = !!item.system.hidden;
    if (hidden && !isGM) continue;
    const starting = startingOf(kind, item.name);
    if (starting) used.add(starting);
    // The system's burn_state: 1 = to burn (picked for the next roll), 2 = burned.
    const burned = kind === "tag" && isTagBurned(item);
    const burnClass = burned ? (Number(item.system.burn_state) === 1 ? "to-burn" : "burned") : "";
    entries.push({
      id: item.id,
      kind,
      name: item.name,
      tier: kind === "status" ? item.system.tier : "",
      pips: kind === "status" ? item.system.pips : 0,
      label: kind === "status" ? `${item.name}-${item.system.tier}` : item.name,
      selection: burnClass || selectionClass(item),
      burned: kind === "tag" && Number(item.system.burn_state) > 0,
      burnable: kind === "tag" && (Number(item.system.burn_state) > 0 || !!item.isBurnable),
      canDelete: kind === "status" ? !item.system.specialType : !item.subtags?.length,
      temporary: !!item.system.temporary,
      permanent: !!item.system.permanent,
      hidden,
      starting: !!starting,
      ...origin(starting, kind),
      sort: kind === "tag" ? 0 : 1,
    });
  }

  for (const entry of defaults) {
    if (used.has(entry)) continue;
    if (entry.hidden && !isGM) continue;
    const kind = "tier" in entry ? "status" : "tag";
    entries.push({
      kind,
      name: entry.name,
      tier: kind === "status" ? entry.tier : "",
      label: kind === "status" ? `${entry.name}-${entry.tier}` : entry.name,
      missing: true,
      canDelete: true,
      starting: true,
      hidden: !!entry.hidden,
      ...origin(entry, kind),
      sort: kind === "tag" ? 0 : 1,
    });
  }
  // The key a field of the edit row is known by across re-renders (focus kept).
  for (const e of entries) e.key = e.id ?? `${e.kind}-${e.startIndex >= 0 ? e.startIndex : `${e.templateId}-${e.name}`}`;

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

function themeTrackLabel(theme, kind) {
  try {
    const label = theme.getThemePropertyTerm?.(kind === "crack" ? "fade" : kind);
    if (label !== undefined) return label;
  } catch { /* A saved theme can reference an unavailable themebook or type. */ }
  return loc(`CityOfMist.terms.${kind}`);
}

/**
 * The threat's themes (§ 10 item 7): name, type, power and
 * weakness tags, and the motivation (Mystery / Identity / Itch / Quest…).
 * In Otherscape and Legend the first power tag is the theme's title.
 */
function themeViews(actor, game, themes, edit, isGM) {
  const titleTag = game === "otherscape" || game === "legend";
  const perms = { own: actor.isOwner, edit };
  const visibleTag = tag => isGM || !tag.system.hidden;
  return themes
    .filter(t => !t.isLoadoutTheme?.())
    .map(theme => {
      let type = "";
      try { type = theme.getThemeType() || ""; } catch { type = theme.system.subtype || ""; }
      let book = null;
      try { book = theme.getThemebookOrTK?.() ?? theme.themebook; } catch { book = null; }
      const bookLabel = book?.system?.locale_name
        ? loc(book.system.locale_name.replace(/^#/, ""))
        : book?.name ?? theme.system.themebook_name ?? "";
      const tagView = tag => {
        const burned = isTagBurned(tag);
        return {
          id: tag.id,
          name: tag.name,
          note: htmlToText(tag.system.description).trim(),
          burned,
          toBurn: !burned && tag.system.burn_state === 1,
          hidden: !!tag.system.hidden,
          canBurn: perms.own && (!!tag.isBurnable || burned),
          canEdit: edit && !book?.isThemeKit?.(),
          canDelete: edit && !tag.subtags?.length,
          ...selectionView(tag, edit),
        };
      };
      let power = [];
      let weakness = [];
      try { power = [...theme.powerTags]; } catch { power = []; }
      try { weakness = [...theme.weaknessTags]; } catch { weakness = []; }
      const titleTagDoc = titleTag && power[0] && visibleTag(power[0]) ? power[0] : null;
      const title = titleTagDoc?.name ?? theme.name;
      const { typeLabel, motivationLabel } = themeTypeInfo(type);
      const unspent = theme.system.unspent_upgrades ?? 0;
      const controls = themeControls(actor, theme, perms, unspent, theme.system.crack);
      const tracks = ["attention", "crack", ...(game === "legend" ? ["milestone"] : [])]
        .map(kind => {
          const pips = (theme.system[kind] ?? []).map(Boolean);
          return { kind, label: themeTrackLabel(theme, kind), points: pips.filter(Boolean).length, pips };
        })
        .filter(track => track.label);
      return {
        ...controls,
        canAddPower: !!book && controls.canAddPower,
        canAddImprovement: !!book && controls.canAddImprovement,
        canAddCustomTags: !!book && edit,
        id: theme.id,
        name: theme.name,
        title,
        titleTag: titleTagDoc ? tagView(titleTagDoc) : null,
        type,
        typeKey: type.toLowerCase(),
        typeLabel,
        bookLabel: bookLabel || typeLabel,
        iconClass: `mh-theme-icon ${type}`,
        power: (titleTag ? power.slice(1) : power).filter(visibleTag).map(tagView),
        weakness: weakness.filter(visibleTag).map(tagView),
        motivation: theme.system.mystery ?? "",
        motivationLabel: motivationLabel || loc("CityOfMist.terms.identity"),
        notes: htmlToText(theme.system.description),
        tracks,
        unspentLabel: unspent > 0 ? globalThis.game.i18n.format("MistHUD.cardSheet.unspentUpgrades", { count: unspent }) : "",
        improvements: getThemeImprovements(actor, theme.id).map(imp => improvementView(imp, perms)),
        improvementsLabel: loc(game === "otherscape" ? "MistHUD.cardSheet.themeSpecials" : "CityOfMist.terms.improvements"),
      };
    });
}

/** The front face (play): everything the MC needs at the table. */
export function buildFrontContext(actor, { game, isGM, edit = false, newId = null, tsDraft = false }) {
  const sys = actor.system;
  const limitsGame = game === "otherscape" || game === "legend";
  // Editing needs ownership; the moves are the GM's (plan § 3.5).
  edit = edit && actor.isOwner;
  const moveEdit = edit && isGM ? { game, newId } : null;
  const { sections, limitMoves, limitAdd } = isGM
    ? moveSections(actor, game, moveEdit)
    : { sections: [], limitMoves: [], limitAdd: null };
  const collective = Math.max(0, Math.min(COLLECTIVE_MAX, Number(sys.collectiveSize) || 0));
  const { rank, role } = npcCardFlag(actor);
  const rankIcon = RANK_ICONS[game] ?? "";
  const spectrums = spectrumChips(actor, { newId });
  const mainThemes = actor.mainThemes ?? [];
  const themes = themeViews(actor, game, mainThemes, edit, isGM);
  return {
    edit,
    rankIcon,
    rank,
    role,
    rankMarks: rankIcon ? Array.from({ length: RANK_MAX }, (_, i) => ({ value: i + 1, active: i < rank })) : [],
    showRankRole: (!!rankIcon && rank > 0) || !!role,
    rawShortDescription: sys.short_description ?? "",
    shortDescription: (sys.short_description ?? "").trim(),
    spectrumLabel: loc(limitsGame ? "MistHUD.moveTerms.limits" : "CityOfMist.terms.spectrums"),
    spectrums,
    showSpectrums: edit || !!spectrums.length || !!limitMoves.length,
    addSpectrumLabel: loc(limitsGame ? "MistHUD.npcCard.addLimit" : "MistHUD.npcCard.addSpectrum"),
    limitMoves,
    limitAdd,
    tsDraft: edit && tsDraft,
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
    themes,
    showThemes: edit || !!themes.length,
    canAddTheme: edit && mainThemes.length < 4,
  };
}

// ── Back ──────────────────────────────────────────────────────────────────────

/** The back face (story): portrait, identity lines, description and biography. */
export async function buildBackContext(actor, { game, isGM, edit = false, limited = false }) {
  const sys = actor.system;
  edit = !limited && edit && actor.isOwner;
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
  ].filter(line => !limited && line.text);
  const [description, biography, gmnotes] = await Promise.all([
    enrich(sys.description),
    enrich(sys.biography),
    isGM ? enrich(sys.gmnotes) : "",
  ]);
  const back = {
    edit,
    identity,
    shortDescription: limited ? "" : (sys.short_description ?? "").trim(),
    description,
    biography,
    gmnotes,
    gmnotesLabel: loc("MistHUD.npcCard.gmNotes"),
    hasText: !!(description || biography || gmnotes),
  };
  if (!edit) return back;

  // Edit mode (plan § 3.1): what the back holds only while unlocked.
  let templates = [];
  try { templates = actor.getAttachedTemplates?.() ?? []; } catch { templates = []; }
  const ownIds = sys.template_ids ?? [];
  const tokenImg = actor.token?.texture?.src ?? actor.prototypeToken?.texture?.src ?? "";
  return Object.assign(back, {
    alias: actor.token ? actor.token.name : (actor.prototypeToken?.name ?? ""),
    pronouns: sys.pronouns ?? "",
    tokenImg: tokenImg && tokenImg !== actor.img ? tokenImg : "",
    identityEdit: [
      { field: "system.mythos", label: identityLabel(game, "mythos"), icon: "modules/mist-hud/ui/icons/mythos_icn.svg", value: sys.mythos ?? "" },
      { field: "system.logos", label: identityLabel(game, "logos"), icon: "modules/mist-hud/ui/icons/logos_icn.svg", value: sys.logos ?? "" },
    ],
    editors: [
      { field: "system.description", label: loc("CityOfMist.terms.description"), raw: sys.description ?? "", html: description },
      { field: "system.biography", label: loc("CityOfMist.terms.biography"), raw: sys.biography ?? "", html: biography },
      ...(isGM ? [{ field: "system.gmnotes", label: loc("MistHUD.npcCard.gmNotes"), raw: sys.gmnotes ?? "", html: gmnotes }] : []),
    ],
    isTemplate: !!sys.is_template,
    // The danger templates (GM): those this NPC names, the missing ones too, so they can be removed.
    templates: isGM ? ownIds.map(id => {
      const t = templates.find(x => x.id === id);
      return { id, name: t?.name ?? id, missing: !t };
    }) : [],
  });
}

/** Mythos / Logos, in the game's words. */
function identityLabel(game, key) {
  if (game === "city-of-mist") return loc(key === "mythos" ? "CityOfMist.terms.mythos" : "CityOfMist.terms.logos");
  return loc(key === "mythos" ? "MistHUD.npcCard.mythosOther" : "MistHUD.npcCard.logosOther");
}
