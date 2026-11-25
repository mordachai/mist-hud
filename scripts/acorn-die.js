// acorn-die.js — the Legends in the Mist "Acorn" d6 for Dice So Nice.
//
// The model (ui/dice/acorndie.glb) and the physics shape were exported from
// ui/dice/acornDie.blend (objects acorndie_model / acorndie_collider). The shape is
// the collider mesh: a hexagonal acorn whose six numbered flanks are the scoring
// faces (1-6); the cap, stem and tip have faceValue 0, so the die only counts when
// lying on a flank. The collider was turned 30° about the acorn axis so its flats
// line up with the numbered panels of the model, and everything is in glTF space
// (Y up). Vertices are normalised to a unit radius like Dice So Nice's own shapes;
// the .glb is scaled so the collider radius is 90 model units (0.9 * the d6 scale).
//
// rotationCombinations are what DSN applies to show a forced result: turning the
// acorn about its axis in 60° steps moves one flank into the place of another.

import { MODULE_ID } from "./constants.js";

export const ACORN_SHAPE = "mh-acorn";
export const ACORN_MODEL = `modules/${MODULE_ID}/ui/dice/acorndie.glb`;

const ACORN_SHAPE_DEFINITION = {
  name: ACORN_SHAPE,
  type: "ConvexPolyhedron",
  skipLastFaceIndex: true,
  vertices: [[-0.217083,-0.564154,-0.375999],[-0.33247,0.45345,-0.575854],[0.217083,-0.564154,-0.375999],[0.33247,0.45345,-0.575854],[0.434167,-0.564154,-0.0],[0.664939,0.45345,-0.0],[0.217083,-0.564154,0.375999],[0.33247,0.45345,0.575854],[-0.217083,-0.564154,0.375999],[-0.33247,0.45345,0.575854],[-0.434167,-0.564154,0.0],[-0.664939,0.45345,-0.0],[-0.0,-0.769055,0.0],[-0.14607,0.989274,-0.0],[-0.073035,0.989274,0.1265],[-0.073035,0.989274,-0.1265],[0.073035,0.989274,0.1265],[0.14607,0.989274,0.0],[0.073035,0.989274,-0.1265]],
  faces: [[9,7,16,14,1],[6,4,5,7,2],[7,5,17,16,3],[13,14,16,17,18,15,4],[6,12,4,5],[12,2,4,6],[12,0,2,7],[18,3,1,15,8],[10,8,9,11,9],[3,2,0,1,10],[18,17,5,3,11],[2,3,5,4,12],[8,12,6,13],[10,0,12,14],[8,10,12,15],[13,11,9,14,16],[6,7,9,8,17],[15,1,11,13,18],[10,11,1,0,19]],
  faceValues: [0,4,0,0,0,0,0,0,2,6,0,5,0,0,0,0,3,0,1],
  rotationCombinations: {"1,2":[0,-60,0],"1,3":[0,-120,0],"1,4":[0,180,0],"1,5":[0,120,0],"1,6":[0,60,0],"2,3":[0,-60,0],"2,4":[0,-120,0],"2,5":[0,180,0],"2,6":[0,120,0],"3,4":[0,-60,0],"3,5":[0,-120,0],"3,6":[0,180,0],"4,5":[0,-60,0],"4,6":[0,-120,0],"5,6":[0,-60,0]},
};

/** Registers the shape and its d6 preset under the given DSN system id. */
export function registerAcornDie(dice3d, system) {
  if (typeof dice3d.addDiceShape !== "function") return false;
  dice3d.addDiceShape(ACORN_SHAPE_DEFINITION); // returns false if already registered
  dice3d.addDicePreset({
    system,
    type: "d6",
    modelFile: ACORN_MODEL,
    labels: ["1", "2", "3", "4", "5", "6"],
    scaleModifier: 1.1,
  }, ACORN_SHAPE);
  return true;
}
