// portrait-tools.js — the portrait tools' actions, shared by the NPC card's
// back and the PC card sheet's Portrait / Hero Shot (templates/portrait-tools.hbs,
// docs/portrait-framing-plan.md § 2.3, § 2.4, § 3).
//
// A sheet that shows the tools has `actor` and `portraitFramer` (a
// PortraitFrameEditor whose root holds the .mh-pf-window and the
// .mh-pf-tools). It spreads PORTRAIT_TOOL_ACTIONS into its actions, gives
// the template `portraitToolsContext(actor, framer, img)`, and binds Ctrl+V with
// `bindPortraitPaste`. The Token button opens the token maker's window
// (token-maker.js, TokenMakerApp).
//
// Imported by the sheets' scripts (not in module.json).

import { MODULE_ID } from "./constants.js";
import {
  ZOOM_STEP, canReadClipboard, canUploadImages, hasPortraitFrame, pastePortrait as pasteImage, pastedImage,
  previousPortrait, readClipboardImage, resetPortraitFrame as resetFrame, restorePreviousPortrait, setPortraitImage,
} from "./portrait-frame.js";
import { TokenMakerApp, canMakeTokens } from "./token-maker.js";

const L = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

/** The portrait tools' state (templates/portrait-tools.hbs) for the portrait `img`. */
export function portraitToolsContext(actor, framer, img) {
  const upload = canUploadImages();
  const clipboard = canReadClipboard();
  let pasteHint = "MistHUD.portrait.pasteHint";
  if (!upload) pasteHint = "MistHUD.portrait.noUpload";
  else if (!clipboard) pasteHint = "MistHUD.portrait.pasteKeyOnly";
  return {
    framing: framer.active,
    framed: hasPortraitFrame(actor, img),
    canPaste: upload && clipboard,
    pasteHint: L(pasteHint),
    canRestore: upload && !!previousPortrait(actor),
    canToken: canMakeTokens(),
    tokenHint: L(canMakeTokens() ? "MistHUD.portrait.tokenHint" : "MistHUD.portrait.tokenNoUpload"),
  };
}

/** The sheet's actor, if this user may change it; warns otherwise. */
function ownedActor(sheet) {
  if (!sheet.actor?.isOwner) {
    ui.notifications.warn(L("MistHUD.cardSheet.notOwner"));
    return null;
  }
  return sheet.actor;
}

/** The image the tools frame: the one in the framer's window. */
function portraitSrc(sheet) {
  return sheet.portraitFramer.getRoot()?.querySelector(".mh-pf-window .mh-pf-img")?.getAttribute("src") ?? "";
}

/** One paste at a time per sheet. */
const pasting = new WeakSet();

// Every action is an ApplicationV2 action: `this` is the sheet.

/** Change image: the core image picker (the system sheet's portrait). */
function pickPortrait() {
  const actor = ownedActor(this);
  if (!actor) return;
  const FP = foundry.applications.apps.FilePicker.implementation;
  const picker = new FP({
    type: "image",
    current: actor.img,
    callback: path => (path && path !== actor.img ? setPortraitImage(actor, path) : null),
    position: { top: this.position.top + 40, left: this.position.left + 10 },
  });
  return picker.browse();
}

/**
 * Paste: the clipboard's first image becomes the portrait (plan § 2.4).
 * Without file-upload permission, or a secure context for the Clipboard
 * API, it says why (Ctrl+V over the portrait still works in the latter).
 */
async function pastePortrait() {
  const actor = ownedActor(this);
  if (!actor) return;
  if (!canUploadImages()) return ui.notifications.warn(L("MistHUD.portrait.noUpload"));
  if (!canReadClipboard()) return ui.notifications.info(L("MistHUD.portrait.pasteKeyOnly"));
  if (pasting.has(this)) return;
  pasting.add(this);
  try {
    let blob = null;
    try {
      blob = await readClipboardImage();
    } catch (err) {
      // Permission refused, or nothing readable.
      console.warn(`${MODULE_ID} | clipboard read`, err);
      ui.notifications.warn(L("MistHUD.portrait.clipboardDenied"));
      return;
    }
    await pasteImage(actor, blob);
  } finally {
    pasting.delete(this);
  }
}

/** ↶ Restore previous: the image before the last paste. */
async function restorePortrait() {
  const actor = ownedActor(this);
  if (actor) await restorePreviousPortrait(actor);
}

/** Frame: frame mode, in place on the portrait. */
function framePortrait() {
  if (!ownedActor(this)) return;
  return this.portraitFramer.start(portraitSrc(this));
}

/** ↺ Reset framing (at rest): each view's defaults again. */
async function resetPortraitFrame() {
  const actor = ownedActor(this);
  if (actor) await resetFrame(actor);
}

/** Frame mode: zoom − / +. */
function frameZoom(event, target) {
  this.portraitFramer.zoom(Number(target.dataset.step) < 0 ? 1 / ZOOM_STEP : ZOOM_STEP);
}

/** Frame mode: ↺ back to the defaults. */
function frameReset() {
  this.portraitFramer.reset();
}

/** Frame mode: ✓ Done (one update of the flag). */
function frameDone() {
  if (!ownedActor(this)) return;
  return this.portraitFramer.done();
}

/** Frame mode: ✕ Cancel. */
function frameCancel() {
  return this.portraitFramer.cancel();
}

/**
 * Token: the token maker's window on this portrait (token-maker.js, plan
 * § 3). A new token area starts on what the portrait shows. Saving writes
 * files: the GM, or users allowed to upload files.
 */
function makeToken() {
  const actor = ownedActor(this);
  if (!actor) return;
  if (!canMakeTokens()) return ui.notifications.warn(L("MistHUD.portrait.tokenNoUpload"));
  if (this.portraitFramer.active) return;
  const src = portraitSrc(this);
  return TokenMakerApp.open(actor, src, this.portraitFramer.frameFor(src));
}

/** The portrait tools' actions, for a sheet's DEFAULT_OPTIONS.actions. */
export const PORTRAIT_TOOL_ACTIONS = {
  pickPortrait,
  pastePortrait,
  restorePortrait,
  framePortrait,
  resetPortraitFrame,
  frameZoom,
  frameReset,
  frameDone,
  frameCancel,
  makeToken,
};

/**
 * Ctrl+V over the portrait (edit mode) pastes the clipboard's image as the
 * portrait (plan § 2.4): the paste event works without a secure context.
 * Its keydown is kept from the core's canvas paste.
 * @param {() => Actor} actor
 * @param {() => boolean} over  the pointer is over this sheet's portrait tools, in edit mode
 * @returns {() => void} unbind
 */
export function bindPortraitPaste(actor, over) {
  const editable = target => target?.closest?.("input, textarea, [contenteditable], prose-mirror");
  const onKey = event => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "v" || editable(event.target)) return;
    if (over()) event.stopPropagation();
  };
  const onPaste = event => {
    if (editable(event.target) || !over()) return;
    event.preventDefault();
    if (!canUploadImages()) {
      ui.notifications.warn(L("MistHUD.portrait.noUpload"));
      return;
    }
    void pasteImage(actor(), pastedImage(event));
  };
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("paste", onPaste);
  return () => {
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("paste", onPaste);
  };
}
