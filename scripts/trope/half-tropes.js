/**
 * Half tropes, City of Mist (docs/trope-plan.md § 11).
 *
 * A City of Mist trope is half a character: a Mythos (Rift) or Mist (Gatekeeper)
 * half and a Logos half, each a list of theme kits in order. The level says how
 * many themes the first half gives, always from the top of its list; the Logos
 * half gives the rest of the four:
 *   1 = Touched / Low-Ranking Agent, 2 = Borderliner / Specialist,
 *   3 = Legendary / High-Ranking Agent.
 *
 * Pure functions on plain trope data (or a TropeDataModel): nothing here reads
 * or writes a document.
 */
export const FIRST_SIDES = ["mythos", "mist"];
export const HALF_LEVELS = [1, 2, 3];
export const HALF_THEMES = 4;

/** Is this trope one half of a character? (Otherscape and Legend tropes never are.) */
export function isHalf(trope) {
  return !!trope?.side;
}

/**
 * The ordered steps of a half: its fixed kits, then its "Choose One" groups (one
 * step per kit to pick). `group` / `slot` locate the pick in `picks[group][slot]`.
 */
export function halfSteps(trope) {
  const steps = (trope?.fixed ?? []).map(uuid => ({ label: "", options: [uuid], group: null, slot: 0 }));
  (trope?.choices ?? []).forEach((choice, group) => {
    const pick = Math.max(1, Number(choice.pick) || 1);
    for (let slot = 0; slot < pick; slot++) {
      steps.push({ label: choice.label ?? "", options: [...(choice.options ?? [])], group, slot });
    }
  });
  return steps;
}

/** The levels that use a half's step (0-based): the first half gives `level` themes, the Logos half the rest. */
export function stepLevels(side, index) {
  return HALF_LEVELS.filter(level => index < (side === "logos" ? HALF_THEMES - level : level));
}

/**
 * Join two halves into the four themes of a character.
 *
 * A kit taken by an earlier step is no longer an option of a later one, and a
 * pick that is missing or no longer offered falls back to the first free option.
 *
 * @param {object} first   the Mythos or Mist half
 * @param {object} logos   the Logos half
 * @param {number} level   1–3, the number of themes from the first half
 * @param {{first?: string[][], logos?: string[][]}} [picks]  per half, the uuids
 *   picked in each `choices` group (the shape of applyTrope's selections.choices)
 * @returns {{steps: object[], kits: string[], complete: boolean}}
 *   `steps`: { half, label, options, group, slot, open, uuid }, `open` when the
 *   player chooses; `kits`: the uuids in order; `complete`: all four were found
 */
export function joinHalves(first, logos, level, picks = {}) {
  if (!FIRST_SIDES.includes(first?.side)) throw new Error("joinHalves: the first half must be a Mythos or Mist trope");
  if (logos?.side !== "logos") throw new Error("joinHalves: the second half must be a Logos trope");
  if (!HALF_LEVELS.includes(level)) throw new Error(`joinHalves: the level must be 1, 2 or 3, not ${level}`);

  const taken = new Set();
  const steps = [];
  const take = (half, trope, count) => {
    for (const step of halfSteps(trope).slice(0, count)) {
      const options = step.options.filter(uuid => !taken.has(uuid));
      const wanted = step.group === null ? null : picks?.[half]?.[step.group]?.[step.slot];
      const uuid = options.includes(wanted) ? wanted : (options[0] ?? null);
      if (uuid) taken.add(uuid);
      steps.push({ ...step, half, options, uuid, open: step.group !== null });
    }
  };
  take("first", first, level);
  take("logos", logos, HALF_THEMES - level);

  const kits = steps.map(s => s.uuid).filter(Boolean);
  return { steps, kits, complete: kits.length === HALF_THEMES };
}
