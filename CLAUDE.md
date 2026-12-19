# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Mist Engine HUD** is a Foundry VTT v13 module (`id: mist-hud`) providing an always-open HUD for the City of Mist, Otherscape, and Legend RPG systems. Players use it to select tags and statuses for rolls without menus or popups.

## Build & Development

**No build step required.** This is a pure Foundry VTT module — JS and CSS are loaded directly by Foundry at runtime.

- CSS is auto-applied by Foundry via the `styles` array in `module.json`. No compilation needed; edits to `.css` files take effect on browser refresh.
- System-specific CSS (`mh-city-of-mist.css`, `mh-otherscape.css`, `mh-legends-in-the-mist.css`) is injected dynamically at runtime by `settings.js` (`applySystemCSS`) — these are NOT in `module.json`.
- Story tags, statuses and limits take their font and colours from one file, `styles/mh-tag-palette.css` (a block per game, `:root[data-mh-system]`, injected after the game's CSS by `applySystemCSS`). It also holds the chip rules of the HUDs, the NPC card and the scene strip (`.mh-mark`); the External Style windows and the card sheet read its variables. Never hard-code a tag / status colour or font anywhere else.
- Templates (`.hbs`) are loaded at runtime by Foundry. Use `foundry.applications.handlebars.loadTemplates()` (not the deprecated global `loadTemplates()`).
- To test: install/reload the module in Foundry VTT.

## Module Structure

```
scripts/         ES modules (16 files — see module.json esmodules)
styles/          CSS files (base + system-specific)
templates/       Handlebars .hbs templates
lang/            en.json, pt-br.json
data/            Status CSV data files
ui/              Button/icon images
```

## Architecture

### Scripts (module.json `esmodules`, in load order)
- `constants.js` — `MODULE_ID`, `FLAG_KEYS`
- `hud-fold.js` — auto-fold timer and click-to-unfold header shared by the player and NPC HUDs
- `settings.js` — registers game settings, applies system CSS
- `move-layout.js` — move/slot configuration per system
- `picks.js` — which tags and statuses are on for the next roll, shared by every client (see "Picked tags" below)
- `hud-state.js` — per-HUD state (`HUDState`), `hudKey()`/`resolveActorByKey()`, HUD registry, `isTagBurned()`, `getSelectionDirection()`/`setSelectionDirection()`, builds the `CityRoll` selection
- `getters.js` — canonical source for extracting actor/item data (themes, tags, statuses, improvements)
- `notifications.js` — drop/status notifications
- `bonus-manager.js` — GM-mediated Help/Hurt bonuses
- `npc-helpers.js`, `npc-influence.js`, `npc-influence-manager.js` — NPC data, GM influence viewer (reads the system's tag selection)
- `status-screen.js` — status browser/importer
- `player-hud.js` — player HUD (`PlayerHUD`, ApplicationV2 + Handlebars mixin), `getOrCreateHud(actor)`
- `npc-hud.js` — NPC/threat HUD, `syncSceneInfluences()`
- `mh-dice.js` — Dice So Nice integration
- `scene-strip/` — the scene strip, which replaces the system's Scene Tags window (world setting `sceneTagsSource`), and the token card, which replaces its token tooltip (`tokenTooltipSource`); plan and phase notes in `docs/scene-strip-plan.md`
- `init.js` — hooks, sockets, scene controls, canvas drops (loaded last)

### Key Patterns

**Actor Flag Persistence** — All player selections persist via actor flags (keys in `FLAG_KEYS`):
```javascript
actor.getFlag('mist-hud', 'selected-tags')
actor.getFlag('mist-hud', 'status-states')
actor.getFlag('mist-hud', 'inverted-tags')
actor.getFlag('mist-hud', 'received-bonuses')
```

**HUD Registry** — One HUD per `hudKey(actor)` (token id for unlinked tokens, actor id otherwise), kept in `playerHudRegistry` (`hud-state.js`). Use `getOrCreateHud(actor)` / `openHud(actor)` from `player-hud.js` — never instantiate directly. Each HUD has its own DOM id (`mist-hud-<hudKey>`, CSS targets `:is(#mist-hud, .player-hud)`) and its position is saved per key in the client setting `hudPositions`. Help/Hurt bonuses stay on the world actor (`bonusActorFor`).

**Hook-Based Reactivity** — HUDs re-render on `controlToken`, `updateActor`, `createItem`, `updateItem`, `deleteItem` hooks (`init.js`).

**Socket Communication** — GM-mediated bonuses and drops from non-owners use `game.socket.on("module.mist-hud", ...)` so players can't spoof values.

**System is the source of truth** — Burning and item data belong to the city-of-mist system. Read and write them through its helpers (`tag.burnTag()`, …) instead of keeping module flags.

**Picked tags are shared** (`picks.js`, user decision 2026-12-20) — The system keeps its selection (`SelectedTagsAndStatus`) in each client; here a pick is a flag (`flags.mist-hud.picks`) on the actor it belongs to, so every user sees it, and `installPicks()` makes the system's class read and write the same picks. Use `getSelectionDirection(item, forActor)` / `setSelectionDirection(item, direction, forActor)`, never the class's own list.
- A character's picks (its owner or the GM) count only in its rolls and go off after its roll. A crew's or an extra theme's tag is picked *for* a character: pass it as `forActor`.
- The scene's and the dangers' picks are the GM's alone, count in every character's roll, and stay until the GM turns them off. Only what the roller can see on the viewed scene counts (`rollPicks()`).
- Every change, anyone's, fires `TagOrStatusSelectChange`. Draw from that hook; the flag's update is sent with `render: false`.

**Multi-System Support** — Three systems (city-of-mist, otherscape, legend) share one codebase. System-specific behavior lives in `move-layout.js` (move config) and `settings.js` (CSS injection). Use `game.system.id` to branch when needed.

**Data Flow on Roll:**
```
User picks tags/statuses in any window → picks.js (flags) → every client redraws →
User clicks move → HUDState builds the selected list (rollRows) →
the system's CityRoll executes the roll →
post-roll cleanup clears the character's picks → HUD re-renders from actor data
```

### Adding Scene Control Buttons

Scene control tool buttons are registered correctly — refer to existing working patterns in the codebase rather than guessing the API shape.

## Important Notes

- All windows (Player HUD, NPC HUD, Status Screen, Influence Viewer) are ApplicationV2 with HandlebarsApplicationMixin; jQuery is still used inside `_onRender` for listeners.
- The `getters.js` file is the canonical source for extracting actor/item data (themes, tags, statuses, improvements).
- Localization keys live in `lang/en.json`; always add new user-visible strings there.
