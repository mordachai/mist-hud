[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/W7W01A1ZN1)

![Foundry v14](https://img.shields.io/badge/foundry-v14-blue?style=for-the-badge) ![Github All Releases](https://img.shields.io/github/downloads/mordachai/mist-hud/total.svg?style=for-the-badge) ![GitHub Release](https://img.shields.io/github/v/release/mordachai/mist-hud?display_name=tag&style=for-the-badge&label=Current%20version)

> **v3.0 — Foundry v14 update!** We are back in full force for Foundry v14. From this version on the module supports **Foundry v14 only**. If you are still on v13, stay on the latest 2.x release. Found a bug? Please open an issue — we will be happy to fix it.


# Mist Engine HUD

**Mist Engine HUD:** is a simple always-open, never-in-the-way HUD for _City of Mist_, _Otherscape_ AND ***LEGEND IN THE MIST! [NEW!]*** game systems made [by Taragnor for Foundry](https://foundryvtt.com/packages/city-of-mist). It allows players to quickly select tags and statuses and do the Moves rolls, with no questions or menus to answer. Just select what you need and roll using the Moves in the Hotbar. Fast and streamlined like any _action-packed game_ should be! (this module completely replaces the CoM Character HUD, you can uninstall it).

![image](external_files/pcsHUDs.png)

## NEW ADDITION: Legend in the Mist HUD!

[![LitM Setup Tutorial - Maia Wilson](external_files/LitMScreen.png)](https://www.loom.com/share/63649a72e05d40fa87f72f73b9bbbd24?sid=e7649bf9-b358-4540-ad70-5a78f297cf46)

Click on the image for an awesome setup tutorial made by McMaia

## Features

**Always-visible HUD**: Provides quick access to theme tags and statuses. You only have to select a PC token

![image](external_files/OSScreen.png)

**Danger/Threats HUD**: Keep the enemies close and at hand. Right-click a Danger/Threat token and click the **Mist HUD** button to call the HUD

![image](external_files/npcHUDs.png)

**Statuses and Tags Dragn'Drop**: you can drag statuses and story tags over the tokens to assign them.

![image](external_files/droppedStatus.png)

**Four Awesome Dice Sets**: the characteristic modified D6 to a D12 with faces from one to six. One set for _City of Mist_ and three sets for _Otherscape_: Noise, Mythos, and Self

![image](external_files/dice.png)

**Quick Roll**: Roll by selecting tags and clicking on the moves button. No questions asked!

![image](external_files/CoMScreen.png)

**Draggable**: Drag it around, see your game while playing it! Double-click the header to minimize it.

![image](external_files/minimized.png)

### Other features (see pics along the text below)

- **Dynamite Moves Control Panel**: an easy way for the MC to determine which move is always Dynamite for a character
- **Hide Scene Window**: Toggle the scene tags window with a click
- **MC Statuses List**: Lots of statuses organized by category, no more missing the screen just because you're playing online
- **NPC influence Viewer**: keep tabs on your threats in a simple panel and jump to any of them with a click  

## Installation

In Foundry VTT, go to the Add-on Modules tab and click Install Module. Then:

1. Search in the top bar for "mist hud" and click on the Install button of the module
2. Enable the module in your Game Settings under Manage Modules

OR

1. Paste the following manifest URL into the bottom Manifest URL field:

```
https://github.com/mordachai/mist-hud/releases/latest/download/module.zip
```

2. Enable the module in your Game Settings under Manage Modules

## Usage

Once installed and activated, a player's HUD appears when they select their character token, and opens on its own for their assigned character when they join. Every HUD (characters and NPCs) can also be opened from:

- the **Mist HUD** button in the token's right-click menu,
- the **HUD** button in the sheet header (it closes the sheet; the HUD's own header has the button back to the sheet),
- the keyboard shortcut **H** (selected token, or your own character; press again to fold it).

Several HUDs can be open at once, and each character's HUD reopens where you left it. In **Personal Settings**, choose which selections open the HUD and what it does when idle. Click a folded header or portrait to unfold it.

Choose your game in the City of Mist game settings: _City of Mist_ or _Otherscape_. Legends in the Mist is not supported by the HUD (yet).

![image](external_files/selectSystem.png)

## Character's HUD: Tags! Statuses! Roll!

1. Select your character token.
2. Choose TAGS (Power, Weakness, Story, Loadout) from the HUD. SCENE story tags and statuses can be used, select them normally.
    - You can mark a tag to be burned on the next roll, giving you an edge at a price as in the game rules. Burned tags cannot be selected, click on the fire icon again to "unburn" the tag and recover it.
    - Invert a weakness to be used as a _power tag_ by clicking on the double arrow icon. You can also invert story tags.
3. Choose STATUSES. Click on them to toggle if they are positive, negative, or neutral (CoM, LitM / Otherscape):
    - Yellow / Blue (+): will add their tier to the roll result
    - Red / Orange  (-): will subtract their tier from the roll result
    - No Color (0): will do nothing to the roll. If a status has no use in the next roll let it be like this

4. Click the corresponding move button on the left side of the HUD. There are moves for City of Mist and Otherscape available, depending on the selected system in the City of Mist game settings.

![image](external_files/osTags.png)

Roll results, outcomes, and move effects will be displayed on the chat. Clicking on the modifiers below the dice results shows the tags and statuses that were used. Each icon represents a type of modifier:

![image](external_files/rollSubtitles.png)

Clicking on the Tracked Outcomes (Otherscape) displays suggested tags.

![image](external_files/rollAccordion.png)

### Burning Tags

You can select tags to burn before you roll. Click on the burn icon, select other tags or statuses if needed and roll. The roll message in the chat will display the tags that were burned and the HUD will update the tags to the burned state.

City of Mist: Burn to Hit >> only one "to burn" tag is counted
![image](external_files/burnCoM.png)

Otherscape: Burn for Power >> multiple "to burn" tags are counted
![image](external_files/burnOS.png)

Click on the burn icon to toggle between the states: unburned, to burn and burned. A burned tag cannot be selected until you restore the state to unburned.


### Help & Hurt (City of Mist only)

On the side panel, use the **Help & Hurt** section to give the bonus modifier to your crew members. The arrow direction helps you remember if it's a positive (help) or negative (hurt) modifier. You must create the item on the character sheet.

![image](external_files/helpHurt.png)

When one of your companions gives you the bonus it appears on the bottom of the HUD, hover over the image to see the name.

_In Otherscape: Relationships of the crew members are done with **Story Tags**, you need to inform the player and he/she can apply the appropriate modifier using the +/- buttons at the bottom of the HUD._

### Improvements and Automatic Attention/Upgrades

When you roll using a weakness tag the hud automatically registers one point of Attention/Upgrade. Mouse over the themebook icon to check your current points (only informative).

![image](external_files/improvements.png)

When you gain an improvement a star appears on the themebook title. Open the character sheet to update your Rift (flip the themebook to locate it).

## NPC's HUD: Easy Control for the MC

**RIGHT-CLICK** any Danger/Threat token and click the **Mist HUD** button to bring their HUD up (or use the **HUD** button on the sheet).

If there is any  Description / Biography for your Danger you can click the title to reveal the text. If there isn't, this title section is hidden to save space.

![image](external_files/npcHUDs.png)

The plus signs on the Tags & Statuses section create new items for each one.
Tags have 4 states: neutral, negative, positive, burned
Statuses have 3 states: neutral, negative, and positive

Clicking on them toggle their states. **Positive and negative states affect the rolls of the players.**

**Delete any tag or status by Right Click** on them. There is no confirmation dialog or undo option, create a new one to replace wrongfully deleted ones. (Hey, fast paced has a price...)

**Edit any tag or status by Double Click** on them.

### Collective Size / Scale

![image](external_files/scale.png)

Click on the bar to set the Collective Size / Scale of the Dangers/Threats. Clicking on the label to zero it. The value will be added automatically to all statuses inflicted by this npc.

### Writing Moves: tags, statuses and limits in the text

Write your Danger/Threat moves exactly as the City of Mist system expects them. The HUD reads the same notation as the system's own sheet, so there is nothing extra to learn: what works on the sheet works on the HUD.

| You type | You get |
|----------|---------|
| `[broken window]` | A story tag you can drag onto a token |
| `[burning-3]` or `[burning 3]` | A status you can drag onto a token. Collective Size / Scale is added to the tier |
| `[on fire 2]` | Spaces in a status name become hyphens: `on-fire-2` |
| `[doom-X]` | A status with a variable tier (dropped as tier 1, edit it after) |
| `\|burning-3\|` | A status, with the tier exactly as written (no Collective Size) |
| `\|\|burning-3\|\|` | Same, flagged as auto-apply |
| `{only the MC sees this}` | Text hidden from players |
| `$name` | The Danger's name |
| `$pr0`, `$pr1`, `$pr2` | The Danger's pronouns, as set on its sheet |

Anything inside brackets that ends in a number (or `X`) is a status; anything else is a story tag.

**Options** go before a colon inside the brackets, and can be combined with commas, like `[t,i:stunned-2]`:

| Option | Meaning |
|--------|---------|
| `i` | Ignore Collective Size / Scale for this status |
| `t` | Temporary |
| `p` | Permanent |
| `s` | Scene tag/status |
| `a` | Auto-apply |

**Move Header.** The HUD follows the header chosen in the system: the _Danger Move starting text_ world setting, or the _Move Header_ option of each individual move.

- **Symbols:** › for soft moves, » for hard moves, and an icon for intrusions, custom, downtime and enter-scene moves.
- **Text:** the system's phrases, like "As a soft move, _Name_ ...". Write the description so it continues that sentence.
- **None:** just your text.

**HUD extras** (these work on the HUD only, not on the system sheet):

- `[hurt:4]` shows a limit.
- `(gain wounded-2)` shows a status with the Collective Size / Scale added.

### Otherscape and LitM Threat Moves How to:

Choosing the right type of moves in your Danger sheet will present them with the correct format when the active system is Otherscape. Check below:

![image](external_files/osMovesSystem.png)

- **Limits:** Intrusions >> the battery icon will be added automatically
- **Specials:** Hard Moves >> don't forget the move name
- **Threats:** Soft Moves >> the › marker is added automatically
- **Consequences:** Soft Move submove (click on the + inside the parent Soft Move/Threat) >> the » marker is added automatically
- **Might (_LitM only_):** Custom moves >> check the table below to learn how to display the correct icon and the description text you want

| Input Syntax | Icon Type | Example Input | Rendered Output |
|--------------|-----------|---------------|-----------------|
| `--G--` | Greatness | `--G-- Mighty Strike` | ![greatness-color_litm_icn](https://github.com/user-attachments/assets/aa747c43-35f3-43da-bb02-e30a14805cd0) Mighty Strike |
| `--A--` | Adventure | `--A-- Swift Movement` | ![adventure-color_litm_icn](https://github.com/user-attachments/assets/2a02c1f1-944f-43df-b4c2-203e464dbe84) Swift Movement |
| `--O--` | Origin | `--O-- Old Wisdom` | ![origin-color_litm_icn](https://github.com/user-attachments/assets/d27523ca-7574-4ea6-a105-2f992f8a03cd) Old Wisdom | 

The text of a Might runs until the next comma or line break. Tags, statuses and the rest of the notation above work inside it too, like `--G-- Crushing Blow [stunned-2]`.


![image](external_files/OsMoves.png)

_City of Mist Dangers don't need any of this: moves are grouped by type (Soft Move, Hard Moves, Intrusions...) and follow the Move Header as described above._

## Statuses MC Screen

There is a list statuses organized by categories. Click on the List button on the Token Controls to activate it. You can drag and drop the statuses from the list on any token to assign it to it.

![image](external_files/statusList.png)

If you want to create your own list of statuses, you can click on the **Get Sample** button to export an example CSV (Comma Separated Values). Fill it with your own data, save it, and import the CSV using the **Import CSV button**, this will replace the default list. Remember that you need to keep the first line, or header, as is: 

**category,status_type,tier_1,tier_2,tier_3,tier_4,tier_5,tier_6**

If you want to go back to the default list use the **Reset** button.

## NPC Influence Viewer

Clicking on the skull icon in the Token Controls displays the NPC Influence Viewer. It displays the total value of the current influence of your Dangers/Threats over the PCs rolls. There are two tabs: one displays only NPCs influencing the scene and the other displays all the NPCs on the scene.

![image](external_files/npcInfluence.png)

- Token tag: means the NPC is not sharing data with the other instances (Link Actor Data is off)
- Scale tag: shows the current Collective size / Scale of the threat.
- Click on the image automatically selects and pans your view to the NPC on the game map.

If for any reason the player's rolls are not using the correct value click on **Sync Scene** to update the rolls modifiers. To update the viewer with the actual values click on the **Refresh** button.

## Settings

- **Personal Settings** controls automatic HUD opening, idle behavior, move buttons and dice appearance. Dice appearance is available with Dice So Nice. Open these preferences from Module Settings or the HUD menu.
- **World Settings** lets the GM choose player/crew sheets and NPC/danger sheets independently. For example, choose **System sheet** for players and **Mist Engine Cards** for NPCs. The token drop animation switch applies to tags and statuses.
- **Mist Engine look for system sheets, chat and dialogs**: while Mist HUD is enabled, it keeps the system's **Visual Style** on **External Style (requires Module)**. The system resets Visual Style when **Game System** changes; Mist HUD (the active GM's client) sets it back and shows a notice. To use the system's own styles, disable Mist HUD.
- Adjust HUD width in the HUD header, reading size in the card sheet menu, and the Hero Shot mask in the portrait editor. The status browser groups multiple categories automatically. NPC HUD sections remember your choice.

## Compendiums

![image](external_files/compendium.png)

Drag and drop them on your hotbar if you want or just execute them from the compendiums. The _Load Moves for All_ and _Set Macros Ownership_ allow the MC to fast assign the macros to the players when your group uses hotbar macros.
 
### Dynamite Rolls and Dynamite Move Control Panel (City of Mist only)

If your next roll can be Dynamite, click first on the _Is Dynamite!_ button then on the roll button. If you got 12+ the correct outcome will appear in the chat roll. When you have an improvement that makes a move Dynamite check if you have it correctly assigned in your Improvements section of the character sheet. In this case, the effect will be automatic, no need to activate the button first.

Now, if one of the Rifts movements is always Dynamite the MC can toggle this by using the **Dynamite Move Control Panel** macro in the compendiums.

![image](external_files/dynamitePanel.png)

## Known Issues

- The NPC Influence viewer not always displays the updated values. Use the buttons there to solve this issue.
- Help and Hurt bonuses only works correctly between players, but not if thye MC do the roll. the players must have the correct ownership of the character and also need to have limited ownership of the others.

## Compatibility

This module is designed for Foundry VTT version 12.

## License

This project is licensed under the MIT License. Check the LICENSE file for more details.
