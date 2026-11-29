// token-maker.js — the pop-out token maker, in its own window
// (docs/portrait-framing-plan.md § 3).
//
// The maker (TokenMaker, in the TokenMakerApp popup) shows the whole source
// image with a dashed crop circle and a four-line grid guide. Reveal and
// Mask paint the image outside the crop. The red mask preview is editor-only.
//
// The box is kept in % of the image ({ x, y } its centre in % of the image's
// width / height, `size` its side in % of the image's width), so it stays on
// the same part of the image whatever the view. The mask is in image space
// so brush strokes stay on the portrait details when the crop moves.
//
// The portrait tools' Token button opens it (TokenMakerApp.open; NPC card,
// PC card sheet). It was in place on the portrait first (phase 2), where it
// clashed with clicks on the rest of the sheet (user, 2026-11-29).
//
// Saving (GM, or users allowed to upload files) draws the token off-screen at
// 512 × 512 from the full-resolution image, uploads it with its mask to
// worlds/<world>/mist-hud/tokens/, keeps the settings in the actor flag
// `mist-hud.token-maker` { src, box, mask, maskSpace, fit } and sets the token
// image (the prototype token and every linked token, or an unlinked token's
// own token; the rule of the NPC card's alias).
//
// Dynamic rings are configured on Foundry's token documents.

import { FLAG_KEYS, MODULE_ID } from "./constants.js";
import { canUploadImages, ensureFolder } from "./portrait-frame.js";
import { coreRingBand } from "./foundry-ring.js";

const L = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

/** The base token export size. Pop-outs can extend beyond this square. */
export const TOKEN_SIZE = 512;
const MAX_EXPORT_SIZE = 2048;
const MASK_LONG_SIDE = 1536;
const MASK_PREVIEW_DEFAULT = 45;
/**
 * The crop circle's diameter, as a part of the token's. A ring's inner edge
 * is this circle (plan § 4: 820 px of a 1024 canvas). The output, the paint
 * clip and the overlay all read it from here.
 */
export const CROP = 0.8;
/** Fit to grid: the crop circle fills the grid square (1 / CROP). */
export const FIT_SCALE = 1.25;

/** The brush radius, in token px (of 512). */
const BRUSH_MIN = 6;
const BRUSH_MAX = 160;
const BRUSH_DEFAULT = 32;
/** The box's side, in % of the image's width. */
const SIZE_MIN = 5;
const SIZE_MAX = 400;
/** One wheel notch (box size or brush size). */
const WHEEL_STEP = 1.06;
/** Undo history limits for portrait-sized mask snapshots. */
const UNDO_STEPS = 10;
const UNDO_BYTES = 32 * 1024 * 1024;
/** The token's webp quality; the mask is lossless. */
const TOKEN_QUALITY = 0.92;
/**
 * The paint reaches this many token px inside the crop circle, so the
 * circle's and the pop-out's anti-aliased edges overlap (no seam). Inside
 * the circle the image shows anyway.
 */
const SEAM = 2;

/** The view: at zoom 1 the whole image fits the stage, at this part of its size (room for the circles). */
const VIEW_MARGIN = 0.9;
const VIEW_MIN = 0.25;
const VIEW_MAX = 8;
/** One zoom button press, one Ctrl+wheel notch. */
const VIEW_STEP = 1.25;
const VIEW_WHEEL = 1.1;
/** The resize handle on the grid guide's right edge, in layout px. */
const HANDLE_R = 6;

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

function newCanvas(width, height = width) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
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

/** Effects offered by the active Foundry ring style, as in Token Configuration. */
function ringEffects(value) {
  const config = CONFIG.Token.ring;
  return Object.entries(config.ringClass.effects).flatMap(([name, bit]) => {
    const label = config.effects[name];
    if (!label || name === "DISABLED" || name === "ENABLED") return [];
    return [{ name, label: L(label), checked: Boolean(value & bit) }];
  });
}

/** The saved mask uses alpha. Legacy grayscale files store strokes in white. */
async function loadMask(mask, src, legacyBox) {
  const img = await loadImage(src);
  const t = mask.getContext("2d", { willReadFrequently: true });
  if (!legacyBox) {
    t.drawImage(img, 0, 0, mask.width, mask.height);
    return;
  }
  // Old saves mapped their mask to the crop box. Convert once on load.
  t.fillStyle = "#000";
  t.fillRect(0, 0, mask.width, mask.height);
  const { cx, cy, R } = boxPx(legacyBox, mask.width, mask.height);
  t.drawImage(img, cx - R, cy - R, 2 * R, 2 * R);
  const data = t.getImageData(0, 0, mask.width, mask.height);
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

/** Extend the export symmetrically so the crop stays centred on the token. */
function exportRadius(mask, image, cx, cy, radius, drawingScale) {
  const { width, height } = mask;
  const pixels = mask.getContext("2d").getImageData(0, 0, width, height).data;
  let left = width, right = 0, top = height, bottom = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!pixels[(y * width + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
  }
  if (right === 0) return radius;
  const dx = image.naturalWidth / width;
  const dy = image.naturalHeight / height;
  const extent = Math.max(cx - left * dx, right * dx - cx, cy - top * dy, bottom * dy - cy);
  return Math.max(radius, extent * drawingScale);
}

/** Fit the crop to the inside of Foundry's dynamic ring. */
function ringDrawingScale(band) {
  return band ? clamp(band.inner / CROP, 0.5, 1) : 1;
}

function ringSize(doc) {
  return Math.min(doc?.width ?? 1, doc?.height ?? 1) || 1;
}

/** Foundry's mesh multiplier in Grid mode, even when the world uses Standard. */
function ringGridMultiplier(size) {
  const adjustment = CONFIG.Token.ring.ringClass.getRingDataBySize(size).subjectScaleAdjustment;
  return Number.isFinite(adjustment) && adjustment > 0 ? adjustment : 1;
}

function gridRatio({ fit, ring, coreBand, gridMultiplier }) {
  if (!ring.enabled || !coreBand) return fit ? CROP : 1;
  const sceneMultiplier = CONFIG.Token.ring.isGridFitMode ? gridMultiplier : 1;
  const standardRatio = fit ? coreBand.outer * gridMultiplier : 1;
  // The editor shows the unscaled portrait. Convert the exported grid span
  // back to portrait space using the same draw scale as the token export.
  return standardRatio / (sceneMultiplier * ringDrawingScale(coreBand));
}

// ── The output ───────────────────────────────────────────────────────────────

/** Draw the crop and painted pop-out on a transparent full-resolution export. */
function renderToken(image, box, mask, drawingScale) {
  const { cx, cy, R } = boxPx(box, image.naturalWidth, image.naturalHeight);
  const radius = exportRadius(mask, image, cx, cy, R, drawingScale);
  const expansion = radius / R;
  const S = Math.min(MAX_EXPORT_SIZE, Math.ceil(TOKEN_SIZE * expansion));
  const k = (S / (2 * radius)) * drawingScale;
  const x = S / 2 - cx * k;
  const y = S / 2 - cy * k;
  const width = image.naturalWidth * k;
  const height = image.naturalHeight * k;
  const r = R * k;
  const out = newCanvas(S);
  const o = out.getContext("2d");
  o.imageSmoothingEnabled = true;
  o.imageSmoothingQuality = "high";
  o.save();
  o.beginPath();
  o.arc(S / 2, S / 2, r * CROP, 0, TAU);
  o.clip();
  o.drawImage(image, x, y, width, height);
  o.restore();
  const pop = newCanvas(S);
  const p = pop.getContext("2d");
  p.imageSmoothingQuality = "high";
  p.drawImage(image, x, y, width, height);
  p.globalCompositeOperation = "destination-in";
  p.drawImage(mask, x, y, width, height);
  o.drawImage(pop, 0, 0);
  return { canvas: out, expansion };
}

/**
 * Set the token image (the rule of the NPC card's alias): an unlinked
 * token's actor sets its own token; otherwise the prototype token (in the
 * same update as `extra`), then every linked token on the scenes.
 * Compensate for the extra canvas around pop-outs so the grid guide still
 * matches the token on the scene.
 */
async function setTokenImage(actor, src, fit, extra, { coreBand, expansion, ringChanges, effectChanges }) {
  const ringConfig = CONFIG.Token.ring;
  const cropDiameter = CROP * ringDrawingScale(coreBand);
  const path = p => String(p ?? "").split("?")[0];
  const dataFor = async doc => {
    const data = { "texture.src": src, ...ringChanges };
    const enabled = data["ring.enabled"] ?? doc?.ring?.enabled;
    if ("ring.enabled" in data || effectChanges.size) {
      const { ENABLED, DISABLED } = ringConfig.ringClass.effects;
      let effects = doc?.ring?.effects ?? 0;
      for (const [bit, checked] of effectChanges) effects = checked ? effects | bit : effects & ~bit;
      data["ring.effects"] = (effects & ~ENABLED) | (enabled ? ENABLED : DISABLED);
    }
    // Read the stored value. Foundry's prepared value can fall back to texture.src.
    const subjectTexture = (doc?._source ?? doc)?.ring?.subject?.texture;
    const usesGeneratedArt = !subjectTexture || path(subjectTexture) === path(src)
      || path(subjectTexture) === path(doc?.texture?.src);
    if (enabled && !usesGeneratedArt) return data;
    if (subjectTexture && usesGeneratedArt) data["ring.subject.texture"] = src;

    const size = ringSize(doc);
    const band = enabled ? await coreRingBand(size) : null;
    let scale = fit ? expansion / cropDiameter : expansion;
    if (band) {
      // An explicit subject keeps the artwork and ring scaling together.
      data["ring.subject.texture"] = src;
      // Foundry divides ring diameter by this correction. Match the ring's
      // inner edge to the exported crop, including extra canvas for pop-outs.
      const correction = Math.max(0.5, expansion * band.inner / cropDiameter);
      data["ring.subject.scale"] = correction;
      // Save the same scale in both world modes. Foundry adds the Grid
      // multiplier at render time, so only Grid fills the cell with Fit on.
      scale = fit ? correction / (band.outer * ringGridMultiplier(size)) : expansion;
    }
    Object.assign(data, { "texture.scaleX": scale, "texture.scaleY": scale });
    return data;
  };
  if (actor.token) {
    if (Object.keys(extra).length) await actor.update(extra);
    await actor.token.update(await dataFor(actor.token));
    return;
  }
  const protoData = await dataFor(actor.prototypeToken);
  const proto = Object.fromEntries(Object.entries(protoData).map(([k, v]) => [`prototypeToken.${k}`, v]));
  await actor.update({ ...extra, ...proto });
  let tokens = [];
  try {
    tokens = actor.getDependentTokens?.({ linked: true }) ?? actor.getLinkedTokens?.() ?? [];
  } catch {
    tokens = actor.getLinkedTokens?.() ?? [];
  }
  for (const token of tokens) {
    const doc = token?.document ?? token;
    if (doc?.actorLink && doc.isOwner) await doc.update(await dataFor(doc));
  }
}

// ── The editor ───────────────────────────────────────────────────────────────

/** Checker behind transparent portions of the portrait preview. */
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

  /** Crop, mask, view controls and Foundry ring settings, once started. */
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
  #overlay = null;
  #saving = false;

  get active() {
    return !!this.draft;
  }

  /** The tools' state (templates/token-maker.hbs, `token`). */
  toolsContext() {
    const d = this.draft;
    if (!d) return null;
    return {
      tool: d.tool,
      brush: d.brush,
      brushMin: BRUSH_MIN,
      brushMax: BRUSH_MAX,
      maskPreview: d.maskPreview,
      zoom: Math.log2(this.view.z),
      zoomMin: Math.log2(VIEW_MIN),
      zoomMax: Math.log2(VIEW_MAX),
      zoomPercent: Math.round(this.view.z * 100),
      fit: d.fit,
      canUndo: d.undo.length > 0,
      ring: { ...d.ring, effects: ringEffects(d.ring.effects) },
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
    const maskScale = MASK_LONG_SIDE / Math.max(image.naturalWidth, image.naturalHeight);
    const mask = newCanvas(
      Math.max(1, Math.round(image.naturalWidth * maskScale)),
      Math.max(1, Math.round(image.naturalHeight * maskScale)),
    );
    mask.getContext("2d", { willReadFrequently: true });
    if (same && flag.mask) {
      try {
        await loadMask(mask, flag.mask, flag.maskSpace === "image" ? null : cleanBox(flag.box));
      } catch (err) {
        console.warn(`${MODULE_ID} | token maker: can't load the mask ${flag.mask}`, err);
      }
    }
    const doc = actor.token ?? actor.prototypeToken;
    const ring = (doc?._source ?? doc)?.ring;
    const size = ringSize(doc);
    const coreBand = await coreRingBand(size);
    if (this.draft) return true;
    this.draft = {
      src,
      image,
      box: same ? cleanBox(flag.box) : defaultBox(image, frame),
      mask,
      maskPreview: MASK_PREVIEW_DEFAULT,
      fit: flag.fit ?? true,
      tool: "move",
      brush: BRUSH_DEFAULT,
      undo: [],
      coreBand,
      gridMultiplier: coreBand ? ringGridMultiplier(size) : 1,
      ring: {
        enabled: Boolean(ring?.enabled),
        color: ring?.colors?.ring ?? "",
        effects: ring?.effects ?? 0,
      },
      ringChanges: {},
      effectChanges: new Map(),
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

  /** Set the brush radius from the slider or the wheel. */
  setBrushSize(size) {
    if (!this.draft) return;
    this.draft.brush = round(clamp(size, BRUSH_MIN, BRUSH_MAX), 2);
    const slider = this.getRoot()?.querySelector(".mh-tm-brush-slider");
    if (slider) slider.value = this.draft.brush;
    this.paint();
  }

  /** Fit to grid on / off. */
  toggleFit() {
    if (!this.draft) return;
    this.draft.fit = !this.draft.fit;
    this.#syncTools();
    this.paint();
  }

  toggleRingSettings(button) {
    const d = this.draft;
    if (!d || this.#saving) return;
    const panel = this.getRoot()?.querySelector(".mh-tm-ring-settings");
    if (!panel) return;
    panel.hidden = !panel.hidden;
    button.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden && !d.ring.enabled) {
      const enabled = panel.querySelector("[data-ring-field='ring.enabled']");
      enabled.checked = true;
      this.changeRingSetting(enabled);
    } else {
      this.paint();
    }
  }

  changeRingSetting(control) {
    const d = this.draft;
    if (!d || this.#saving) return;
    if (control.dataset.ringEffect) {
      const bit = CONFIG.Token.ring.ringClass.effects[control.dataset.ringEffect];
      if (bit) d.effectChanges.set(bit, control.checked);
      return;
    }
    const field = control.dataset.ringField;
    if (!field) return;
    let value = control.value || null;
    if (field === "ring.enabled") {
      value = control.checked;
      d.ring.enabled = value;
    }
    d.ringChanges[field] = value;
    if (field === "ring.enabled") {
      this.#syncTools();
      this.paint();
    }
  }

  /** Undo (Ctrl+Z): the paint before the last stroke or Clear. */
  undo() {
    const d = this.draft;
    if (this.#saving) return;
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
    d.mask.getContext("2d").clearRect(0, 0, d.mask.width, d.mask.height);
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
    this.#syncZoomSlider();
    this.paint();
  }

  /** The whole image in view again. */
  fitView() {
    this.view = { z: 1, x: 0, y: 0 };
    this.#syncZoomSlider();
    this.paint();
  }

  #syncZoomSlider() {
    const slider = this.getRoot()?.querySelector(".mh-tm-zoom-slider");
    if (!slider) return;
    slider.value = Math.log2(this.view.z);
    slider.setAttribute("aria-valuetext", `${Math.round(this.view.z * 100)}%`);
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
      let expansion;
      const coreBand = d.ring.enabled ? d.coreBand : null;
      try {
        const output = renderToken(d.image, d.box, d.mask, ringDrawingScale(coreBand));
        expansion = output.expansion;
        tokenBlob = await toBlob(output.canvas, "image/webp", TOKEN_QUALITY);
        maskBlob = await toBlob(d.mask, "image/webp", 1);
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
        maskSpace: "image",
        ring: "",
        fit: d.fit,
      };
      await setTokenImage(actor, `${tokenRes.path}?v=${v}`, flag.fit, {
        [`flags.${MODULE_ID}.${FLAG_KEYS.TOKEN_MAKER}`]: flag,
      }, { coreBand, expansion, ringChanges: d.ringChanges, effectChanges: d.effectChanges });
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
    const root = this.getRoot();
    root?.querySelector(".mh-tm-tools")?.classList.toggle("mh-pf-busy", on);
    for (const control of root?.querySelectorAll(
      ".mh-tm-zoom :is(button, input), .mh-tm-tools input[type='range'], .mh-tm-ring-settings"
    ) ?? []) {
      control.disabled = on;
    }
  }

  /** Esc cancels, Ctrl+Z undoes, while the popup is the active window (before Foundry's own). */
  #listenKeys() {
    if (this.#onKey) return;
    this.#onKey = event => {
      if (!this.draft || !this.isActive()) return;
      const editable = event.target?.closest?.("input:not([type='range']), textarea, [contenteditable], prose-mirror");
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
    const { width, height } = d.mask;
    const limit = Math.min(UNDO_STEPS, Math.floor(UNDO_BYTES / (width * height * 4)));
    if (d.undo.length >= limit) d.undo.shift();
    d.undo.push(d.mask.getContext("2d").getImageData(0, 0, width, height));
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
    tools.querySelector("[data-action='tokenRing']")?.classList.toggle("mh-tm-ring-enabled", d.ring.enabled);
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

  /** Repaint on the next frame (pointer moves). */
  #schedule() {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.paint();
    });
  }

  /** Draw the red quick mask behind the visible token, then the editing guides. */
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
    const { image, mask, maskPreview, tool } = this.draft;
    const { cx, cy, R } = g;
    const r = R * CROP;
    const grid = R * gridRatio(this.draft);
    const imageRect = [g.image.x, g.image.y, g.image.w, g.image.h];
    // The true token artwork, with the portrait clipped at the main crop.
    const [comp, c] = layer(this.#comp);
    this.#comp = comp;
    c.imageSmoothingQuality = "high";
    c.save();
    c.beginPath();
    c.arc(cx, cy, r, 0, TAU);
    c.clip();
    c.drawImage(image, ...imageRect);
    c.restore();
    const [overlay, oc] = layer(this.#overlay);
    this.#overlay = overlay;
    oc.drawImage(image, ...imageRect);
    oc.save();
    oc.globalCompositeOperation = "destination-in";
    oc.drawImage(mask, ...imageRect);
    oc.restore();
    c.drawImage(overlay, 0, 0, g.W, g.H);

    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.setTransform(s, 0, 0, s, 0, 0);
    ctx.fillStyle = checkerPattern(ctx);
    ctx.fillRect(...imageRect);
    if (maskPreview > 0) {
      oc.clearRect(0, 0, g.W, g.H);
      oc.drawImage(image, ...imageRect);
      oc.save();
      oc.globalCompositeOperation = "source-atop";
      oc.fillStyle = "rgba(204, 43, 57, 0.48)";
      oc.fillRect(...imageRect);
      oc.restore();
      ctx.save();
      ctx.globalAlpha = maskPreview / 100;
      ctx.drawImage(overlay, 0, 0, g.W, g.H);
      ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(comp, 0, 0);
    ctx.setTransform(s, 0, 0, s, 0, 0);

    // Four thin lines mark one grid square. Painting can cross them.
    ctx.beginPath();
    for (const side of [-grid, grid]) {
      ctx.moveTo(cx + side, 0);
      ctx.lineTo(cx + side, g.H);
      ctx.moveTo(0, cy + side);
      ctx.lineTo(g.W, cy + side);
    }
    ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
    if (tool === "move") {
      ctx.beginPath();
      ctx.arc(cx + grid, cy, HANDLE_R, 0, TAU);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.strokeStyle = "rgba(0, 0, 0, 0.6)";
      ctx.stroke();
    }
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

  /** Paint in portrait coordinates anywhere outside the main crop. */
  #stroke(from, to, g) {
    const d = this.draft;
    const m = d.mask.getContext("2d");
    const { width, height } = d.mask;
    const scaleX = width / g.image.w;
    const scaleY = height / g.image.h;
    const radius = g.R * 2 * d.brush / TOKEN_SIZE;
    const crop = g.R * (CROP - 2 * SEAM / TOKEN_SIZE);
    m.save();
    m.setTransform(scaleX, 0, 0, scaleY, -g.image.x * scaleX, -g.image.y * scaleY);
    m.beginPath();
    m.rect(g.image.x, g.image.y, g.image.w, g.image.h);
    m.moveTo(g.cx + crop, g.cy);
    m.arc(g.cx, g.cy, crop, 0, TAU);
    m.clip("evenodd");
    m.globalCompositeOperation = d.tool === "hide" ? "destination-out" : "source-over";
    m.strokeStyle = m.fillStyle = "#fff";
    m.lineCap = m.lineJoin = "round";
    m.lineWidth = radius * 2;
    m.beginPath();
    m.moveTo(from.x, from.y);
    m.lineTo(to.x, to.y);
    m.stroke();
    m.beginPath();
    m.arc(to.x, to.y, radius, 0, TAU);
    m.fill();
    m.restore();
  }

  /**
   * The popup's listeners, once (delegated, so they survive the re-renders):
   * in Move, drag inside the grid (or use the handle) and drag outside it to pan;
   * with a brush, paint; the middle button always pans. The wheel resizes
   * the box (Move) or the brush; Ctrl+wheel zooms the view.
   */
  bind(element) {
    const area = ".mh-tm-area";
    element.addEventListener("input", event => {
      if (!this.draft || this.#saving) return;
      const slider = event.target;
      if (slider.matches(".mh-tm-zoom-slider")) {
        this.zoomView(2 ** slider.valueAsNumber / this.view.z);
      } else if (slider.matches(".mh-tm-brush-slider")) {
        this.setBrushSize(slider.valueAsNumber);
      } else if (slider.matches(".mh-tm-mask-slider")) {
        this.draft.maskPreview = slider.valueAsNumber;
        this.paint();
      }
    });
    element.addEventListener("pointerdown", event => {
      if (!this.draft || this.#saving || (event.button !== 0 && event.button !== 1)) return;
      const target = event.target.closest?.(area);
      if (!target) return;
      const g = this.#geometry();
      if (!g) return;
      event.preventDefault();
      const p = this.#toLayout(event, g);
      const d = this.draft;
      const grid = g.R * gridRatio(d);
      const inside = Math.max(Math.abs(p.x - g.cx), Math.abs(p.y - g.cy)) <= grid;
      const atHandle = Math.hypot(p.x - g.cx - grid, p.y - g.cy) <= HANDLE_R + 5;
      if (event.button === 1 || (d.tool === "move" && !inside && !atHandle)) {
        this.#drag = { kind: "pan", start: { x: event.clientX, y: event.clientY }, from: { ...this.view }, scale: g.scale };
        target.classList.add("mh-tm-panning");
      } else if (d.tool === "move" && atHandle) {
        this.#drag = { kind: "resize" };
      } else if (d.tool === "move") {
        this.#drag = { kind: "move", start: p, from: { ...d.box } };
      } else {
        this.#pushUndo();
        this.#stroke(p, p, g);
        this.#drag = { kind: "paint", last: p };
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
      if (this.#saving) return;
      const up = event.deltaY < 0;
      if (event.ctrlKey || event.metaKey) {
        const g = this.#geometry();
        if (g) this.zoomView(up ? VIEW_WHEEL : 1 / VIEW_WHEEL, this.#toLayout(event, g));
      } else if (this.draft.tool === "move") this.#resizeBy(up ? WHEEL_STEP : 1 / WHEEL_STEP);
      else this.setBrushSize(this.draft.brush * (up ? WHEEL_STEP : 1 / WHEEL_STEP));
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
    if (!drag || !d || this.#saving) return;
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
      const R = Math.hypot(p.x - g.cx, p.y - g.cy) / gridRatio(d);
      d.box.size = round(clamp(((2 * R) / g.k / g.nw) * 100, SIZE_MIN, SIZE_MAX), 3);
    } else {
      this.#stroke(drag.last, p, g);
      drag.last = p;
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
      tokenUndo:   function () { this.maker.undo(); },
      tokenClear:  function () { this.maker.clear(); },
      tokenFit:    function () { this.maker.toggleFit(); },
      tokenRing:   TokenMakerApp.#onRing,
      tokenPlayerColor: TokenMakerApp.#onPlayerColor,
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
    context.ringPanelId = `${this.id}-ring-settings`;
    return context;
  }

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    this.maker.bind(this.element);
    this.element.addEventListener("change", event => {
      if (event.target.closest(".mh-tm-ring-settings")) this.maker.changeRingSetting(event.target);
    });
    this.element.addEventListener("click", event => {
      if (event.target.matches(".mh-tm-ring-color input[type='color']")) {
        event.target.value = TokenMakerApp.#playerColor();
      }
    }, { capture: true });
    this.#resize = new ResizeObserver(() => this.maker.paint());
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const stage = this.element.querySelector(".mh-tm-stage");
    this.#resize?.disconnect();
    if (stage) this.#resize?.observe(stage);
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

  static #onRing(event, target) {
    this.maker.toggleRingSettings(target);
  }

  static #playerColor() {
    const color = game.user.color;
    return color?.css ?? color ?? "#000000";
  }

  static #onPlayerColor(event, target) {
    const picker = target.closest(".mh-tm-ring-color")?.querySelector("color-picker");
    if (picker) picker.value = TokenMakerApp.#playerColor();
  }

  static #onViewZoom(event, target) {
    this.maker.zoomView(Number(target.dataset.step) < 0 ? 1 / VIEW_STEP : VIEW_STEP);
  }
}
