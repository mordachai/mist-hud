// focus-keep.js — keep the keyboard focus on a control across a re-render
// (phase 8, keyboard access).
//
// The core restores the focus after a part re-render only for an element with
// an id or a name. Most card controls have neither (a deck box, a move tab, a
// burn mark, the loadout's carry switch…), so pressing Enter on one
// re-rendered its part and dropped the focus to the page: a keyboard user had
// to Tab through the whole sheet again. These two helpers find the same
// control in the new part from its action, its own data and the card / item
// it sits on.

/** The control's own data that tells it apart from its siblings (never a label or a state). */
const OWN_KEYS = [
  "action", "moveId", "index", "direction", "box", "field", "kind", "subtype",
  "step", "layer", "essence", "evolution", "track", "themeId", "targetId", "subtract", "assignedOnly",
];

/** What the control sits on: its card, its item (tag, deck card, improvement…). */
const SCOPE_KEYS = ["cardId", "themeId", "itemId", "tagId", "improvementId", "journalId"];

const attrName = key => `data-${key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`;
const attr = (key, value) => `[${attrName(key)}="${CSS.escape(String(value))}"]`;

/**
 * A selector for a focused action control without an id, or null.
 * @param {Element|null} el
 * @returns {string|null}
 */
export function focusSelector(el) {
  if (!el?.dataset?.action || el.id) return null;
  const own = el.tagName.toLowerCase()
    + OWN_KEYS.filter(k => el.dataset[k] != null).map(k => attr(k, el.dataset[k])).join("");
  const holders = [];
  for (const key of SCOPE_KEYS) {
    const holder = el.parentElement?.closest(`[${attrName(key)}]`);
    if (holder && !holders.some(h => h.el === holder)) holders.push({ el: holder, sel: attr(key, holder.dataset[key]) });
  }
  // Outermost first: "[card] [tag] button…".
  holders.sort((a, b) => (a.el.contains(b.el) ? -1 : b.el.contains(a.el) ? 1 : 0));
  return [...holders.map(h => h.sel), own].join(" ");
}

/**
 * Focus the control a selector from focusSelector names, in a new part.
 * @param {Element} root
 * @param {string|null|undefined} selector
 */
export function restoreFocus(root, selector) {
  if (!selector) return;
  let target = null;
  try { target = root.querySelector(selector); } catch { return; }
  if (target && !target.closest("[inert]")) target.focus({ preventScroll: true });
}
