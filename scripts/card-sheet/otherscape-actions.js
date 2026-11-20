// otherscape-actions.js — the Otherscape character card (phase 7.3).
//
// Essence (front): the system's own methods (plan § 6.2), as the HUD and
// the system sheet:
//   - burnEssence: burn / restore it (actor.setEssenceBurn; the HUD asks
//     nothing either);
//   - setEssence: edit mode, a click on an essence of the chart sets it
//     (actor.setEssence with the system's essence item, as a dropped one).
//     With the system's "auto essence" setting on, the system sets it again
//     from the themes the next time they change.
// Evolution (back): an open line of the checklist takes its build-up
// improvement while points are unspent (actor.addBuildUpImprovement); a
// Veteran Special line opens the system's list of the Specials not taken.

import { once } from "./edit-actions.js";
import { buildUpImprovementChoices, singleChoiceBox, logModification } from "./system-adapter.js";
import { evolutionKeyOf } from "./card-sheet-context.js";
import { getBuildUpImprovements } from "../getters.js";

const L = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

function ownedActor(sheet) {
  if (!sheet.actor?.isOwner) {
    ui.notifications.warn(L("MistHUD.cardSheet.notOwner"));
    return null;
  }
  return sheet.actor;
}

async function burnEssence() {
  const actor = ownedActor(this);
  if (!actor?.essence) return;
  await once(this, () => actor.setEssenceBurn(!actor.isEssenceBurned));
}

async function setEssence(event, target) {
  const actor = ownedActor(this);
  if (!actor || actor.system?.locked) return;
  const key = target.dataset.essence;
  let item = null;
  try { item = globalThis.CityDB?.getEssenceBySystemName?.(key) ?? null; } catch { item = null; }
  if (!item) {
    ui.notifications.warn(L("MistHUD.cardSheet.evolution.noEssence", { name: key }));
    return;
  }
  if (actor.essence?.system?.systemName === key) return;
  await once(this, () => actor.setEssence(item));
}

async function takeEvolution(event, target) {
  const actor = ownedActor(this);
  if (!actor || (Number(actor.system?.unspentBU) || 0) <= 0) return;
  const key = target.dataset.evolution;
  await once(this, async () => {
    const all = await buildUpImprovementChoices();
    let id = null;
    if (key === "veteran") {
      // getters.js, not actor.getBuildUpImprovements(): the system stores
      // theme_id null on the improvements it adds, and its own filter throws.
      const owned = new Set(getBuildUpImprovements(actor).map(i => i.name));
      const list = all
        .filter(x => !evolutionKeyOf(x.localizedName ?? x.name) && !evolutionKeyOf(x.name))
        .filter(x => !owned.has(x.localizedName ?? x.name) && !owned.has(x.name))
        .map(x => ({
          id:          x.id,
          data:        [x.localizedName ?? x.name],
          description: x.description ?? x.system?.description ?? "",
        }));
      id = await singleChoiceBox(list, L("MistHUD.cardSheet.evolution.chooseSpecial"));
    } else {
      id = all.find(x => evolutionKeyOf(x.localizedName ?? x.name) === key
        || evolutionKeyOf(x.name) === key)?.id ?? null;
      if (!id) ui.notifications.warn(L("MistHUD.cardSheet.evolution.notFound"));
    }
    if (!id) return;
    const imp = await actor.addBuildUpImprovement(id);
    await logModification(actor, "Added", Array.isArray(imp) ? imp[0] : imp);
  });
}

/** For MistCardSheet.DEFAULT_OPTIONS.actions. */
export const OTHERSCAPE_ACTIONS = {
  burnEssence,
  setEssence,
  takeEvolution,
};
