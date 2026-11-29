// portrait-frame.js — portrait framing and paste from the clipboard
// (docs/portrait-framing-plan.md § 2).
//
// Framing: the actor flag `mist-hud.portrait-frame` ({ src, x, y, z,
// previousImg }) moves and scales the portrait inside every window that
// shows it, without touching the file. `x`/`y` (0–100) are the focal point in
// % of the image, `z` (0.5–4) the zoom relative to "cover". The framing
// belongs to one image (`src`): a new portrait starts at each view's defaults.
//
// Rendering is CSS only (styles/portrait-frame.css): a window element
// (.mh-pf-window, which clips) holds an <img class="mh-pf-img"> whose
// --mh-pf-x/-y/-z place it.
//
// Every edit happens in place on the portrait (plan § 2.3): PortraitFrameEditor
// keeps the frame-mode draft for one sheet, follows drags, the wheel and
// double-clicks on its tools area (.mh-pf-tools), and draws the ghost of the
// image outside the window.
//
// Paste (plan § 2.4): an image from the clipboard is converted to webp,
// uploaded to the world's folder and becomes the portrait; the previous image
// is kept in `previousImg` so it can be restored.

import { FLAG_KEYS, MODULE_ID } from "./constants.js";

const L = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 4;
/** One wheel notch, and one zoom button press. */
const WHEEL_STEP = 1.1;
export const ZOOM_STEP = 1.2;

/** Pasted images: webp at this quality, the long side at most this many px. */
const PASTE_QUALITY = 0.9;
const PASTE_MAX_SIDE = 2048;

/** The default framing: centred, at cover size. Each view passes its own. */
export const FRAME_DEFAULTS = Object.freeze({ x: 50, y: 50, z: 1 });

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, digits) => Number(v.toFixed(digits));

// ── The flag ─────────────────────────────────────────────────────────────────

/** The stored framing flag (may be empty). */
export function portraitFrameFlag(actor) {
  return actor?.getFlag?.(MODULE_ID, FLAG_KEYS.PORTRAIT_FRAME) ?? {};
}

/** Whether `src` has a framing of its own. */
export function hasPortraitFrame(actor, src) {
  const flag = portraitFrameFlag(actor);
  return !!src && !!flag.src && flag.src === src;
}

/**
 * The framing to show `src` with: the flag's when it belongs to that image,
 * the view's defaults otherwise.
 * @returns {{x: number, y: number, z: number}}
 */
export function portraitFrame(actor, src, defaults = FRAME_DEFAULTS) {
  const base = { ...FRAME_DEFAULTS, ...defaults };
  if (!hasPortraitFrame(actor, src)) return base;
  const flag = portraitFrameFlag(actor);
  return {
    x: clamp(Number.isFinite(+flag.x) ? +flag.x : base.x, 0, 100),
    y: clamp(Number.isFinite(+flag.y) ? +flag.y : base.y, 0, 100),
    z: clamp(Number.isFinite(+flag.z) ? +flag.z : base.z, ZOOM_MIN, ZOOM_MAX),
  };
}

/** The CSS variables of a framing, as a style attribute. */
export function frameStyle({ x, y, z }) {
  return `--mh-pf-x: ${x}%; --mh-pf-y: ${y}%; --mh-pf-z: ${z};`;
}

/** The style attribute for `src` in a view with these defaults. */
export function portraitFrameStyle(actor, src, defaults = FRAME_DEFAULTS) {
  return frameStyle(portraitFrame(actor, src, defaults));
}

/** Put a framing on a framed <img> (live, without a re-render). */
function setFrameVars(img, { x, y, z }) {
  img.style.setProperty("--mh-pf-x", `${x}%`);
  img.style.setProperty("--mh-pf-y", `${y}%`);
  img.style.setProperty("--mh-pf-z", String(z));
}

const sameFrame = (a, b) => Math.abs(a.x - b.x) < 0.05 && Math.abs(a.y - b.y) < 0.05 && Math.abs(a.z - b.z) < 0.001;

/**
 * Save a framing for `src` (one update). A framing equal to the view's
 * defaults clears it, so every view keeps its own default.
 */
export async function savePortraitFrame(actor, src, frame, defaults = FRAME_DEFAULTS) {
  const key = `flags.${MODULE_ID}.${FLAG_KEYS.PORTRAIT_FRAME}`;
  if (sameFrame(frame, { ...FRAME_DEFAULTS, ...defaults })) {
    if (hasPortraitFrame(actor, src)) await actor.update({ [`${key}.src`]: "" });
    return;
  }
  await actor.update({
    [key]: { src, x: round(frame.x, 2), y: round(frame.y, 2), z: round(frame.z, 3) },
  });
}

/** ↺ Reset framing: the image goes back to each view's defaults. */
export async function resetPortraitFrame(actor) {
  if (!portraitFrameFlag(actor).src) return;
  await actor.update({ [`flags.${MODULE_ID}.${FLAG_KEYS.PORTRAIT_FRAME}.src`]: "" });
}

/** A new portrait chosen another way (picker, token image): "Restore previous" goes. */
export async function setPortraitImage(actor, img) {
  const update = { img };
  if (portraitFrameFlag(actor).previousImg) update[`flags.${MODULE_ID}.${FLAG_KEYS.PORTRAIT_FRAME}.previousImg`] = "";
  await actor.update(update);
}

/** The image "↶ Restore previous" would bring back, or "" (only right after a paste). */
export function previousPortrait(actor) {
  const prev = portraitFrameFlag(actor).previousImg;
  return prev && prev !== actor?.img ? prev : "";
}

/** ↶ Restore previous: the image before the paste (its framing, if any, comes back with it). */
export async function restorePreviousPortrait(actor) {
  const prev = previousPortrait(actor);
  if (!prev) return;
  await actor.update({
    img: prev,
    [`flags.${MODULE_ID}.${FLAG_KEYS.PORTRAIT_FRAME}.previousImg`]: "",
  });
}

// ── Paste from the clipboard ─────────────────────────────────────────────────

/** Pasting uploads a file: Foundry's file-upload permission (the GM by default). */
export function canUploadImages() {
  return !!game.user?.can?.("FILES_UPLOAD");
}

/** The Paste button can read the clipboard (a secure context: https or localhost). */
export function canReadClipboard() {
  return !!(window.isSecureContext && navigator.clipboard?.read);
}

/** The first image on the clipboard, read with the async Clipboard API, or null. */
export async function readClipboardImage() {
  const items = await navigator.clipboard.read();
  for (const item of items) {
    const type = item.types.find(t => t.startsWith("image/"));
    if (type) return item.getType(type);
  }
  return null;
}

/** The first image in a paste event, or null. */
export function pastedImage(event) {
  for (const item of event.clipboardData?.items ?? []) {
    if (item.kind === "file" && item.type.startsWith("image/")) return item.getAsFile();
  }
  return null;
}

/** An image blob as webp (quality 0.9), its long side at most 2048 px. */
async function toWebp(blob) {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, PASTE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return new Promise((resolve, reject) => {
    canvas.toBlob(out => (out ? resolve(out) : reject(new Error("webp encoding failed"))), "image/webp", PASTE_QUALITY);
  });
}

/** Folders already made this session. */
const madeFolders = new Set();

/** Make each level of `path` under the data folder (an existing one is fine). */
export async function ensureFolder(path) {
  if (madeFolders.has(path)) return;
  const FP = foundry.applications.apps.FilePicker.implementation;
  const parts = path.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const level = parts.slice(0, i).join("/");
    if (madeFolders.has(level)) continue;
    try {
      await FP.createDirectory("data", level, {});
    } catch (err) {
      // EEXIST: the folder is there already. Anything else shows on the upload.
      if (!/EEXIST|exists/i.test(err?.message ?? "")) console.debug(`${MODULE_ID} | createDirectory ${level}:`, err);
    }
    madeFolders.add(level);
  }
}

/** Where pasted portraits go. */
export function portraitFolder() {
  return `worlds/${game.world.id}/${MODULE_ID}/portraits`;
}

/**
 * Make `blob` the actor's portrait: webp, uploaded to the world's
 * mist-hud/portraits folder, then `actor.update({ img })` with the old image
 * kept for "Restore previous". The new src has no framing, so it starts at
 * each view's defaults.
 * @returns {Promise<string|null>} the new path
 */
export async function pastePortrait(actor, blob) {
  if (!actor?.isOwner) return null;
  if (!canUploadImages()) {
    ui.notifications.warn(L("MistHUD.portrait.noUpload"));
    return null;
  }
  if (!blob) {
    ui.notifications.warn(L("MistHUD.portrait.noImage"));
    return null;
  }
  let webp;
  try {
    webp = await toWebp(blob);
  } catch (err) {
    console.warn(`${MODULE_ID} | paste: can't read the image`, err);
    ui.notifications.warn(L("MistHUD.portrait.badImage"));
    return null;
  }
  const folder = portraitFolder();
  await ensureFolder(folder);
  const file = new File([webp], `${actor.id}-${Date.now()}.webp`, { type: "image/webp" });
  const FP = foundry.applications.apps.FilePicker.implementation;
  const response = await FP.upload("data", folder, file, {}, { notify: false });
  if (!response?.path) {
    ui.notifications.error(L("MistHUD.portrait.uploadFailed"));
    return null;
  }
  await actor.update({
    img: response.path,
    [`flags.${MODULE_ID}.${FLAG_KEYS.PORTRAIT_FRAME}.previousImg`]: actor.img ?? "",
  });
  return response.path;
}

// ── Frame mode (in place) ────────────────────────────────────────────────────

/**
 * Where the framed image lies, in the window's layout px: the cover size
 * times the zoom, its X%/Y% point on the window's X%/Y% point (what
 * object-position + scale about that point draw).
 */
export function imageRect(win, img, { x, y, z }) {
  const W = win.clientWidth;
  const H = win.clientHeight;
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  if (!W || !H || !nw || !nh) return null;
  const cover = Math.max(W / nw, H / nh);
  const width = nw * cover * z;
  const height = nh * cover * z;
  return { W, H, width, height, left: (x / 100) * (W - width), top: (y / 100) * (H - height) };
}

/**
 * Frame mode for one sheet's portrait (plan § 2.3). The sheet renders its
 * tools from `active` and its image from `frameFor()`; the editor keeps the
 * draft across re-renders and paints it live.
 */
export class PortraitFrameEditor {
  /**
   * @param {object} options
   * @param {() => Actor} options.actor
   * @param {() => HTMLElement|null} options.root  The element holding the .mh-pf-window and the .mh-pf-tools
   * @param {() => Promise} options.render         Re-render the root (frame mode on / off)
   * @param {{x?: number, y?: number, z?: number}} [options.defaults]  This view's defaults
   */
  constructor({ actor, root, render, defaults = FRAME_DEFAULTS }) {
    this.getActor = actor;
    this.getRoot = root;
    this.renderRoot = render;
    this.defaults = { ...FRAME_DEFAULTS, ...defaults };
  }

  /** The framing being edited, or null. */
  draft = null;
  #drag = null;
  #onKey = null;

  get active() {
    return !!this.draft;
  }

  /** The framing `src` shows with: the draft while framing it, else the saved one. */
  frameFor(src) {
    if (this.draft?.src === src) return { x: this.draft.x, y: this.draft.y, z: this.draft.z };
    return portraitFrame(this.getActor(), src, this.defaults);
  }

  /** Frame mode stops when its image changes or the sheet leaves edit mode. */
  validate(src, editing) {
    if (this.draft && (!editing || this.draft.src !== src)) this.#end();
  }

  /** Frame: start framing `src` from its current framing. */
  start(src) {
    if (!src) return;
    this.draft = { src, ...this.frameFor(src) };
    this.#listenKeys();
    return this.renderRoot();
  }

  /** ✕ Cancel / Esc. */
  cancel() {
    if (!this.draft) return;
    this.#end();
    return this.renderRoot();
  }

  /** ✓ Done: one update of the flag. */
  async done() {
    const draft = this.draft;
    if (!draft) return;
    this.#end();
    const actor = this.getActor();
    const before = this.frameFor(draft.src);
    if (sameFrame(before, draft)) return this.renderRoot();
    await savePortraitFrame(actor, draft.src, draft, this.defaults);
  }

  /** Zoom − / +. */
  zoom(factor) {
    if (!this.draft) return;
    this.draft.z = round(clamp(this.draft.z * factor, ZOOM_MIN, ZOOM_MAX), 3);
    this.paint();
  }

  /** ↺ (and a double-click): back to the defaults. */
  reset() {
    if (!this.draft) return;
    Object.assign(this.draft, { x: this.defaults.x, y: this.defaults.y, z: this.defaults.z });
    this.paint();
  }

  #end() {
    this.draft = null;
    this.#drag = null;
    if (this.#onKey) window.removeEventListener("keydown", this.#onKey, true);
    this.#onKey = null;
  }

  /** Esc cancels (before Foundry's Esc closes windows). */
  #listenKeys() {
    if (this.#onKey) return;
    this.#onKey = event => {
      if (event.key !== "Escape" || !this.draft) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void this.cancel();
    };
    window.addEventListener("keydown", this.#onKey, true);
  }

  /**
   * Draw the draft: the window's image, and the ghost of the whole image
   * (~35%, over the card) so what the window crops shows.
   */
  paint() {
    const root = this.getRoot();
    const win = root?.querySelector(".mh-pf-window");
    const img = win?.querySelector(".mh-pf-img");
    if (!img) return;
    let ghost = root.querySelector(":scope > .mh-pf-ghost");
    if (!this.draft) {
      ghost?.remove();
      return;
    }
    setFrameVars(img, this.draft);
    if (!ghost) {
      ghost = document.createElement("img");
      ghost.className = "mh-pf-ghost";
      ghost.alt = "";
      ghost.draggable = false;
      ghost.setAttribute("aria-hidden", "true");
      const tools = root.querySelector(":scope > .mh-pf-tools");
      if (tools) tools.before(ghost);
      else root.append(ghost);
    }
    if (ghost.getAttribute("src") !== img.getAttribute("src")) ghost.src = img.getAttribute("src");
    if (!img.complete || !img.naturalWidth) {
      img.addEventListener("load", () => this.paint(), { once: true });
      return;
    }
    const rect = imageRect(win, img, this.draft);
    if (!rect) return;
    Object.assign(ghost.style, {
      left: `${win.offsetLeft + rect.left}px`,
      top: `${win.offsetTop + rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
  }

  /**
   * The sheet's listeners, once per window (delegated, so they survive the
   * re-renders): drag to move, the wheel to zoom, a double-click to reset.
   */
  bind(element) {
    const area = ".mh-pf-tools.mh-pf-framing";
    element.addEventListener("pointerdown", event => {
      if (!this.draft || event.button !== 0) return;
      const tools = event.target.closest?.(area);
      if (!tools || event.target.closest("button")) return;
      const root = this.getRoot();
      const win = root?.querySelector(".mh-pf-window");
      const img = win?.querySelector(".mh-pf-img");
      const rect = win && img ? imageRect(win, img, this.draft) : null;
      if (!rect) return;
      event.preventDefault();
      // Client px → layout px (the UI scale, the large card).
      const scale = win.getBoundingClientRect().width / win.offsetWidth || 1;
      this.#drag = { startX: event.clientX, startY: event.clientY, from: { ...this.draft }, rect, scale };
      tools.classList.add("mh-pf-dragging");
      const move = ev => this.#onDrag(ev);
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        this.#drag = null;
        this.getRoot()?.querySelector(".mh-pf-tools")?.classList.remove("mh-pf-dragging");
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    });
    element.addEventListener("wheel", event => {
      if (!this.draft || !event.target.closest?.(area)) return;
      event.preventDefault();
      event.stopPropagation();
      this.zoom(event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP);
    }, { passive: false });
    element.addEventListener("dblclick", event => {
      if (!this.draft || !event.target.closest?.(area) || event.target.closest("button")) return;
      event.preventDefault();
      this.reset();
    });
  }

  /** Moving the image by (dx, dy) moves the focal point by dx / (W − width) of the image. */
  #onDrag(event) {
    const drag = this.#drag;
    if (!drag || !this.draft) return;
    const { rect, from, scale } = drag;
    const dx = (event.clientX - drag.startX) / scale;
    const dy = (event.clientY - drag.startY) / scale;
    // The size may have changed with the zoom since the drag began.
    const width = rect.width * (this.draft.z / from.z);
    const height = rect.height * (this.draft.z / from.z);
    const spanX = rect.W - width;
    const spanY = rect.H - height;
    if (Math.abs(spanX) > 0.5) this.draft.x = round(clamp(from.x + (dx * 100) / spanX, 0, 100), 2);
    if (Math.abs(spanY) > 0.5) this.draft.y = round(clamp(from.y + (dy * 100) / spanY, 0, 100), 2);
    this.paint();
  }

  /** The sheet closed. */
  destroy() {
    this.#end();
  }
}
