[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/W7W01A1ZN1)

![Foundry v14](https://img.shields.io/badge/foundry-v14-blue?style=for-the-badge) ![Github All Releases](https://img.shields.io/github/downloads/mordachai/mist-hud/total.svg?style=for-the-badge) ![GitHub Release](https://img.shields.io/github/v/release/mordachai/mist-hud?display_name=tag&style=for-the-badge&label=Current%20version)

# Mist Engine HUD

**Your whole Mist Engine table in Foundry: cards, HUDs, tokens and dice.**

For **City of Mist**, **Otherscape** and **Legend in the Mist**, on the [City of Mist system by Taragnor](https://foundryvtt.com/packages/city-of-mist).

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/card-sheet-os.png" alt="Otherscape card sheet" width="900">

- **Card Sheets.** Characters and crews as flip cards, one card per theme.
- **NPC Cards.** Dangers and threats as two-sided cards: play on the front, story on the back.
- **Portraits and tokens.** Frame any portrait, paste images from the clipboard, make pop-out tokens.
- **HUDs.** Select tags, click a move, roll. No menus, no questions.
- **Scene strip and token card.** The scene's and every character's tags and statuses, always at hand and shared by the whole table.
- **MC tools.** A status browser, drag-and-drop tags and statuses, and an influence viewer.
- **One look.** The system's sheets, chat cards and dialogs dressed for the active game.
- **Dice.** Custom Dice So Nice sets for each game, including the Acorn die.

---

## Contents

1. [Installation](#installation)
2. [Getting started](#getting-started)
3. [Card Sheet](#card-sheet)
4. [NPC Card](#npc-card)
5. [Portraits and tokens](#portraits-and-tokens)
6. [Player HUD](#player-hud)
7. [NPC HUD](#npc-hud)
8. [Scene strip and token card](#scene-strip-and-token-card)
9. [Writing NPC moves](#writing-npc-moves)
10. [MC tools](#mc-tools)
11. [The Mist Engine look](#the-mist-engine-look)
12. [Dice](#dice)
13. [Settings](#settings)
14. [Credits and license](#credits-and-license)

---

## Installation

**You need:** Foundry VTT **v14** and the **City of Mist** system.
**Recommended:** [Dice So Nice](https://foundryvtt.com/packages/dice-so-nice) for the custom dice.

In Foundry, open **Add-on Modules → Install Module**, then either search for **"mist hud"**, or paste this in **Manifest URL**:

```
https://github.com/mordachai/mist-hud/raw/main/module.json
```

Enable **Mist Engine HUD** in your world under **Manage Modules**.

---

## Getting started

1. **Pick your game.** In the City of Mist system settings, set **Game System** to City of Mist, Otherscape or Legend in the Mist. Everything in the module follows that choice.
2. **Pick your sheets** (GM). In **World Settings**, choose **Mist Engine Cards** or the **System sheet**, separately for player characters / crews and for NPCs / dangers.
3. **Play.** Players open their card sheet or their HUD, select tags and statuses, and click a move.

**Opening a HUD:** select your token, press **H**, use **Mist HUD** in the token's right-click menu, or the **HUD** button in the sheet header.

---

## Card Sheet

A character sheet made of **flip cards**. It works for player characters and for crews, and each game has its own look.

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/card-sheet-com.png" alt="City of Mist card sheet" width="900">

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/card-sheet-litm.png" alt="Legend in the Mist card sheet" width="900">

### The cards

- **Theme cards.** One per theme. The front has the theme's title, Attention and Crack / Fade, the Identity or Mystery, and the power and weakness tags. **Click the header band to flip the card**: the back holds the improvements.
- **Two layers.** The front layer holds your four main themes. The layer behind holds the character card, the crew themes and every extra theme. Click a header band to bring that layer forward.
- **Character card.** Name, player, Mythos and Logos (or the game's own fields), the crew's Help and Hurt, and story tags. Flip it for the short description and the biography.
- **Hero Shot.** A tall portrait cut by the game's mask, shown or hidden with one click.

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/card-sheet-layers.png" alt="The second layer: character card and crew themes" width="900">

### The tags-deck

Statuses and story tags (plus clues and juice in City of Mist) sit as small cards behind the sheet.

- Click a card to bring it forward and work on it.
- **Spread** lays every card out in front of the sheet.
- **Detach** moves the deck to its own window.
- Selected cards lift and turn green (+) or red (−).

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/card-sheet-deck.png" alt="The tags-deck spread out" width="900">

### Rolling

The **move bar** runs along the sheet. Its chevron switches between the core moves, the special moves and the big moves (Stop Holding Back, or the game's version).

A move opens the system's roll dialog with your selection. The number beside the bar shows what your selection adds to the roll.

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/card-sheet-selected.png" alt="Tags selected for a roll" width="900">

### Play and edit

The **lock** switches between play mode (select and roll) and edit mode. Everything is edited **on the card itself**: names, tags, trackers, improvements, deck cards. No pop-up dialogs.

---

## NPC Card

Dangers and threats as a **two-sided card**.

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/npc-card-com.png" alt="City of Mist NPC cards" width="900">

- **Front: the play face.** A small portrait, the name, the short description, Spectrums / Limits, Collective Size or Scale, tags and statuses, and the moves grouped the way each game groups them. Long move lists scroll; the limits stay in place.
- **Back: the story face.** The big portrait, the identity lines, the description and the biography. GM notes show to the GM only.
- **Themes tab.** An NPC with themes shows them as the same theme cards the players use.
- **Edit mode.** Tags, statuses, spectrums, moves and templates, all edited on the card. Play mode locks it for the table.
- **Drag** tags and statuses from the moves onto tokens.

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/npc-card-os.png" alt="Otherscape NPC cards, with the Themes tab" width="900">

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/npc-card-litm.png" alt="Legend in the Mist NPC cards" width="900">

---

## Portraits and tokens

https://github.com/user-attachments/assets/0a91df73-f6af-42d4-a2a8-aa516fc0cffa

In edit mode, every portrait on the NPC Card and the Card Sheet has small tools along its bottom edge.

### Frame

Drag to move the image, use the wheel to zoom, double-click to reset. The framing is shared everywhere the portrait shows, so the round avatar and the big portrait always match. The image file itself is never changed.

### Paste

Copy an image from anywhere (a web page, an image editor, a screenshot) and paste it with the **Paste** button, or **Ctrl+V** over the portrait. It's saved as a webp in your world's folder. **Restore previous** undoes a wrong paste.

### Token maker (GM)

Turn a portrait into a round token with a transparent background:

- drag and resize the circle over the part of the image you want;
- paint with **Reveal** and **Hide** to let parts of the art break out of the circle (pop-out tokens);
- add a **ring**: Foundry's dynamic ring, or your own ring art for each game;
- **Fit to grid** makes the circle fill the grid square while the pop-out spills over it.

**Save** updates the prototype token and every linked token. Your paint is kept, so you can reopen the maker later and keep working.

_Pasting and making tokens need Foundry's file upload permission (the GM by default). The Paste button needs `https` or `localhost`; on plain `http`, use Ctrl+V._

---

## Player HUD

An always-open panel for rolling fast. **Select tags and statuses, click a move, read the result in chat.**

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/hud-players.png" alt="Player HUDs in City of Mist, Otherscape and Legend in the Mist" width="900">

### Tags

- Power, weakness, story and loadout tags, plus the scene's story tags.
- **Burn** a tag (fire icon) for an edge on the next roll. Click again to cycle: unburned → to burn → burned.
- **Invert** a weakness or a story tag (double arrow) to use it the other way.
- Create story tags, statuses, clues and juice right on the HUD.

### Statuses

Click a status to cycle it: **positive** adds its tier, **negative** subtracts it, **neutral** is left out of the roll. Everyone at the table sees your choice.

### Moves

The move buttons follow your game. Rolling with a weakness tag adds Attention / Upgrade on its own; a star on a theme means an improvement is waiting.

- **City of Mist:** Help and Hurt between crewmates, and the **Dynamite** toggle.
- **Otherscape:** crew relationships and the loadout.
- **Legend in the Mist:** fellowship, Quintessences and Sacrifice.

### Your HUD, your way

- Several HUDs can be open at once (handy for the GM).
- Drag a HUD anywhere: it reopens where you left it.
- Press **H** to fold it; click the folded header or portrait to unfold it.
- One or two columns, picture or text move buttons, and fold or close when idle (Personal Settings).

---

## NPC HUD

A compact HUD for dangers and threats. Open it with **H** or **Mist HUD** in the token's right-click menu.

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/hud-npcs.png" alt="NPC HUDs in the three games" width="900">

- **Click** a tag or status to cycle it. **Positive and negative states change every player's rolls**, until you turn them off.
- **+** creates a tag or status, **double-click** edits it, **right-click** deletes it.
- Set **Collective Size / Scale** on its bar: it's added to every status this NPC inflicts.
- Drag tags and statuses from the moves onto tokens.
- Sections remember whether you left them open.

---

## Scene strip and token card

The tags and statuses of the scene, and of everyone in it, in one slim strip. It replaces the system's Scene Tags window, and the token card replaces its token tooltip.

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/scene-strip.png" alt="The scene strip along the top of the screen, and the token card beside a token" width="900">

### What it shows

- **Scene.** The scene's tags and statuses. Click **Scene** to fold them.
- **Characters.** Click the **users icon** beside Scene to show or hide them. They are hidden until you do, and each user has their own switch.
- **Total.** The number in the box adds up the picked tags and statuses for your character's next roll, or for the character whose token you select. With neither, it counts only the scene's and the dangers'. As in the roll, only the best helping status and the worst hindering one count.
- **Who is listed.** Everyone on the scene with a tag or a status. During an encounter, the combatants in turn order, with the current turn underlined.
- **Limits.** The GM sees a danger's limits beside its name, like `hurt:4`. A dashed limit is only for the GM: click it to show it to the players, click again to hide it. If you never reveal them, turn off **Show limits on scene tags** in **Scene Tags Settings**: they then take no room on the strip and the token card.
- **Dangers' names.** Players read a danger's name only if its token's **Display Name** is "Hovered by Anyone" or "Always for Everyone". Otherwise it says "Unknown".

### Helping or hindering

Click a tag or a status to pick it for the rolls: one color helps, the other hinders. **Everyone sees every pick at once**, on the strip, the HUDs and the sheets.

| Tags and statuses of | Who picks | Count in | Until |
|---|---|---|---|
| The scene, NPCs and dangers | The GM | Every character's roll | The GM turns them off |
| A character | Its player or the GM | That character's rolls | After its roll |

What players can't see doesn't count in their rolls.

Picked ones are underlined. Each user can turn that off with **Underline active tags** in **Scene Tags Settings**.

### Changing things

- **+** adds a tag or a status: type `broken window`, or `wounded-2` for a status, and press Enter.
- **Right-click** a tag or status for its menu: change the tier, burn, hide from players, edit or delete.
- **Drop** a tag or a status on a name's row to add it there.
- **Click a name** to select its token and pan to it. **Right-click** it to open the sheet.

Players can change what belongs to their own characters. The scene is the GM's.

### Where it stands

Drag the strip by its dotted edge. It docks at the **top**, at the **left** or at the **right**, and floats anywhere else. Docked at a side, double-click a name to fold its rows. Each user's place is remembered.

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/scene-strip-places.png" alt="The strip docked at a side, with a status menu open, and floating" width="879">

Show or hide it with the **tags** button in the Token Controls, or with **Alt+S**.

### The token card

The GM turns it on in **Scene Tags Settings**, under **Token tooltip**. Point at a token to see its name, limits, tags and statuses, and change them right there. Move onto the card to use it; it closes shortly after you leave. The GM can also make the token **join** or **leave** the encounter from the card.

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/token-card.png" alt="The token card" width="392">

### Text size

In **Scene Tags Settings**, everyone has a **Text size** slider for the strip and the token card, with a preview in each game's fonts. Players start with the GM's size until they choose their own.

### Choosing the system's version

In **Scene Tags Settings**, the GM picks Mist HUD or the City of Mist system for **Scene tags** and for **Token tooltip**. The token tooltip is **Off** until the GM turns it on. Changes apply at once, for everyone.

Each user's own **Scene Tags** setting in the system still counts for the strip: it can turn the strip off for that user, or leave out combatants with no tags or statuses.

---

## Writing NPC moves

Write moves the way the City of Mist system expects them. The NPC Card and the NPC HUD read the same notation as the system sheet.

| You type | You get |
|----------|---------|
| `[broken window]` | A story tag you can drag onto a token |
| `[burning-3]` or `[burning 3]` | A status you can drag onto a token. Collective Size / Scale is added to the tier |
| `[on fire 2]` | Spaces become hyphens: `on-fire-2` |
| `[doom-X]` | A status with a variable tier (dropped as tier 1) |
| <code>&#124;burning-3&#124;</code> | A status with the tier exactly as written |
| <code>&#124;&#124;burning-3&#124;&#124;</code> | Same, flagged as auto-apply |
| `{only the MC sees this}` | Text hidden from players |
| `$name` | The NPC's name |
| `$pr0`, `$pr1`, `$pr2` | The NPC's pronouns |
| `[hurt:4]` | A limit |
| `(gain wounded-2)` | A status with Collective Size / Scale added |

Anything in brackets that ends in a number (or `X`) is a status; anything else is a story tag.

**Options** go before a colon and can be combined, like `[t,i:stunned-2]`:

| Option | Meaning |
|--------|---------|
| `i` | Ignore Collective Size / Scale |
| `t` | Temporary |
| `p` | Permanent |
| `s` | Scene tag / status |
| `a` | Auto-apply |

### Move types in Otherscape and Legend

Pick the move type on the sheet and the move shows in the game's format:

| Move type on the sheet | Shows as |
|------------------------|----------|
| Intrusion | **Limit** |
| Hard Move | **Special** (give it a name) |
| Soft Move | **Threat** |
| A Soft Move's sub-move | **Consequence** |
| Custom (Legend) | **Might**, with the icon below |

| You type | Icon |
|----------|------|
| `--G-- Mighty Strike` | ![greatness](https://github.com/user-attachments/assets/aa747c43-35f3-43da-bb02-e30a14805cd0) Greatness |
| `--A-- Swift Movement` | ![adventure](https://github.com/user-attachments/assets/2a02c1f1-944f-43df-b4c2-203e464dbe84) Adventure |
| `--O-- Old Wisdom` | ![origin](https://github.com/user-attachments/assets/d27523ca-7574-4ea6-a105-2f992f8a03cd) Origin |

A Might runs until the next comma or line break, and tags and statuses work inside it.

---

## MC tools

### Drag and drop

Drag statuses and story tags onto any token. Players can drop on tokens they don't own: the GM's client applies the change, so values can't be faked.

### Status browser

![The status browser](https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/status-browser.png)

The **list** button in the Token Controls opens a browser of statuses grouped by category. Drag any of them onto a token.

To use your own list, click **Get Sample**, fill in the CSV and **Import CSV**. Keep the first line as it is:

```
category,status_type,tier_1,tier_2,tier_3,tier_4,tier_5,tier_6
```

**Reset** brings the default list back.

### Influence viewer

The **skull** button in the Token Controls shows how much each NPC is changing the players' rolls: the ones affecting the scene, or every NPC on it. Click a portrait to select the NPC and pan to it.

<img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/influence-viewer.png" alt="The influence viewer" width="360">

---

## The Mist Engine look

While the module is on, the system's **Visual Style** stays on **External Style**, so the system's own sheets, chat cards and dialogs match the cards and HUDs of the active game.

| City of Mist | Otherscape | Legend in the Mist |
|:---:|:---:|:---:|
| <img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/look-com.png" alt="City of Mist roll dialog and chat card" width="300"> | <img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/look-os.png" alt="Otherscape roll dialog and chat card" width="300"> | <img src="https://raw.githubusercontent.com/mordachai/mist-hud/main/external_files/readme/look-litm.png" alt="Legend in the Mist roll dialog and chat card" width="300"> |

Changing **Game System** resets Visual Style in the system; the module sets it back and tells you. To use the system's own styles, disable the module.

---

## Dice

With [Dice So Nice](https://foundryvtt.com/packages/dice-so-nice), each game rolls its own dice:

- **City of Mist:** Logos, Mythos and Mist.
- **Otherscape:** Noise, Mythos and Self.
- **Legend in the Mist:** the **Acorn die**, or the standard Legend die.

---

## Settings

Open them from **Module Settings**, or from the HUD's menu.

| Window | For | Inside |
|--------|-----|--------|
| **Personal Settings** | Everyone | When the HUD opens, idle fold or close, layout, move buttons, dice |
| **Sheet Settings** | Everyone | Card tilt, header bar position, reading size, tag tints, roll total, Hero Shot mask |
| **Scene Tags Settings** | Everyone | Underline active tags, text size. For the GM also: scene tags, token tooltip, limits |
| **World Settings** | GM | Sheets for players / crews and for NPCs / dangers, token drop animation |

Rebind **H** and **Alt+S** in Foundry's **Configure Controls**.

---

## Credits and license

Made by **Gus** and **Snagov**.

City of Mist, Otherscape and Legend in the Mist are by Son of Oak Game Studio. The City of Mist system for Foundry is by Taragnor.

Found a bug? [Open an issue](https://github.com/mordachai/mist-hud/issues).

Licensed under the MIT License. See [LICENSE](https://github.com/mordachai/mist-hud/blob/main/LICENSE).
