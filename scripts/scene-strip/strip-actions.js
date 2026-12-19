// strip-actions.js — what a click on the scene strip does (plan § 6). The
// state is the system's own selection; nothing is kept here.
// Phase 2 adds the menu, "+", limits and drops.

import { getSelectionDirection, setSelectionDirection } from "../hud-state.js";
import { setRollDirection } from "../card-sheet/system-adapter.js";

/**
 * Click on a chip: characters and the scene go +, −, off; threats −, +, off.
 * When the system refuses a direction (linked tags), a picked chip is cleared
 * instead of staying stuck halfway.
 * @param {Item} item  a tag or a status
 */
export function cyclePick(item) {
  const owner = item?.parent;
  if (!owner) return;
  const first   = owner.type === "threat" && !owner.is_scene_container?.() ? -1 : 1;
  const current = getSelectionDirection(item);
  // setRollDirection clears the item when it already has that direction.
  const refused = setRollDirection(item, current === 0 ? first : -first) === null;
  if (refused && current !== 0) setSelectionDirection(item, 0);
}
