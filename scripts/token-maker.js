// token-maker.js — the pop-out token maker, in place on a portrait
// (docs/portrait-framing-plan.md § 3).
//
// Token mode turns the portrait area into the maker: a solid circle (the
// token's edge; the output is the square around it, its corners transparent)
// and a dashed circle with 80% of its diameter (the crop circle). Inside the
// dashed circle the image always shows; between the circles the Reveal and
// Hide brushes paint which parts of the art break out of the frame.
//
// The box is kept in % of the image ({ x, y } its centre in % of the image's
// width / height, `size` its side in % of the image's width), so it stays on
// the same part of the image whatever the framing. The paint is a 512 × 512
// mask in token space: it moves and scales with the box.
//
// The sheet owns one TokenMaker (like PortraitFrameEditor): it renders its
// tools from `active` / `toolsContext()`, calls `paint()` after each render
// (the mode survives a re-render) and `bind()` once per window.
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
import { canUploadImages, ensureFolder, imageRect } from "./portrait-frame.js";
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
/** Parts of the image outside the portrait's window show as a ghost (as in frame mode). */
const GHOST_ALPHA = 0.35;
/**
 * The resize handle on the solid circle (layout px), on its right (below,
 * it would sit on the tools row and the card).
 */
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

// ── Token mode (in place) ────────────────────────────────────────────────────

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
 * Token mode for one sheet's portrait (plan § 3.1). The draft (box, paint,
 * tool, undo) lives here, so a re-render only redraws it.
 */
export class TokenMaker {
  /**
   * @param {object} options
   * @param {() => Actor} options.actor
   * @param {() => HTMLElement|null} options.root  The element holding the .mh-pf-window and the .mh-pf-tools
   * @param {() => Promise} options.render         Re-render the root (token mode on / off)
   * @param {(src: string) => {x: number, y: number, z: number}} options.frame  The portrait's framing
   */
  constructor({ actor, root, render, frame }) {
    this.getActor = actor;
    this.getRoot = root;
    this.renderRoot = render;
    this.getFrame = frame;
  }

  /**
   * { src, image, box, mask, fit, tool, brush, undo, ringKey, rings, ring }
   * while in token mode, else null. `rings` is the game's ring images (null:
   * no ring file for this game), `ring` the flag's value: `ringKey` when the
   * Ring toggle is on, else "".
   */
  draft = null;
  #drag = null;
  /** The pointer, in the root's layout px (the brush cursor), or null. */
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

  /** The tools' state (templates/portrait-tools.hbs, `token`). */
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

  /** Token mode stops when its image changes or the sheet leaves edit mode. */
  validate(src, editing) {
    if (this.draft && (!editing || this.draft.src !== src)) this.#end();
  }

  /** Token: start on `src`, with the saved box and paint when they belong to it. */
  async start(src) {
    if (!src || this.draft) return;
    const actor = this.getActor();
    let image;
    try {
      image = await loadImage(src);
    } catch (err) {
      console.warn(`${MODULE_ID} | token maker: can't load ${src}`, err);
      ui.notifications.warn(L("MistHUD.portrait.tokenBadImage"));
      return;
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
    if (this.draft) return;
    this.draft = {
      src,
      image,
      box: same ? cleanBox(flag.box) : this.#defaultBox(image, src),
      mask,
      fit: flag.fit ?? true,
      tool: "move",
      brush: BRUSH_DEFAULT,
      undo: [],
      ringKey: key,
      rings,
      ring: rings && flag.ring === key ? key : "",
    };
    this.#listenKeys();
    return this.renderRoot();
  }

  /** ✕ Cancel / Esc. */
  cancel() {
    if (!this.draft) return;
    this.#end();
    return this.renderRoot();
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
   * ✓ Save: the token and its mask to the world's tokens folder, the
   * settings to the flag, the image to the tokens.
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
    this.getRoot()?.querySelector(":scope > .mh-pf-tools")?.classList.add("mh-pf-busy");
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
      this.#end();
      await setTokenImage(actor, `${tokenRes.path}?v=${v}`, flag.fit, {
        [`flags.${MODULE_ID}.${FLAG_KEYS.TOKEN_MAKER}`]: flag,
      }, { coreBand });
      ui.notifications.info(L("MistHUD.portrait.tokenSaved", { name: actor.name }));
      await this.renderRoot();
    } catch (err) {
      console.error(`${MODULE_ID} | token maker: save failed`, err);
      ui.notifications.error(L("MistHUD.portrait.tokenFailed"));
    } finally {
      this.#saving = false;
      this.getRoot()?.querySelector(":scope > .mh-pf-tools")?.classList.remove("mh-pf-busy");
    }
  }

  /** The sheet closed. */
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

  /** Esc cancels, Ctrl+Z undoes (before Foundry's own Esc and undo). */
  #listenKeys() {
    if (this.#onKey) return;
    this.#onKey = event => {
      if (!this.draft) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        void this.cancel();
        return;
      }
      const editable = event.target?.closest?.("input, textarea, [contenteditable], prose-mirror");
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
    const tools = this.getRoot()?.querySelector(":scope > .mh-pf-tools.mh-tm-token");
    const d = this.draft;
    if (!tools || !d) return;
    tools.dataset.tool = d.tool;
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

  /**
   * A new box: inside the portrait tools' outline, centred, 75% of its
   * smaller side (or the middle of the image).
   */
  #defaultBox(image, src) {
    const root = this.getRoot();
    const win = root?.querySelector(".mh-pf-window");
    const rect = win ? imageRect(win, image, this.getFrame(src)) : null;
    if (!rect) return { x: 50, y: 40, size: 60 };
    const nw = image.naturalWidth;
    const nh = image.naturalHeight;
    const k = rect.width / nw;
    const tools = root.querySelector(":scope > .mh-pf-tools");
    const area = tools?.offsetWidth
      ? { x: tools.offsetLeft - win.offsetLeft, y: tools.offsetTop - win.offsetTop, w: tools.offsetWidth, h: tools.offsetHeight }
      : { x: 0, y: 0, w: rect.W, h: rect.H };
    const side = (0.75 * Math.min(area.w, area.h)) / k;
    return cleanBox({
      x: (((area.x + area.w / 2 - rect.left) / k) / nw) * 100,
      y: (((area.y + area.h / 2 - rect.top) / k) / nh) * 100,
      size: (side / nw) * 100,
    });
  }

  /** Where everything lies, in the root's layout px. */
  #geometry() {
    const d = this.draft;
    const root = this.getRoot();
    const win = root?.querySelector(".mh-pf-window");
    if (!d || !win) return null;
    const nw = d.image.naturalWidth;
    const nh = d.image.naturalHeight;
    const rect = imageRect(win, d.image, this.getFrame(d.src));
    if (!rect) return null;
    const k = rect.width / nw;
    const ox = win.offsetLeft + rect.left;
    const oy = win.offsetTop + rect.top;
    const b = boxPx(d.box, nw, nh);
    const bounds = win.getBoundingClientRect();
    return {
      root,
      win,
      k,
      nw,
      nh,
      // Client px per layout px (the UI scale, the large card).
      scale: bounds.width / win.offsetWidth || 1,
      bounds,
      image: { x: ox, y: oy, w: rect.width, h: rect.height },
      window: { x: win.offsetLeft, y: win.offsetTop, w: rect.W, h: rect.H },
      cx: ox + b.cx * k,
      cy: oy + b.cy * k,
      R: b.R * k,
    };
  }

  /** A pointer event in the root's layout px. */
  #toLayout(event, g) {
    return {
      x: g.window.x + (event.clientX - g.bounds.left) / g.scale,
      y: g.window.y + (event.clientY - g.bounds.top) / g.scale,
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
   * Draw token mode over the portrait: one canvas over the image (and the
   * token, where it reaches past it). Inside the dashed circle the image at
   * full opacity: the crop. Between the circles the space is kept for the
   * frame: an empty checker, with only the painted parts showing the image.
   * Outside the token the image is darkened. Parts
   * outside the portrait's window show as a ghost, as in frame mode.
   */
  paint() {
    const root = this.getRoot();
    let canvas = root?.querySelector(":scope > .mh-tm-canvas");
    if (!this.draft) {
      canvas?.remove();
      return;
    }
    const g = this.#geometry();
    if (!g) return;
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.className = "mh-tm-canvas";
      canvas.setAttribute("aria-hidden", "true");
      const tools = root.querySelector(":scope > .mh-pf-tools");
      if (tools) tools.before(canvas);
      else root.append(canvas);
    }
    this.#syncTools();

    // The canvas covers the image, the window and the token (with its handle).
    const pad = HANDLE_R + 4;
    const left = Math.floor(Math.min(g.image.x, g.window.x, g.cx - g.R - pad));
    const top = Math.floor(Math.min(g.image.y, g.window.y, g.cy - g.R - pad));
    const right = Math.ceil(Math.max(g.image.x + g.image.w, g.window.x + g.window.w, g.cx + g.R + pad));
    const bottom = Math.ceil(Math.max(g.image.y + g.image.h, g.window.y + g.window.h, g.cy + g.R + pad));
    const s = g.scale * (window.devicePixelRatio || 1);
    const pw = Math.max(1, Math.round((right - left) * s));
    const ph = Math.max(1, Math.round((bottom - top) * s));
    Object.assign(canvas.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${right - left}px`,
      height: `${bottom - top}px`,
    });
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
      ctx.setTransform(s, 0, 0, s, -left * s, -top * s);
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

    // On screen: the window at full opacity, the rest as a ghost.
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.setTransform(s, 0, 0, s, -left * s, -top * s);
    const blit = () => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(comp, 0, 0);
      ctx.restore();
    };
    ctx.save();
    ctx.beginPath();
    ctx.rect(g.window.x, g.window.y, g.window.w, g.window.h);
    ctx.clip();
    blit();
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, right - left, bottom - top);
    ctx.rect(g.window.x, g.window.y, g.window.w, g.window.h);
    ctx.clip("evenodd");
    ctx.globalAlpha = GHOST_ALPHA;
    blit();
    ctx.restore();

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
   * The sheet's listeners, once per window (delegated, so they survive the
   * re-renders): drag the circles (or the handle) in Move, paint with a
   * brush, the wheel resizes the box or the brush.
   */
  bind(element) {
    const area = ".mh-pf-tools.mh-tm-token";
    const onArea = event => {
      const tools = event.target.closest?.(area);
      return tools && !event.target.closest("button") ? tools : null;
    };
    element.addEventListener("pointerdown", event => {
      if (!this.draft || event.button !== 0 || this.#saving) return;
      const tools = onArea(event);
      if (!tools) return;
      const g = this.#geometry();
      if (!g) return;
      event.preventDefault();
      const p = this.#toLayout(event, g);
      const d = this.draft;
      const hx = g.cx + g.R * Math.cos(HANDLE_ANGLE);
      const hy = g.cy + g.R * Math.sin(HANDLE_ANGLE);
      if (Math.hypot(p.x - hx, p.y - hy) <= HANDLE_R + 5) {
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
      tools.classList.add("mh-pf-dragging");
      const move = ev => this.#onDrag(ev);
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        this.#drag = null;
        this.getRoot()?.querySelector(":scope > .mh-pf-tools")?.classList.remove("mh-pf-dragging");
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      this.paint();
    });
    // The brush cursor follows the pointer over the area.
    element.addEventListener("pointermove", event => {
      if (!this.draft || this.#drag) return;
      const over = !!onArea(event);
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
      const factor = event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP;
      if (this.draft.tool === "move") this.#resizeBy(factor);
      else this.brushSize(factor);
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
