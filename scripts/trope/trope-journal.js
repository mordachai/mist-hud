/**
 * Phase 5 (docs/trope-plan.md § 6): the `@Trope[uuid]{Title}` enricher for book
 * journals, and trope drops. A trope dropped on a character sheet applies it to
 * that actor; on the Actors directory or an empty spot of the canvas it creates a
 * hero; on a token it applies to the token's actor. Both open the creator dialog.
 */
import { TROPE_TYPE } from "./trope-data.js";
import { openTropeCreator } from "./trope-creator.js";

const L = key => game.i18n.localize(key);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/** The trope behind a drag payload (world item or compendium index entry), or null. */
function tropeUuidOf(data) {
  if (data?.type !== "Item" || !data.uuid) return null;
  const doc = fromUuidSync(data.uuid, { strict: false });
  return doc?.type === TROPE_TYPE ? data.uuid : null;
}

function registerEnricher() {
  CONFIG.TextEditor.enrichers.push({
    pattern: /@Trope\[([^\]]+)\](?:\{([^}]*)\})?/g,
    enricher: async match => {
      const uuid = match[1].trim();
      const doc = fromUuidSync(uuid, { strict: false });
      const wrap = document.createElement("span");
      wrap.classList.add("mh-trope-enriched");
      if (!doc || doc.type !== TROPE_TYPE) {
        wrap.classList.add("broken");
        wrap.innerHTML = `<i class="fa-solid fa-unlink"></i> ${esc(match[2] || uuid)} <em>(${esc(L("MistHUD.trope.journal.missing"))})</em>`;
        return wrap;
      }
      const title = match[2] || doc.name;
      wrap.innerHTML =
        `<a class="content-link" draggable="true" data-link data-uuid="${esc(uuid)}" data-type="Item" data-tooltip="${esc(doc.name)}">`
        + `<i class="fa-solid fa-masks-theater"></i>${esc(title)}</a> `
        + `<button type="button" class="mh-trope-create" data-uuid="${esc(uuid)}">`
        + `<i class="fa-solid fa-user-plus"></i> ${esc(L("MistHUD.trope.journal.createHero"))}</button>`;
      return wrap;
    },
  });

  // The button lives in rendered journal / chat HTML, so one delegated listener.
  document.addEventListener("click", ev => {
    const btn = ev.target.closest?.("button.mh-trope-create");
    if (!btn) return;
    ev.preventDefault();
    openTropeCreator({ trope: btn.dataset.uuid });
  });
}

/** Capture-phase drop listener: sheets and the Actors directory (the canvas goes through its hook). */
function registerDrops() {
  document.addEventListener("drop", ev => {
    let data;
    try { data = foundry.applications.ux.TextEditor.implementation.getDragEventData(ev); } catch { return; }
    const uuid = tropeUuidOf(data);
    if (!uuid) return;
    const target = ev.target;
    if (!(target instanceof Element)) return;

    const win = target.closest(".application");
    const app = win ? foundry.applications.instances.get(win.id) : null;
    const actor = app?.actor ?? (app?.document instanceof Actor ? app.document : null);
    if (actor) {
      ev.preventDefault(); ev.stopImmediatePropagation();
      if (actor.type !== "character" || !actor.isOwner) return ui.notifications.warn(L("MistHUD.trope.creator.noActor"));
      openTropeCreator({ trope: uuid, mode: "apply", actor });
      return;
    }
    // The Actors directory (sidebar tab or its pop-out)
    const sidebar = target.closest("#actors");
    if (sidebar || app instanceof foundry.applications.sidebar.tabs.ActorDirectory) {
      ev.preventDefault(); ev.stopImmediatePropagation();
      openTropeCreator({ trope: uuid, mode: "create" });
    }
  }, true);

  Hooks.on("dropCanvasData", (_canvas, drop) => {
    const uuid = tropeUuidOf(drop);
    if (!uuid) return;
    const token = canvas.tokens.placeables.find(t => t.bounds?.contains(drop.x, drop.y));
    const actor = token?.actor;
    if (actor?.type === "character" && actor.isOwner) openTropeCreator({ trope: uuid, mode: "apply", actor });
    else openTropeCreator({ trope: uuid, mode: "create" });
    return false;
  });
}

Hooks.once("init", registerEnricher);
Hooks.once("ready", registerDrops);
