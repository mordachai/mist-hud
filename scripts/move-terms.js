// GM move terms per system. The city-of-mist system stores every danger move
// with a City of Mist subtype (soft / hard / intrusion / custom / …) and
// labels them that way on the threat sheet and the GM move item sheet.
// Otherscape and Legend in the Mist name the same moves differently; the NPC
// HUD already groups them like this (npc-hud.js _prepareOtherscapeMoves /
// _prepareLegendMoves):
//
//   City of Mist            Otherscape          Legend in the Mist
//   ─────────────────────   ─────────────────   ──────────────────
//   Soft Move               Threat              Threat
//   Hard Move (submove)     Consequence         Consequence
//   Hard Move (top level)   Special             Special
//   Intrusion               Limit Effect        Limit Effect
//   Custom Move             Custom Move         Might
//   Downtime / Enter Scene  (unchanged)         (unchanged)
//   Spectrums (items)       Limits              Limits
//
// Intrusions are the moves the HUD lists under the limits (what happens when
// one is reached), so they read "Limit Effects" next to the "Limits" header.
//
// Only the labels change: the stored subtype stays the system's, so the HUD,
// the system's rolls and City of Mist worlds read the same data.

import { getActiveSystem } from "./constants.js";

const L = key => game.i18n.localize(key);

/** Terms for the active system, or null on City of Mist (left as the system draws it). */
function terms() {
  const sys = getActiveSystem();
  if (sys !== "otherscape" && sys !== "legend") return null;
  const custom = sys === "legend" ? "might" : "customMove";
  return {
    // one move
    soft:        L("MistHUD.moveTerms.threat"),
    hard:        L("MistHUD.moveTerms.special"),
    submove:     L("MistHUD.moveTerms.consequence"),
    intrusion:   L("MistHUD.moveTerms.limitEffect"),
    custom:      L(`MistHUD.moveTerms.${custom}`),
    // section labels
    softs:       L("MistHUD.moveTerms.threatsAndConsequences"),
    hards:       L("MistHUD.moveTerms.specials"),
    intrusions:  L("MistHUD.moveTerms.limitEffects"),
    customs:     L(`MistHUD.moveTerms.${custom}s`),
    addSubmove:  L("MistHUD.moveTerms.addConsequence"),
    // spectrums
    spectrums:   L("MistHUD.moveTerms.limits"),
    delSpectrum: L("MistHUD.moveTerms.deleteLimit"),
  };
}

// The system's own strings, keyed by subtype, for matching rendered text.
const SYSTEM_SECTION = {
  soft:      "CityOfMist.terms.softMoves",
  hard:      "CityOfMist.terms.hardMoves",
  intrusion: "CityOfMist.terms.intrusions",
  custom:    "CityOfMist.terms.customMoves",
};
const SYSTEM_SINGLE = {
  soft:      "CityOfMist.terms.softMove",
  hard:      "CityOfMist.terms.hardMove",
  intrusion: "CityOfMist.terms.intrusion",
  custom:    "CityOfMist.terms.customMove",
};
const SECTION_TERM = { soft: "softs", hard: "hards", intrusion: "intrusions", custom: "customs" };

const subtypeOf = (map, text) => {
  const t = text.trim();
  return Object.keys(map).find(k => L(map[k]) === t);
};

/** Threat sheet: section labels, the symbol headers' tooltips, the add-submove button. */
function relabelThreatSheet(root, t) {
  for (const label of root.querySelectorAll(".gm-moves .gmmove-type-label")) {
    const subtype = subtypeOf(SYSTEM_SECTION, label.textContent);
    if (subtype) label.textContent = t[SECTION_TERM[subtype]];
  }

  // Symbol headers: <span title="Soft Move"><i class="fa-chevron-right"></i></span>
  for (const span of root.querySelectorAll(".gm-moves .gmmove-description > span[title]:first-child")) {
    const subtype = subtypeOf(SYSTEM_SINGLE, span.title);
    if (!subtype) continue;
    span.title = subtype === "hard" && span.closest(".submove") ? t.submove : t[subtype];
  }

  for (const a of root.querySelectorAll(".gm-moves a.add-sub-move")) a.title = t.addSubmove;

  // Spectrums: the edit-mode section label (text before its + button) and the
  // locked header's bold label.
  const spectrums = L("CityOfMist.terms.spectrums");
  for (const el of root.querySelectorAll(".spectrum-section-label, .header-row .spectrum-list > b")) {
    const text = [...el.childNodes].find(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim() === spectrums);
    if (text) text.textContent = ` ${t.spectrums} `;
  }
  for (const a of root.querySelectorAll("a.spectrum-delete")) a.title = t.delSpectrum;
}

/** GM move item sheet: the subtype picker. A submove's "hard" reads Consequence. */
function relabelGMMoveSheet(item, root, t) {
  const select = root.querySelector('form.gmmove-sheet select[name="system.subtype"]');
  if (!select) return;
  for (const option of select.options) {
    if (option.value === "hard") option.textContent = item.system?.superMoveId ? t.submove : t.hard;
    else if (t[option.value] && SYSTEM_SINGLE[option.value]) option.textContent = t[option.value];
  }
}

const rootOf = html => html?.[0] ?? html;

Hooks.on("renderCityThreatSheet", (app, html) => {
  const t = terms();
  const root = rootOf(html);
  if (t && root) relabelThreatSheet(root, t);
});

Hooks.on("renderCityItemSheet", (app, html) => {
  if (app.item?.type !== "gmmove") return;
  const t = terms();
  const root = rootOf(html);
  if (t && root) relabelGMMoveSheet(app.item, root, t);
});
