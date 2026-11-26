import { MODULE_ID, SETTINGS, getActiveSystem } from "./constants.js";
import { registerAcornDie } from "./acorn-die.js";

export const DENOMINATION = "6";

// ── Automatic dice set per active system ─────────────────────────────────────
// Dice So Nice lets a roll override the viewer's chosen dice set per die via
// `term.options.appearance.system`. We set it on every d6 term right before DSN
// animates, so nobody has to pick the set by hand in the DSN config.

const OTHERSCAPE_SETS = ["otherscape-mythos", "otherscape-noise", "otherscape-self"];

const SYSTEM_DICE_SET = {
  "legend": "legend",
};

// City of Mist: each die is Logos, Mythos or Mist, one set each. Logos keeps the
// old "city-of-mist" id so a set picked by hand in the DSN config still works.
const COM_SETS = ["city-of-mist", "city-of-mist-mythos", "city-of-mist-mist"];

let dsnSystemsReady = false;
let acornDiceReady = false;

/** Small deterministic hash so every client picks the same random Otherscape set. */
function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * One random Otherscape set (Mythos / Noise / Self) for the whole roll. Seeded
 * from the message and the dice results so every client shows the same set.
 */
function pickOtherscapeSet(messageId, roll) {
  if (!messageId) return OTHERSCAPE_SETS[Math.floor(Math.random() * OTHERSCAPE_SETS.length)];
  const results = roll.dice.flatMap(d => d.results.map(r => r.result)).join(",");
  return OTHERSCAPE_SETS[hashString(`${messageId}:${roll.formula}:${results}`) % OTHERSCAPE_SETS.length];
}

/** Same pick on every client: seeded from the message, the die's place and its result. */
function pickComSet(seed) {
  return COM_SETS[hashString(seed) % COM_SETS.length];
}

/**
 * Dice So Nice reads the dice set per term, not per die, so a 2d6 term would
 * throw two dice of the same set. Hand DSN a display copy of the roll with one
 * term per d6, each with its own set. The real roll is left untouched.
 */
function buildComDisplayRoll(messageId, roll) {
  const { Die, OperatorTerm } = foundry.dice.terms;
  const salt = messageId ?? foundry.utils.randomID();
  const terms = [];
  let changed = false;

  roll.terms.forEach((term, termIndex) => {
    const prev = roll.terms[termIndex - 1];
    const negated = prev instanceof OperatorTerm && prev.operator === "-";
    if (!(term instanceof Die) || term.faces !== 6 || term.options?.appearance?.system || negated) {
      terms.push(term);
      return;
    }
    const data = term.toJSON();
    term.results.forEach((result, resultIndex) => {
      if (resultIndex > 0) terms.push(new OperatorTerm({ operator: "+" }));
      const single = Die.fromData({ ...data, number: 1, results: [foundry.utils.deepClone(result)] });
      single.options = foundry.utils.deepClone(term.options ?? {});
      single.options.appearance = {
        ...(single.options.appearance ?? {}),
        system: pickComSet(`${salt}:${termIndex}:${resultIndex}:${result.result}`),
      };
      terms.push(single);
    });
    changed = true;
  });

  if (!changed) return null;
  const display = Roll.fromTerms(terms, { ...roll.options });
  if (roll.ghost) display.ghost = true;
  if (roll.secret) display.secret = true;
  return display;
}

Hooks.on("diceSoNiceRollStart", (messageId, context) => {
  if (!dsnSystemsReady) return;
  if (!game.settings.get(MODULE_ID, SETTINGS.AUTO_DICE_SET)) return;

  const roll = context?.dsnRoll ?? context?.roll;
  if (!roll?.dice?.length) return;

  const system = getActiveSystem();

  if (system === "city-of-mist") {
    try {
      const display = buildComDisplayRoll(messageId, roll);
      if (display) context.dsnRoll = display;
    } catch (err) {
      console.warn(`${MODULE_ID} | Could not mix City of Mist dice sets`, err);
      for (const term of roll.dice) {
        if (term.faces !== 6) continue;
        ((term.options ??= {}).appearance ??= {}).system ??= COM_SETS[0];
      }
    }
    return;
  }

  const acorn = system === "legend" && acornDiceReady
    && game.settings.get(MODULE_ID, SETTINGS.LITM_DICE_TYPE) === "acorn";
  const diceSet = acorn ? "legend-acorn" : SYSTEM_DICE_SET[system]
    ?? (system === "otherscape" ? pickOtherscapeSet(messageId, roll) : null);
  if (!diceSet) return;

  for (const term of roll.dice) {
    if (term.faces !== 6) continue;
    term.options ??= {};
    const appearance = (term.options.appearance ??= {});
    // Respect an explicit override from another module or the roller.
    appearance.system ??= diceSet;
  }
});

export class D6toD12 extends foundry.dice.terms.Die {
  constructor(termData) {
    super({ ...termData, faces: 12 });
  }

  static DENOMINATION = "6";
}

// Register the custom die term with Foundry VTT
CONFIG.Dice.terms["6"] = D6toD12;


Hooks.once('diceSoNiceReady', (dice3d) => {
    // Register all dice systems
    dice3d.addSystem({ id: "city-of-mist", name: "City of Mist: Logos", group: "City of Mist" });
    dice3d.addSystem({ id: "city-of-mist-mythos", name: "City of Mist: Mythos", group: "City of Mist" });
    dice3d.addSystem({ id: "city-of-mist-mist", name: "City of Mist: Mist", group: "City of Mist" });
    dice3d.addSystem({ id: "otherscape-mythos", name: "Otherscape: Mythos", group: "Otherscape" });
    dice3d.addSystem({ id: "otherscape-noise", name: "Otherscape: Noise", group: "Otherscape" });
    dice3d.addSystem({ id: "otherscape-self", name: "Otherscape: Self", group: "Otherscape" });
    dice3d.addSystem({ id: "legend", name: "Legend in the Mist", group: "Legend in the Mist" });

    // Add all dice presets
    dice3d.addDicePreset({
        system: "city-of-mist",
        type: "d6",
        labels: ['1', '2', '3', '4', '5', '/modules/mist-hud/ui/dice/dice_logos-red_color.png',
            '/modules/mist-hud/ui/dice/dice_logos-red_color.png', '5', '4', '3', '2', '1'],
        emissiveMaps: [, , , , , '/modules/mist-hud/ui/dice/dice_logos_emissive.png',
            '/modules/mist-hud/ui/dice/dice_logos_emissive.png', , , , , ],
        emissive: 0x5a0c0c,
        emissiveIntensity: 0.25,
        colorset: "city-of-mist",
    },"d12");

    dice3d.addDicePreset({
        system: "city-of-mist-mythos",
        type: "d6",
        labels: ['1', '2', '3', '4', '5', '/modules/mist-hud/ui/dice/dice_mythos_color.png',
            '/modules/mist-hud/ui/dice/dice_mythos_color.png', '5', '4', '3', '2', '1'],
        emissiveMaps: [, , , , , '/modules/mist-hud/ui/dice/dice_mythos_emissive.png',
            '/modules/mist-hud/ui/dice/dice_mythos_emissive.png', , , , , ],
        emissive: 0xdc39ff,
        emissiveIntensity: 0.25,
        colorset: "city-of-mist-mythos",
    },"d12");

    dice3d.addDicePreset({
        system: "city-of-mist-mist",
        type: "d6",
        labels: ['1', '2', '3', '4', '5', '/modules/mist-hud/ui/dice/dice_mist_color.png',
            '/modules/mist-hud/ui/dice/dice_mist_color.png', '5', '4', '3', '2', '1'],
        emissiveMaps: [, , , , , '/modules/mist-hud/ui/dice/dice_mist_emissive.png',
            '/modules/mist-hud/ui/dice/dice_mist_emissive.png', , , , , ],
        emissive: 0x5aa8e6,
        emissiveIntensity: 0.25,
        colorset: "city-of-mist-mist",
    },"d12");

    dice3d.addDicePreset({
        system: "otherscape-mythos",
        type: "d6",
        labels: ['1', '2', '3', '4', '5', '/modules/mist-hud/ui/dice/dice_otherscape-mythos_color.png',
            '/modules/mist-hud/ui/dice/dice_otherscape-mythos_color.png', '5', '4', '3', '2', '1'],
        emissiveMaps: [, , , , , '/modules/mist-hud/ui/dice/dice_otherscape-mythos_emissive.png',
            '/modules/mist-hud/ui/dice/dice_otherscape-mythos_emissive.png', , , , , ],
        emissive: 0xffffff,
        emissiveIntensity: 0.5,
        colorset: "otherscape-mythos",
    },"d12");

    dice3d.addDicePreset({
        system: "otherscape-noise",
        type: "d6",
        labels: ['1', '2', '3', '4', '5', '/modules/mist-hud/ui/dice/dice_otherscape-noise_color.png',
            '/modules/mist-hud/ui/dice/dice_otherscape-noise_color.png', '5', '4', '3', '2', '1'],
        emissiveMaps: [, , , , , '/modules/mist-hud/ui/dice/dice_otherscape-noise_emissive.png',
            '/modules/mist-hud/ui/dice/dice_otherscape-noise_emissive.png', , , , , ],
        emissive: 0xffffff,
        emissiveIntensity: 0.5,
        colorset: "otherscape-noise",
    },"d12");

    dice3d.addDicePreset({
        system: "otherscape-self",
        type: "d6",
        labels: ['1', '2', '3', '4', '5', '/modules/mist-hud/ui/dice/dice_otherscape-self_color.png',
            '/modules/mist-hud/ui/dice/dice_otherscape-self_color.png', '5', '4', '3', '2', '1'],
        emissiveMaps: [, , , , , '/modules/mist-hud/ui/dice/dice_otherscape-self_emissive.png',
            '/modules/mist-hud/ui/dice/dice_otherscape-self_emissive.png', , , , , ],
        emissive: 0xffffff,
        emissiveIntensity: 0.5,
        colorset: "otherscape-self",
    },"d12");

        dice3d.addDicePreset({
        system: "legend",
        type: "d6",
        labels: ['1', '2', '3', '4', '5', '/modules/mist-hud/ui/dice/dice_greatness_color.png',
            '/modules/mist-hud/ui/dice/dice_raven_color.png', '5', '4', '3', '2', '1'],
        bumpMaps: [, , , , , '/modules/mist-hud/ui/dice/dice_greatness_bump.png',
            '/modules/mist-hud/ui/dice/dice_raven_bump.png', , , , , ],
        colorset: "legend",
    },"d12");

    dice3d.addSystem({ id: "legend-acorn", name: "Legend in the Mist: Acorn", group: "Legend in the Mist" });
    try {
        acornDiceReady = registerAcornDie(dice3d, "legend-acorn");
        if (!acornDiceReady && getActiveSystem() === "legend"
            && game.settings.get(MODULE_ID, SETTINGS.LITM_DICE_TYPE) === "acorn") {
            // Older Dice So Nice has a fixed list of dice shapes (no addDiceShape).
            ui.notifications?.warn(game.i18n.localize("MistHUD.notify.acornNeedsNewerDSN"), { permanent: false });
        }
    } catch (err) {
        console.warn(`${MODULE_ID} | Acorn die could not be registered`, err);
    }

    dsnSystemsReady = true;

    // Add all colorsets
    dice3d.addColorset({
        name: "city-of-mist",
        description: "City of Mist Logos",
        category: "City of Mist",
        foreground: ["#5e1212"],
        background: ["#d6ccb8"],
        outline: ["#2b0d0d"],
        texture: "stone",
        material: "plastic",
        font: "Modesto Condensed",
        visibility: "visible",
    });

    dice3d.addColorset({
        name: "city-of-mist-mythos",
        description: "City of Mist Mythos",
        category: "City of Mist",
        foreground: ["#f2f2f2"],
        background: ["#3d2a6b"],
        outline: ["#1e1436"],
        texture: "none",
        material: "plastic",
        font: "Modesto Condensed",
        visibility: "visible",
    });

    dice3d.addColorset({
        name: "city-of-mist-mist",
        description: "City of Mist Mist",
        category: "City of Mist",
        foreground: ["#e6e6e6"],
        background: ["#34404f"],
        outline: ["#1c242e"],
        texture: "none",
        material: "plastic",
        font: "Modesto Condensed",
        visibility: "visible",
    });

    dice3d.addColorset({
        name: "otherscape-mythos",
        description: "Otherscape Mythos",
        category: "Otherscape",
        foreground: ["#e6e6e6"],
        background: ["#873fff"],
        outline: ["#7538ff"],
        texture: "fire",
        material: "metal",
        font: "Bruno Ace",
        visibility: "visible",
    });

    dice3d.addColorset({
        name: "otherscape-noise",
        description: "Otherscape Noise",
        category: "Otherscape",
        foreground: ["#e6e6e6"],
        background: ["#195fed"],
        outline: ["#04c5f5"],
        texture: "fire",
        material: "metal",
        font: "Bruno Ace",
        visibility: "visible",
    });

    dice3d.addColorset({
        name: "otherscape-self",
        description: "Otherscape Self",
        category: "Otherscape",
        foreground: ["#e6e6e6"],
        background: ["#e01054"],
        outline: ["#e0c2d8"],
        texture: "fire",
        material: "metal",
        font: "Bruno Ace",
        visibility: "visible",
    });

        dice3d.addColorset({
        name: "legend",
        description: "Legend in the Mist Default",
        category: "Legend in the Mist",
        foreground: ["#000000", "#000000", "#000000", "#000000"],
        background: ["#e9e1d6", "#828559", "#658686", "#c9ac89"],
        outline: ["#000000", "#000000", "#000000", "#000000"],
        edge: ["#f8f3eb", "#b6b694", "#719481", "#e9dcbc"],
        texture: "wood",
        material: "stone",
        font: "Times",
        visibility: "visible",
    });
});
