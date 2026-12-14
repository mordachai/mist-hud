/**
 * TropeDataModel — the data of the module item subtype `mist-hud.trope`
 * (docs/trope-plan.md § 4). Kits are UUID references, never copies; no tag or
 * improvement data lives here, those stay the player's choice.
 */
const { StringField, HTMLField, ArrayField, SchemaField, NumberField } = foundry.data.fields;

export const TROPE_TYPE = "mist-hud.trope";

/** The games a trope can belong to (as the kits' `system_compatiblity`, plus "any"). */
export const TROPE_SYSTEMS = ["otherscape", "legend", "city-of-mist", "any"];

/**
 * What a trope covers: "" = a whole character (Otherscape, Legend); in City of Mist
 * one half of it, joined by joinHalves (half-tropes.js, docs/trope-plan.md § 11).
 */
export const TROPE_SIDES = ["", "mythos", "logos", "mist"];

export class TropeDataModel extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      // The system's code reads `system.type` on every item: never undefined.
      type: new StringField({ initial: "trope", readonly: true }),
      description: new HTMLField({ required: false, blank: true, initial: "" }),
      sourceBook: new StringField({ required: false, blank: true, initial: "" }),
      sourcePage: new StringField({ required: false, blank: true, initial: "" }),
      system: new StringField({ required: true, choices: TROPE_SYSTEMS, initial: "any" }),
      side: new StringField({ required: true, blank: true, choices: TROPE_SIDES, initial: "" }),
      fixed: new ArrayField(new StringField({ blank: false })),
      choices: new ArrayField(new SchemaField({
        label: new StringField({ required: false, blank: true, initial: "" }),
        pick: new NumberField({ required: true, integer: true, min: 1, initial: 1 }),
        options: new ArrayField(new StringField({ blank: false })),
      })),
      loadout: new ArrayField(new SchemaField({
        name: new StringField({ required: false, blank: true, initial: "" }),
        description: new StringField({ required: false, blank: true, initial: "" }),
        weaknesses: new ArrayField(new StringField({ blank: false })),
        group: new StringField({ required: false, blank: true, initial: "" }),
      })),
      sharedTags: new ArrayField(new SchemaField({
        name: new StringField({ required: false, blank: true, initial: "" }),
        kind: new StringField({ required: true, choices: ["weakness", "note"], initial: "weakness" }),
        members: new ArrayField(new NumberField({ integer: true, min: 0, nullable: false })),
      })),
    };
  }
}
