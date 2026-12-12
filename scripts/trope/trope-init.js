/**
 * Registers the trope item subtype (docs/trope-plan.md § 1 point 4): the data
 * model goes in after the city-of-mist system's init replaced the whole
 * CONFIG.Item.dataModels object, and the sheet is registered for this type only.
 */
import { MODULE_ID } from "../constants.js";
import { TROPE_TYPE, TropeDataModel } from "./trope-data.js";
import { TropeSheet, preloadTropeTemplates } from "./trope-sheet.js";
import "./trope-journal.js";
import { openTropeCreator, preloadCreatorTemplates } from "./trope-creator.js";

Hooks.once("init", () => {
  CONFIG.Item.dataModels[TROPE_TYPE] = TropeDataModel;
  CONFIG.Item.typeIcons ??= {};
  CONFIG.Item.typeIcons[TROPE_TYPE] = "fa-solid fa-masks-theater";
  foundry.applications.apps.DocumentSheetConfig.registerSheet(foundry.documents.Item, MODULE_ID, TropeSheet, {
    types: [TROPE_TYPE],
    makeDefault: true,
    label: "MistHUD.trope.sheet.label",
  });
  preloadTropeTemplates();
  preloadCreatorTemplates();
  const mod = game.modules.get(MODULE_ID);
  if (mod) mod.api = { ...(mod.api ?? {}), openTropeCreator };
});

// A new trope gets the same placeholder as the theme kits (the hooded figure), not the item bag.
Hooks.on("preCreateItem", (item, data) => {
  if (item.type === TROPE_TYPE && !data.img) item.updateSource({ img: "icons/svg/mystery-man.svg" });
});
