// token-maker.js — the pop-out token maker, in its own window
// (docs/portrait-framing-plan.md § 3).
//
// The maker (TokenMaker, in the TokenMakerApp popup) shows the whole source
// image with a solid circle (the token's edge; the output is the square
// around it, its corners transparent) and a dashed circle with 80% of its
// diameter (the crop circle). Inside the dashed circle the image always
// shows; between the circles the Reveal and Hide brushes paint which parts of
// the art break out of the frame. The view pans and zooms.
//
// The box is kept in % of the image ({ x, y } its centre in % of the image's
// width / height, `size` its side in % of the image's width), so it stays on
// the same part of the image whatever the view. The paint is a 512 × 512
// mask in token space: it moves and scales with the box.
//
// The portrait tools' Token button opens it (TokenMakerApp.open; NPC card,
// PC card sheet). It was in place on the portrait first (phase 2), where it
// clashed with clicks on the rest of the sheet (user, 2026-11-29).
//
// Saving (GM, or users allowed to upload files) draws the token off-screen at
// 512 × 512 from the full-resolution image, uploads it with its mask to
// worlds/<world>/mist-hud/tokens/, keeps the settings in the actor flag
// `mist-hud.token-maker` { src, box, mask, ring, fit } and sets the token
// image (the prototype token and every linked token, or an unlinked token's
// own token; the rule of the NPC card's alias).
//
// Rings (plan § 4): each game may have a ring file, ui/token-rings/<key>.webp,
// and an optional <key>-back.webp under the image. They are offered only when
// the ring file loads (like the Hero Shot masks); the Ring toggle bakes the
// game's ring into the token (none by default, so the webp keeps its alpha for
// other rings).

import { FLAG_KEYS, MODULE_ID, getActiveSystem } from "./constants.js";
import { canUploadImages, ensureFolder } from "./portrait-frame.js";
import { coreRingBand } from "./foundry-ring.js";

const L = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

/** The output token, and the painted mask, in px. */
export const TOKEN_SIZE = 512;
/**
 * The crop circle's diameter, as a part of the token's. A ring's inner edge
 * is this circle (plan § 4: 820 px of a 1024 canvas). The output, the paint
 * clip and the overlay all read it from here.
 */
export const CROP = 0.8;
/** The ring files, one per game (plan § 4), all optional. */
const RING_DIR = `modules/${MODULE_ID}/ui/token-rings`;
const RING_KEYS = { "city-of-mist": "com", otherscape: "os", legend: "litm" };
/** Fit to grid: the crop circle fills the grid square (1 / CROP). */
export const FIT_SCALE = 1.25;

/** The brush radius, in token px (of 512). */
const BRUSH_MIN = 6;
const BRUSH_MAX = 160;
const BRUSH_DEFAULT = 32;
export const BRUSH_STEP = 1.25;
/** The box's side, in % of the image's width. */
const SIZE_MIN = 5;
const SIZE_MAX = 400;
/** One wheel notch (box size or brush size). */
const WHEEL_STEP = 1.06;
/** Undo steps kept (each a 1 MB snapshot of the mask). */
const UNDO_STEPS = 10;
/** The token's webp quality; the mask is lossless. */
const TOKEN_QUALITY = 0.92;
/**
 * The paint reaches this many token px inside the crop circle, so the
 * circle's and the pop-out's anti-aliased edges overlap (no seam). Inside
 * the circle the image shows anyway.
 */
const SEAM = 2;

/** On screen: outside the token the image is darkened by this. */
const OUTSIDE_DARK = 0.55;
/** The view: at zoom 1 the whole image fits the stage, at this part of its size (room for the circles). */
const VIEW_MARGIN = 0.9;
const VIEW_MIN = 0.25;
const VIEW_MAX = 8;
/** One zoom button press, one Ctrl+wheel notch. */
const VIEW_STEP = 1.25;
const VIEW_WHEEL = 1.1;
/** The resize handle on the solid circle (layout px), on its right. */
const HANDLE_R = 6;
const HANDLE_ANGLE = 0;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, digits) => Number(v.toFixed(digits));
const TAU = Math.PI * 2;

// ── The flag, permissions, files ─────────────────────────────────────────────

/** The stored token-maker settings (may be empty). */
export function tokenMakerFlag(actor) {
  return actor?.getFlag?.(MODULE_ID, FLAG_KEYS.TOKEN_MAKER) ?? {};
}

/** Making a token saves files: Foundry's file-upload permission (the GM by default). */
export function canMakeTokens() {
  return canUploadImages();
}

/** Where tokens and their masks go. */
export function tokenFolder() {
  return `worlds/${game.world.id}/${MODULE_ID}/tokens`;
}

/**
 * The files' base name: the actor's id, plus the token's for an unlinked
 * token's actor (it shares its id with the world actor and its other tokens).
 */
function fileBase(actor) {
  return actor.token ? `${actor.id}-${actor.token.id}` : actor.id;
}

function newCanvas(size) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  return canvas;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => (img.naturalWidth ? resolve(img) : reject(new Error(`empty image ${src}`)));
    img.onerror = () => reject(new Error(`can't load ${src}`));
    img.src = src;
  });
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(out => (out ? resolve(out) : reject(new Error(`${type} encoding failed`))), type, quality);
  });
}

// ── Rings ────────────────────────────────────────────────────────────────────

/** The active game's ring key ("com", "os", "litm"), or "" for another game. */
export function ringKey() {
  let sys;
  try { sys = getActiveSystem(); } catch { sys = null; }
  return RING_KEYS[sys] ?? "";
}

/** The ring file of a game (and its back). */
export function ringFile(key, back = false) {
  return `${RING_DIR}/${key}${back ? "-back" : ""}.webp`;
}

/** key → Promise<{ ring, back } | null>: the ring's images, once they are known to load (checked once per key). */
const ringChecks = new Map();

/**
 * A game's ring: its image and, if that file loads too, its back. Null when
 * the ring file doesn't load (none supplied for this game): no ring offered.
 */
export function loadRing(key) {
  if (!key) return Promise.resolve(null);
  if (!ringChecks.has(key)) {
    ringChecks.set(key, (async () => {
      let ring;
      try {
        ring = await loadImage(ringFile(key));
      } catch {
        return null;
      }
      const back = await loadImage(ringFile(key, true)).catch(() => null);
      return { ring, back };
    })());
  }
  return ringChecks.get(key);
}

/** The saved grayscale mask back into a mask canvas (white = painted → alpha). */
async function loadMask(mask, src) {
  const img = await loadImage(src);
  const tmp = newCanvas(TOKEN_SIZE);
  const t = tmp.getContext("2d", { willReadFrequently: true });
  t.drawImage(img, 0, 0, TOKEN_SIZE, TOKEN_SIZE);
  const data = t.getImageData(0, 0, TOKEN_SIZE, TOKEN_SIZE);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    px[i + 3] = px[i];
    px[i] = px[i + 1] = px[i + 2] = 255;
  }
  mask.getContext("2d").putImageData(data, 0, 0);
}

/** A box from the flag, checked. */
function cleanBox(box) {
  const num = (v, d) => (Number.isFinite(+v) ? +v : d);
  return {
    x: clamp(num(box?.x, 50), 0, 100),
    y: clamp(num(box?.y, 50), 0, 100),
    size: clamp(num(box?.size, 60), SIZE_MIN, SIZE_MAX),
  };
}

/** The box in image px: its centre and the outer radius. */
function boxPx(box, nw, nh) {
  const side = (box.size / 100) * nw;
  return { cx: (box.x / 100) * nw, cy: (box.y / 100) * nh, R: side / 2 };
}

/** The ring between the circles, as a path to clip to (even-odd). */
function ringPath(ctx, cx, cy, R, r) {
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, TAU);
  ctx.moveTo(cx + r, cy);
  ctx.arc(cx, cy, r, 0, TAU);
}

// ── The output ───────────────────────────────────────────────────────────────

/**
 * The token, 512 × 512, from the full-resolution image (plan § 3.2): the
 * ring's back, the image clipped to the crop circle, the ring, then the
 * pop-out (the image through the painted mask) on top, so the painted parts
 * cover the ring. With no ring, just the circle and the pop-out on
 * transparency. The ring layers stay inside the token's circle.
 * @param {{ ring: HTMLImageElement, back: HTMLImageElement|null }|null} ring
 */
function renderToken(image, box, mask, ring = null) {
  const S = TOKEN_SIZE;
  const { cx, cy, R } = boxPx(box, image.naturalWidth, image.naturalHeight);
  const k = S / (2 * R);
  const drawImage = ctx => {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.setTransform(k, 0, 0, k, -(cx - R) * k, -(cy - R) * k);
    ctx.drawImage(image, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };
  const out = newCanvas(S);
  const o = out.getContext("2d");
  o.imageSmoothingEnabled = true;
  o.imageSmoothingQuality = "high";
  const ringLayer = img => {
    if (!img) return;
    o.save();
    o.beginPath();
    o.arc(S / 2, S / 2, S / 2, 0, TAU);
    o.clip();
    o.drawImage(img, 0, 0, S, S);
    o.restore();
  };
  ringLayer(ring?.back);
  o.save();
  o.beginPath();
  o.arc(S / 2, S / 2, (S / 2) * CROP, 0, TAU);
  o.clip();
  drawImage(o);
  o.restore();
  ringLayer(ring?.ring);
  const pop = newCanvas(S);
  const p = pop.getContext("2d");
  drawImage(p);
  p.globalCompositeOperation = "destination-in";
  p.drawImage(mask, 0, 0);
  o.drawImage(pop, 0, 0);
  return out;
}

/**
 * The token drawn `scale` times smaller about its centre (Foundry's dynamic
 * ring: the crop circle lands on the ring's inner edge).
 */
function shrinkToken(token, scale) {
  if (!(scale > 0 && scale < 1)) return token;
  const S = TOKEN_SIZE;
  const out = newCanvas(S);
  const o = out.getContext("2d");
  o.imageSmoothingEnabled = true;
  o.imageSmoothingQuality = "high";
  const side = S * scale;
  o.drawImage(token, (S - side) / 2, (S - side) / 2, side, side);
  return out;
}

/** The mask as a grayscale image (white = painted). */
function renderMask(mask) {
  const out = newCanvas(TOKEN_SIZE);
  const o = out.getContext("2d");
  o.fillStyle = "#000";
  o.fillRect(0, 0, TOKEN_SIZE, TOKEN_SIZE);
  o.drawImage(mask, 0, 0);
  return out;
}

/**
 * Set the token image (the rule of the NPC card's alias): an unlinked
 * token's actor sets its own token; otherwise the prototype token (in the
 * same update as `extra`), then every linked token on the scenes. Fit to
 * grid sets the texture scale too. `coreBand`: the token was drawn for
 * Foundry's dynamic ring (foundry-ring.js), so the ring keeps its own size
 * and Fit puts its outer edge on the grid's.
 */
async function setTokenImage(actor, src, fit, extra = {}, { coreBand = null } = {}) {
  // Fit to grid: the crop circle fills the grid square; with Foundry's ring
  // on (and the token drawn for it, `coreBand`), the ring's outer edge meets
  // the grid's.
  const ringFit = coreBand ? round(1 / coreBand.outer, 3) : FIT_SCALE;
  const path = p => String(p ?? "").split("?")[0];
  const dataFor = doc => {
    const data = { "texture.src": src };
    // The token is drawn for the ring at its own size.
    if (coreBand) data["ring.subject.scale"] = 1;
    // A ring subject texture on the old token image (Foundry draws it instead
    // of texture.src while the ring is on): it follows the new version.
    // (The stored value: the prepared one falls back to texture.src.)
    const subjectTexture = (doc?._source ?? doc)?.ring?.subject?.texture;
    if (subjectTexture && (path(subjectTexture) === path(src) || subjectTexture === doc.texture?.src)) {
      data["ring.subject.texture"] = src;
    }
    if (fit) {
      const scale = coreBand && doc?.ring?.enabled ? ringFit : FIT_SCALE;
      Object.assign(data, { "texture.scaleX": scale, "texture.scaleY": scale });
    }
    return data;
  };
  if (actor.token) {
    if (Object.keys(extra).length) await actor.update(extra);
    await actor.token.update(dataFor(actor.token));
    return;
  }
  const proto = Object.fromEntries(Object.entries(dataFor(actor.prototypeToken)).map(([k, v]) => [`prototypeToken.${k}`, v]));
  await actor.update({ ...extra, ...proto });
  let tokens = [];
  try {
    tokens = actor.getDependentTokens?.({ linked: true }) ?? actor.getLinkedTokens?.() ?? [];
  } catch {
    tokens = actor.getLinkedTokens?.() ?? [];
  }
  for (const token of tokens) {
    const doc = token?.document ?? token;
    if (doc?.actorLink && doc.isOwner) await doc.update(dataFor(doc));
  }
}

// ── The editor ───────────────────────────────────────────────────────────────

/** The checker the ring shows where nothing is painted (= transparent in the token, the frame's space). */
let checker = null;
function checkerPattern(ctx) {
  if (!checker) {
    checker = newCanvas(12);
    const c = checker.getContext("2d");
    c.fillStyle = "#8d8d92";
    c.fillRect(0, 0, 12, 12);
    c.fillStyle = "#64646a";
    c.fillRect(0, 0, 6, 6);
    c.fillRect(6, 6, 6, 6);
  }
  return ctx.createPattern(checker, "repeat");
}

/**
 * A new box: the part of the image a square window with the portrait's
 * framing shows (what the portrait looks at), centred, 75% of its side.
 */
function defaultBox(image, frame) {
  const nw = image.naturalWidth;
  const nh = image.naturalHeight;
  const x = Number.isFinite(+frame?.x) ? +frame.x : 50;
  const y = Number.isFinite(+frame?.y) ? +frame.y : 50;
  const z = Number.isFinite(+frame?.z) && +frame.z > 0 ? +frame.z : 1;
  // A 1 × 1 window: the image at cover size times the zoom, its X%/Y% point on the window's.
  const cover = Math.max(1 / nw, 1 / nh);
  const width = nw * cover * z;
  const height = nh * cover * z;
  const left = (x / 100) * (1 - width);
  const top = (y / 100) * (1 - height);
  return cleanBox({
    x: ((0.5 - left) / width) * 100,
    y: ((0.5 - top) / height) * 100,
    size: (0.75 / width) * 100,
  });
}

/**
 * The token maker's editor (plan § 3.1), in the popup's stage: the draft
 * (box, paint, tool, undo, ring) and the view of the image (pan, zoom) live
 * here; the popup (TokenMakerApp) renders the tools from `toolsContext()`
 * and calls `paint()` after each render and resize.
 */
export class TokenMaker {
  /**
   * @param {object} options
   * @param {() => Actor} options.actor
   * @param {() => HTMLElement|null} options.root   The popup's element (holds .mh-tm-stage and .mh-tm-tools)
   * @param {() => boolean} options.isActive        The popup is the active window (Esc, Ctrl+Z)
   * @param {() => Promise} options.close           Close the popup (saved, cancelled)
   */
  constructor({ actor, root, isActive, close }) {
    this.getActor = actor;
    this.getRoot = root;
    this.isActive = isActive;
    this.closeRoot = close;
  }

  /**
   * { src, image, box, mask, fit, tool, brush, undo, ringKey, rings, ring }
   * once started, else null. `rings` is the game's ring images (null: no
   * ring file for this game), `ring` the flag's value: `ringKey` when the
   * Ring toggle is on, else "".
   */
  draft = null;
  /** The view: the zoom relative to "the whole image fits", and the pan (stage px from centred). */
  view = { z: 1, x: 0, y: 0 };
  #drag = null;
  /** The pointer, in the stage's layout px (the brush cursor), or null. */
  #pointer = null;
  #onKey = null;
  #frame = 0;
  /** Off-screen layers of the on-screen view, reused. */
  #comp = null;
  #ring = null;
  #saving = false;

  get active() {
    return !!this.draft;
  }

  /** The tools' state (templates/token-maker.hbs, `token`). */
  toolsContext() {
    const d = this.draft;
    if (!d) return null;
    const hasRing = !!d.rings;
    return {
      tool: d.tool,
      fit: d.fit,
      canUndo: d.undo.length > 0,
      hasRing,
      ring: hasRing && !!d.ring,
      ringHint: hasRing
        ? L("MistHUD.portrait.tokenRing")
        : L("MistHUD.portrait.tokenNoRing", { file: d.ringKey ? ringFile(d.ringKey) : RING_DIR }),
    };
  }

  /**
   * Load `src`, with the saved box and paint when they belong to it; a new
   * box starts on what the portrait shows (`frame`, its framing).
   * @returns {Promise<boolean>} whether the image loaded
   */
  async start(src, frame = null) {
    if (!src) return false;
    if (this.draft) return true;
    const actor = this.getActor();
    let image;
    try {
      image = await loadImage(src);
    } catch (err) {
      console.warn(`${MODULE_ID} | token maker: can't load ${src}`, err);
      ui.notifications.warn(L("MistHUD.portrait.tokenBadImage"));
      return false;
    }
    const flag = tokenMakerFlag(actor);
    const same = flag.src === src && flag.box;
    const mask = newCanvas(TOKEN_SIZE);
    if (same && flag.mask) {
      try {
        await loadMask(mask, flag.mask);
      } catch (err) {
        console.warn(`${MODULE_ID} | token maker: can't load the mask ${flag.mask}`, err);
      }
    }
    // The game's ring, only when its file loads; on again if the last save had it.
    const key = ringKey();
    const rings = await loadRing(key);
    if (this.draft) return true;
    this.draft = {
      src,
      image,
      box: same ? cleanBox(flag.box) : defaultBox(image, frame),
      mask,
      fit: flag.fit ?? true,
      tool: "move",
      brush: BRUSH_DEFAULT,
      undo: [],
      ringKey: key,
      rings,
      ring: rings && flag.ring === key ? key : "",
    };
    this.view = { z: 1, x: 0, y: 0 };
    this.#listenKeys();
    return true;
  }

  /** ✕ Cancel / Esc: the popup closes, nothing saved. */
  cancel() {
    if (!this.draft) return;
    this.#end();
    return this.closeRoot();
  }

  /** Move area / Reveal / Hide. */
  setTool(tool) {
    if (!this.draft || !["move", "reveal", "hide"].includes(tool)) return;
    this.draft.tool = tool;
    this.#syncTools();
    this.paint();
  }

  /** Brush size − / + (one step, or a wheel notch). */
  brushSize(factor) {
    if (!this.draft) return;
    this.draft.brush = round(clamp(this.draft.brush * factor, BRUSH_MIN, BRUSH_MAX), 2);
    this.paint();
  }

  /** Fit to grid on / off. */
  toggleFit() {
    if (!this.draft) return;
    this.draft.fit = !this.draft.fit;
    this.#syncTools();
  }

  /** Ring on / off (the game's ring; only when its file loads). */
  toggleRing() {
    const d = this.draft;
    if (!d?.rings) return;
    d.ring = d.ring ? "" : d.ringKey;
    this.#syncTools();
    this.paint();
  }

  /** Undo (Ctrl+Z): the paint before the last stroke or Clear. */
  undo() {
    const d = this.draft;
    const snap = d?.undo.pop();
    if (!snap) return;
    d.mask.getContext("2d").putImageData(snap, 0, 0);
    this.#syncTools();
    this.paint();
  }

  /** Clear: no paint (undoable). */
  clear() {
    const d = this.draft;
    if (!d) return;
    this.#pushUndo();
    d.mask.getContext("2d").clearRect(0, 0, TOKEN_SIZE, TOKEN_SIZE);
    this.#syncTools();
    this.paint();
  }

  /**
   * The view's zoom × factor, about a stage point (layout px; default the
   * token's centre, so the token stays put).
   */
  zoomView(factor, at = null) {
    const g = this.#geometry();
    if (!g) return;
    const z = round(clamp(this.view.z * factor, VIEW_MIN, VIEW_MAX), 4);
    const f = z / this.view.z;
    if (f === 1) return;
    const p = at ?? { x: g.cx, y: g.cy };
    // The image's centre moves away from (or towards) p by f.
    const cx = g.W / 2 + this.view.x;
    const cy = g.H / 2 + this.view.y;
    this.view = { z, x: p.x + (cx - p.x) * f - g.W / 2, y: p.y + (cy - p.y) * f - g.H / 2 };
    this.paint();
  }

  /** The whole image in view again. */
  fitView() {
    this.view = { z: 1, x: 0, y: 0 };
    this.paint();
  }

  /**
   * ✓ Save: the token and its mask to the world's tokens folder, the
   * settings to the flag, the image to the tokens; then the popup closes.
   */
  async save() {
    const d = this.draft;
    if (!d || this.#saving) return;
    const actor = this.getActor();
    if (!actor?.isOwner) return;
    if (!canMakeTokens()) {
      ui.notifications.warn(L("MistHUD.portrait.tokenNoUpload"));
      return;
    }
    this.#saving = true;
    this.#busy(true);
    try {
      let tokenBlob;
      let maskBlob;
      // Foundry's dynamic ring on the token (and no baked ring): the token is
      // drawn smaller, so the ring lies in the frame band (foundry-ring.js).
      const doc = actor.token ?? actor.prototypeToken;
      const coreBand = !d.ring && doc?.ring?.enabled
        ? await coreRingBand(Math.min(doc.width ?? 1, doc.height ?? 1) || 1)
        : null;
      try {
        const ring = d.ring ? d.rings : null;
        let token = renderToken(d.image, d.box, d.mask, ring);
        if (coreBand) token = shrinkToken(token, clamp(coreBand.inner / CROP, 0.5, 1));
        tokenBlob = await toBlob(token, "image/webp", TOKEN_QUALITY);
        maskBlob = await toBlob(renderMask(d.mask), "image/webp", 1);
      } catch (err) {
        // A tainted canvas (an image from another site without CORS).
        console.warn(`${MODULE_ID} | token maker: can't draw the token`, err);
        ui.notifications.warn(L("MistHUD.portrait.tokenBadImage"));
        return;
      }
      const folder = tokenFolder();
      await ensureFolder(folder);
      const FP = foundry.applications.apps.FilePicker.implementation;
      const base = fileBase(actor);
      const upload = (blob, name) =>
        FP.upload("data", folder, new File([blob], name, { type: "image/webp" }), {}, { notify: false });
      const tokenRes = await upload(tokenBlob, `${base}.webp`);
      const maskRes = await upload(maskBlob, `${base}-mask.webp`);
      if (!tokenRes?.path || !maskRes?.path) {
        ui.notifications.error(L("MistHUD.portrait.tokenFailed"));
        return;
      }
      // Same file names on each save: the version beats the browser's cache.
      const v = Date.now();
      const flag = {
        src: d.src,
        box: { x: round(d.box.x, 3), y: round(d.box.y, 3), size: round(d.box.size, 3) },
        mask: `${maskRes.path}?v=${v}`,
        ring: d.ring && d.rings ? d.ring : "",
        fit: d.fit,
      };
      await setTokenImage(actor, `${tokenRes.path}?v=${v}`, flag.fit, {
        [`flags.${MODULE_ID}.${FLAG_KEYS.TOKEN_MAKER}`]: flag,
      }, { coreBand });
      ui.notifications.info(L("MistHUD.portrait.tokenSaved", { name: actor.name }));
      this.#end();
      await this.closeRoot();
    } catch (err) {
      console.error(`${MODULE_ID} | token maker: save failed`, err);
      ui.notifications.error(L("MistHUD.portrait.tokenFailed"));
    } finally {
      this.#saving = false;
      this.#busy(false);
    }
  }

  /** The popup closed. */
  destroy() {
    this.#end();
  }

  #end() {
    this.draft = null;
    this.#drag = null;
    this.#pointer = null;
    if (this.#onKey) window.removeEventListener("keydown", this.#onKey, true);
    this.#onKey = null;
    if (this.#frame) cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }

  #busy(on) {
    this.getRoot()?.querySelector(".mh-tm-tools")?.classList.toggle("mh-pf-busy", on);
  }

  /** Esc cancels, Ctrl+Z undoes, while the popup is the active window (before Foundry's own). */
  #listenKeys() {
    if (this.#onKey) return;
    this.#onKey = event => {
      if (!this.draft || !this.isActive()) return;
      const editable = event.target?.closest?.("input, textarea, [contenteditable], prose-mirror");
      if (event.key === "Escape" && !editable) {
        event.preventDefault();
        event.stopImmediatePropagation();
        void this.cancel();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z" && !editable) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.undo();
      }
    };
    window.addEventListener("keydown", this.#onKey, true);
  }

  #pushUndo() {
    const d = this.draft;
    d.undo.push(d.mask.getContext("2d").getImageData(0, 0, TOKEN_SIZE, TOKEN_SIZE));
    if (d.undo.length > UNDO_STEPS) d.undo.shift();
  }

  /** The tools' pressed / enabled state, without a re-render. */
  #syncTools() {
    const root = this.getRoot();
    const d = this.draft;
    if (!root || !d) return;
    const area = root.querySelector(".mh-tm-area");
    if (area) area.dataset.tool = d.tool;
    const tools = root.querySelector(".mh-tm-tools");
    if (!tools) return;
    for (const btn of tools.querySelectorAll("[data-action='tokenTool']")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.tool === d.tool));
    }
    tools.querySelector("[data-action='tokenFit']")?.setAttribute("aria-pressed", String(d.fit));
    tools.querySelector("[data-action='tokenRing']:not([aria-disabled])")?.setAttribute("aria-pressed", String(!!d.ring));
    const undo = tools.querySelector("[data-action='tokenUndo']");
    if (undo) {
      undo.classList.toggle("mh-pf-off", !d.undo.length);
      undo.toggleAttribute("aria-disabled", !d.undo.length);
    }
  }

  /** Where everything lies, in the stage's layout px. */
  #geometry() {
    const d = this.draft;
    const stage = this.getRoot()?.querySelector(".mh-tm-stage");
    if (!d || !stage) return null;
    const W = stage.clientWidth;
    const H = stage.clientHeight;
    const nw = d.image.naturalWidth;
    const nh = d.image.naturalHeight;
    if (!W || !H || !nw || !nh) return null;
    // Zoom 1: the whole image fits the stage, with a margin for the circles.
    const k = Math.min(W / nw, H / nh) * VIEW_MARGIN * this.view.z;
    const iw = nw * k;
    const ih = nh * k;
    const ix = W / 2 + this.view.x - iw / 2;
    const iy = H / 2 + this.view.y - ih / 2;
    const b = boxPx(d.box, nw, nh);
    const bounds = stage.getBoundingClientRect();
    return {
      stage,
      W,
      H,
      k,
      nw,
      nh,
      // Client px per layout px (the UI scale).
      scale: bounds.width / stage.offsetWidth || 1,
      bounds,
      image: { x: ix, y: iy, w: iw, h: ih },
      cx: ix + b.cx * k,
      cy: iy + b.cy * k,
      R: b.R * k,
    };
  }

  /** A pointer event in the stage's layout px. */
  #toLayout(event, g) {
    return {
      x: (event.clientX - g.bounds.left) / g.scale,
      y: (event.clientY - g.bounds.top) / g.scale,
    };
  }

  /** A layout point in token px (0–512 across the box). */
  #toToken(p, g) {
    const k = TOKEN_SIZE / (2 * g.R);
    return { x: (p.x - (g.cx - g.R)) * k, y: (p.y - (g.cy - g.R)) * k };
  }

  /** Repaint on the next frame (pointer moves). */
  #schedule() {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.paint();
    });
  }

  /**
   * Draw the editor on the stage's canvas: the whole image, darkened
   * outside the token. Inside the dashed circle the image at full opacity:
   * the crop. Between the circles the space is kept for the frame: an empty
   * checker (with the ring, when on), only the painted parts showing the
   * image. Then the circles, the resize handle and the brush cursor.
   */
  paint() {
    const root = this.getRoot();
    const stage = root?.querySelector(".mh-tm-stage");
    if (!this.draft || !stage) return;
    const g = this.#geometry();
    if (!g) return;
    let canvas = stage.querySelector(":scope > .mh-tm-canvas");
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.className = "mh-tm-canvas";
      canvas.setAttribute("aria-hidden", "true");
      stage.prepend(canvas);
    }
    this.#syncTools();

    const s = g.scale * (window.devicePixelRatio || 1);
    const pw = Math.max(1, Math.round(g.W * s));
    const ph = Math.max(1, Math.round(g.H * s));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const layer = existing => {
      const c = existing ?? document.createElement("canvas");
      if (c.width !== pw || c.height !== ph) {
        c.width = pw;
        c.height = ph;
      }
      const ctx = c.getContext("2d");
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, pw, ph);
      ctx.setTransform(s, 0, 0, s, 0, 0);
      return [c, ctx];
    };
    const { image, mask } = this.draft;
    const rings = this.draft.ring ? this.draft.rings : null;
    const { cx, cy, R } = g;
    const r = R * CROP;
    // A ring layer over the token's square, inside its circle.
    const ringLayer = (ctx, img) => {
      if (!img) return;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, TAU);
      ctx.clip();
      ctx.drawImage(img, cx - R, cy - R, 2 * R, 2 * R);
      ctx.restore();
    };

    // The image (over the ring's back), darkened outside the token.
    const [comp, c] = layer(this.#comp);
    this.#comp = comp;
    c.imageSmoothingQuality = "high";
    ringLayer(c, rings?.back);
    c.drawImage(image, g.image.x, g.image.y, g.image.w, g.image.h);
    c.save();
    c.beginPath();
    c.rect(g.image.x, g.image.y, g.image.w, g.image.h);
    c.moveTo(cx + R, cy);
    c.arc(cx, cy, R, 0, TAU);
    c.clip("evenodd");
    c.fillStyle = `rgba(0, 0, 0, ${OUTSIDE_DARK})`;
    c.fillRect(g.image.x, g.image.y, g.image.w, g.image.h);
    c.restore();

    // The band between the circles: an empty checker (the frame's space),
    // the ring's back and the ring over it (live, as baked), then the paint
    // cut out of it all, so the painted parts cover the ring.
    const [ring, rc] = layer(this.#ring);
    this.#ring = ring;
    rc.imageSmoothingQuality = "high";
    rc.save();
    ringPath(rc, cx, cy, R, r);
    rc.clip("evenodd");
    rc.fillStyle = checkerPattern(rc);
    rc.fillRect(cx - R, cy - R, 2 * R, 2 * R);
    ringLayer(rc, rings?.back);
    rc.restore();
    ringLayer(rc, rings?.ring);
    rc.save();
    rc.globalCompositeOperation = "destination-out";
    rc.drawImage(mask, cx - R, cy - R, 2 * R, 2 * R);
    rc.restore();
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(ring, 0, 0);
    c.restore();

    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.drawImage(comp, 0, 0);
    ctx.setTransform(s, 0, 0, s, 0, 0);

    // The circles: the token's edge (solid) and the crop circle (dashed).
    const line = (radius, width, dash) => {
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, TAU);
      ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
      ctx.lineWidth = width + 2;
      ctx.stroke();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = width;
      ctx.stroke();
    };
    line(R, 2, []);
    line(r, 1.5, [6, 5]);
    ctx.setLineDash([]);
    // The resize handle.
    const hx = cx + R * Math.cos(HANDLE_ANGLE);
    const hy = cy + R * Math.sin(HANDLE_ANGLE);
    ctx.beginPath();
    ctx.arc(hx, hy, HANDLE_R, 0, TAU);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.strokeStyle = "rgba(0, 0, 0, 0.6)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // The brush cursor.
    if (this.draft.tool !== "move" && this.#pointer) {
      const br = (this.draft.brush * 2 * R) / TOKEN_SIZE;
      ctx.beginPath();
      ctx.arc(this.#pointer.x, this.#pointer.y, br, 0, TAU);
      ctx.strokeStyle = "rgba(0, 0, 0, 0.7)";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = this.draft.tool === "hide" ? "#ffb3b3" : "#fff";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  /** Paint one stroke segment on the mask (token px), clipped to the ring. */
  #stroke(from, to) {
    const d = this.draft;
    const m = d.mask.getContext("2d");
    const half = TOKEN_SIZE / 2;
    m.save();
    ringPath(m, half, half, half, half * CROP - SEAM);
    m.clip("evenodd");
    m.globalCompositeOperation = d.tool === "hide" ? "destination-out" : "source-over";
    m.strokeStyle = m.fillStyle = "#fff";
    m.lineCap = m.lineJoin = "round";
    m.lineWidth = d.brush * 2;
    m.beginPath();
    m.moveTo(from.x, from.y);
    m.lineTo(to.x, to.y);
    m.stroke();
    m.beginPath();
    m.arc(to.x, to.y, d.brush, 0, TAU);
    m.fill();
    m.restore();
  }

  /**
   * The popup's listeners, once (delegated, so they survive the re-renders):
   * in Move, drag the circles (or the handle) and drag outside them to pan;
   * with a brush, paint; the middle button always pans. The wheel resizes
   * the box (Move) or the brush; Ctrl+wheel zooms the view.
   */
  bind(element) {
    const area = ".mh-tm-area";
    element.addEventListener("pointerdown", event => {
      if (!this.draft || this.#saving || (event.button !== 0 && event.button !== 1)) return;
      const target = event.target.closest?.(area);
      if (!target) return;
      const g = this.#geometry();
      if (!g) return;
      event.preventDefault();
      const p = this.#toLayout(event, g);
      const d = this.draft;
      const hx = g.cx + g.R * Math.cos(HANDLE_ANGLE);
      const hy = g.cy + g.R * Math.sin(HANDLE_ANGLE);
      const inside = Math.hypot(p.x - g.cx, p.y - g.cy) <= g.R;
      if (event.button === 1 || (d.tool === "move" && !inside && Math.hypot(p.x - hx, p.y - hy) > HANDLE_R + 5)) {
        this.#drag = { kind: "pan", start: { x: event.clientX, y: event.clientY }, from: { ...this.view }, scale: g.scale };
        target.classList.add("mh-tm-panning");
      } else if (Math.hypot(p.x - hx, p.y - hy) <= HANDLE_R + 5) {
        this.#drag = { kind: "resize" };
      } else if (d.tool === "move") {
        this.#drag = { kind: "move", start: p, from: { ...d.box } };
      } else {
        this.#pushUndo();
        const t = this.#toToken(p, g);
        this.#stroke(t, t);
        this.#drag = { kind: "paint", last: t };
        this.#syncTools();
      }
      target.classList.add("mh-pf-dragging");
      const move = ev => this.#onDrag(ev);
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        this.#drag = null;
        this.getRoot()?.querySelector(area)?.classList.remove("mh-pf-dragging", "mh-tm-panning");
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      this.paint();
    });
    // The middle button's autoscroll.
    element.addEventListener("mousedown", event => {
      if (event.button === 1 && event.target.closest?.(area)) event.preventDefault();
    });
    // The brush cursor follows the pointer over the stage.
    element.addEventListener("pointermove", event => {
      if (!this.draft || this.#drag) return;
      const over = !!event.target.closest?.(area);
      if (!over && !this.#pointer) return;
      const g = over ? this.#geometry() : null;
      this.#pointer = g ? this.#toLayout(event, g) : null;
      if (this.draft.tool !== "move") this.#schedule();
    });
    element.addEventListener("pointerleave", () => {
      if (!this.draft || !this.#pointer) return;
      this.#pointer = null;
      this.#schedule();
    });
    element.addEventListener("wheel", event => {
      if (!this.draft || !event.target.closest?.(area)) return;
      event.preventDefault();
      event.stopPropagation();
      const up = event.deltaY < 0;
      if (event.ctrlKey || event.metaKey) {
        const g = this.#geometry();
        if (g) this.zoomView(up ? VIEW_WHEEL : 1 / VIEW_WHEEL, this.#toLayout(event, g));
      } else if (this.draft.tool === "move") this.#resizeBy(up ? WHEEL_STEP : 1 / WHEEL_STEP);
      else this.brushSize(up ? WHEEL_STEP : 1 / WHEEL_STEP);
    }, { passive: false });
  }

  /** The box's side × factor, about its centre. */
  #resizeBy(factor) {
    const box = this.draft.box;
    box.size = round(clamp(box.size * factor, SIZE_MIN, SIZE_MAX), 3);
    this.paint();
  }

  #onDrag(event) {
    const drag = this.#drag;
    const d = this.draft;
    if (!drag || !d) return;
    if (drag.kind === "pan") {
      this.view.x = drag.from.x + (event.clientX - drag.start.x) / drag.scale;
      this.view.y = drag.from.y + (event.clientY - drag.start.y) / drag.scale;
      this.#schedule();
      return;
    }
    const g = this.#geometry();
    if (!g) return;
    const p = this.#toLayout(event, g);
    if (drag.kind === "move") {
      const dx = (p.x - drag.start.x) / g.k;
      const dy = (p.y - drag.start.y) / g.k;
      d.box.x = round(clamp(drag.from.x + (dx / g.nw) * 100, 0, 100), 3);
      d.box.y = round(clamp(drag.from.y + (dy / g.nh) * 100, 0, 100), 3);
    } else if (drag.kind === "resize") {
      const R = Math.hypot(p.x - g.cx, p.y - g.cy);
      d.box.size = round(clamp(((2 * R) / g.k / g.nw) * 100, SIZE_MIN, SIZE_MAX), 3);
    } else {
      const t = this.#toToken(p, g);
      this.#stroke(drag.last, t);
      drag.last = t;
      this.#pointer = p;
    }
    this.#schedule();
  }
}

// ── The popup ────────────────────────────────────────────────────────────────

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export const TOKEN_MAKER_TEMPLATE = `modules/${MODULE_ID}/templates/token-maker.hbs`;

/** The open token makers, one per actor (its uuid). */
const openMakers = new Map();

/**
 * The token maker's window (user, 2026-11-29: in place on the portrait,
 * token mode clashed with clicks on the rest of the sheet). The stage shows
 * the whole source image with the token circles over it; the tools are in
 * a row under it. Opened by the portrait tools' Token button (NPC card, PC
 * card sheet): `TokenMakerApp.open(actor, src, frame)`.
 */
export class TokenMakerApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["mh-token-maker"],
    window: { icon: "fa-solid fa-circle-user", resizable: true },
    position: { width: 640, height: 660 },
    actions: {
      tokenTool:   TokenMakerApp.#onTool,
      tokenBrush:  TokenMakerApp.#onBrush,
      tokenUndo:   function () { this.maker.undo(); },
      tokenClear:  function () { this.maker.clear(); },
      tokenFit:    function () { this.maker.toggleFit(); },
      tokenRing:   TokenMakerApp.#onRing,
      viewZoom:    TokenMakerApp.#onViewZoom,
      viewFit:     function () { this.maker.fitView(); },
      tokenSave:   function () { return this.maker.save(); },
      tokenCancel: function () { return this.maker.cancel(); },
    },
  };

  static PARTS = {
    body: { template: TOKEN_MAKER_TEMPLATE },
  };

  /**
   * Make token: open the actor's token maker on `src` (or bring it forward
   * when it is open on that image). GM only (file upload).
   * @param {Actor} actor
   * @param {string} src  the portrait
   * @param {{x: number, y: number, z: number}} [frame]  its framing: a new box starts on what it shows
   */
  static async open(actor, src, frame = null) {
    if (!actor?.isOwner || !src) return null;
    if (!canMakeTokens()) {
      ui.notifications.warn(L("MistHUD.portrait.tokenNoUpload"));
      return null;
    }
    const key = actor.uuid;
    const open = openMakers.get(key);
    if (open) {
      if (open.maker.draft?.src === src || open.starting) {
        if (open.rendered) open.bringToFront();
        return open;
      }
      await open.close();
    }
    const app = new TokenMakerApp({ actor, id: `mh-token-maker-${key.replaceAll(".", "-")}` });
    openMakers.set(key, app);
    app.starting = true;
    const ok = await app.maker.start(src, frame);
    app.starting = false;
    if (!ok) {
      if (openMakers.get(key) === app) openMakers.delete(key);
      return null;
    }
    await app.render({ force: true });
    return app;
  }

  constructor(options = {}) {
    super(options);
    this.actor = options.actor;
    this.maker = new TokenMaker({
      actor: () => this.actor,
      root: () => this.element ?? null,
      isActive: () => ui.activeWindow === this,
      close: () => this.close(),
    });
  }

  /** The image is loading. */
  starting = false;
  #resize = null;

  get title() {
    return L("MistHUD.portrait.tokenTitle", { name: this.actor?.name ?? "" });
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.token = this.maker.toolsContext();
    return context;
  }

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    this.maker.bind(this.element);
    this.#resize = new ResizeObserver(() => this.maker.paint());
    this.#resize.observe(this.element);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.maker.paint();
  }

  _onClose(options) {
    this.maker.destroy();
    this.#resize?.disconnect();
    this.#resize = null;
    if (openMakers.get(this.actor?.uuid) === this) openMakers.delete(this.actor.uuid);
    super._onClose(options);
  }

  static #onTool(event, target) {
    this.maker.setTool(target.dataset.tool);
  }

  static #onBrush(event, target) {
    this.maker.brushSize(Number(target.dataset.step) < 0 ? 1 / BRUSH_STEP : BRUSH_STEP);
  }

  /** The game's ring on / off (disabled without a ring file: only the tooltip). */
  static #onRing(event, target) {
    if (target.getAttribute("aria-disabled") === "true") return;
    this.maker.toggleRing();
  }

  static #onViewZoom(event, target) {
    this.maker.zoomView(Number(target.dataset.step) < 0 ? 1 / VIEW_STEP : VIEW_STEP);
  }
}
