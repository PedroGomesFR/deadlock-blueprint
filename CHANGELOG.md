# Changelog

## [Unreleased]

### New
- **Buy advice that follows the game's phase, at equal souls.** The win rates the app used flattered late, expensive items: players already ahead buy them sooner and win more anyway (Infernus at 20–30 min: Boundless Spirit 54.5 % plain, 50.8 % once that is taken out). The app now uses each item's win rate in the phase it is bought (0–9, 9–20, 20–30, 30+ min), corrected for the souls the buyer had (deadlock-api.com's `item-flow-stats`).
  - Once your build is done, the next items are the ones that win most in the current phase for your hero, no longer simply the most bought.
  - **Your build adapts when an item comes too late.** A build item you have not bought yet, that wins clearly less when bought this late, is replaced by a better item of the same shop category ("Replaces …" on its card), or goes to the end of the list ("Too late for it now"). Haze at 25 min: Burst Fire is replaced by Spiritual Overflow (+7.8 points at equal souls). At most 3 replacements per match, kept for the match, so the build you chose stays recognizable.
  - **What the enemies call for is never taken out**: an item that answers one of the enemies in front of you (the counters, and each enemy's best counters) is never replaced nor pushed back.
  - **Your build adapts to the enemy team.** Once 4 enemies are known, a build item that does badly against this team is replaced by an item of the same shop category and tier that does at least 3 points better against it ("Replaces … against this enemy team"). Ivy against a team where Healbane does nothing: Healing Nova instead.
- **Counters come from the numbers first.** For every item your hero buys, the app now knows how it does against each enemy, compared with the items bought at the same time of the game, all heroes together, then your hero's own games. A counter from an enemy's type ("healer" → Healbane) is left out when the numbers say it does nothing for your hero against that enemy: Healbane did +0.3 points against Lady Geist across all heroes, regeneration items +3 to +4.
  - **"Where your build is heading"**: under the spike bars (and in the overlay), the next big items of your build, replacements marked ⇄.
  - "Why this item?" shows that win rate for the current phase.
- **The app reads every player's items on the scoreboard (TAB, also shown while you are dead)**, the only screen where the enemies' items are visible. Each enemy's card under "Counter the enemies" shows the items they had the last time you held TAB. Read on real scoreboards at 1080p and 1440p, and on simulated ultrawide and 16:10 captures. A "Hold TAB 2 s" reminder shows next to the match clock (main window and overlay) when the scoreboard has not been seen for 3 minutes. With game logs on, the app keeps a picture of the scoreboard every 5 s while it is open (`tab_*.jpg`).

### Fixed
- **A new match was sometimes missed**, so the last match's items stayed "owned", then all left at once and counted as sold. The app now also sees a new match when the match clock starts over after the end screen or menus (even against the same enemies), and when a full enemy team shares only half its heroes with the last one. Picking another hero by hand clears the items too.
- **Items you still had were marked as sold**, and never suggested again that match:
  - an active item on cooldown can look like an empty slot for several seconds (Grit, Ethereal Shift, Cultist Sacrifice): it now waits ~10 s, unless another item has taken its slot;
  - an unreadable slot now counts as the missing item of the same shop category;
  - 3 items or more leaving within 5 s (a missed new match, another player's inventory) are never a sale;
  - a component used by an upgrade is never a sale;
  - while the scoreboard (TAB) is open, the inventory it hides is no longer read;
  - a teammate's inventory, seen while watching them, is ignored when 3 unknown items show up at once.
- **A scoreboard column drawn lower than the others was not read** (Deadman Danny's items in a 1440p match): each column's first row is now found on its own.
- **The weekly data update read 40 times less**: one request per hero instead of one per enemy for the items against each enemy (~2.6 GB a week instead of ~104 GB, more than the API's hourly budget).
- **The weekly data update gave up on a busy API** (2026-11-16): it now waits as long as the API asks (`Retry-After`, or the end of the rate-limit window) before trying again.

## [2.1.4] — 2026-11-06

### Fixed
- **Nurse Harrow was never recognized** in the top bar: her stored portrait was a close-up of her face instead of the hero card the app compares the portraits to. Thanks to [@australium7](https://github.com/australium7) ([#17](https://github.com/PedroGomesFR/deadlock-blueprint/issues/17)).
- **Heroes at critical HP mixed up the lineups and counted as dead**: at critical HP, a hero's portrait turns red under a red "CRITICAL" banner. It was often read as another hero (4 of the 9 such portraits of our recorded games), and half the time its red glow passed for a respawn timer, so "Now" counted the hero as dead (for example "push, they are down 3"). These portraits are now recognized: they no longer count toward the lineups, and the hero stays alive.

## [2.1.3] — 2026-11-05

### Fixed
- **A 16:10 or 4:3 game stretched to a 16:9 screen was still not read** (2304×1440 stretched to 2560×1440, [#17](https://github.com/PedroGomesFR/deadlock-blueprint/issues/17)): 2.1.1 expected the game to shrink its HUD to fit the 16:10 width, but the game sizes its HUD by the screen's height. Stretched, the HUD keeps its height and only gets 11 % wider (a third wider in 4:3), so the portraits were read in the wrong places. The app now detects the stretching from the portraits at the top of the screen, which only match where the stretched layout puts them. Between black bars, the items and souls are now read too (the inventory starts after the left bar). A native 16:10 capture with the HUD sized this way is also read. Checked on simulated captures, not yet on a real one. Frame by frame, games that fill a 16:9 screen are read exactly as before. Thanks again to [@australium7](https://github.com/australium7) for testing 2.1.1.

## [2.1.1] — 2026-11-04

### Fixed
- **A 16:10 or 4:3 game on a 16:9 screen was not read** (2304×1440 on a 2560×1440 screen, [#17](https://github.com/PedroGomesFR/deadlock-blueprint/issues/17)): the capture is 16:9 but the game's HUD is the 16:10 one, stretched to the screen's width or shown between black bars. The app read it as a 16:9 HUD: half the portraits were missed or read as another hero, and the items and souls were not read at all. It now tells these layouts apart by the height of the score boxes at the top of the screen, then by the souls counter. Checked on simulated captures of these layouts (16:10 and 4:3, stretched and between black bars, shop open), not yet on a real one: if it still fails for you, please [report it](https://github.com/PedroGomesFR/deadlock-blueprint/issues/new?template=bug_report.yml) with a game log. Games that fill a 16:9 screen are read exactly as before. Thanks to [@australium7](https://github.com/australium7) for the report.

## [2.1.0] — 2026-11-03

A new look for the whole app, and an Active build page that fits on one screen. Thanks to [@roroos](https://github.com/roroos) ([#14](https://github.com/PedroGomesFR/deadlock-blueprint/pull/14), [#15](https://github.com/PedroGomesFR/deadlock-blueprint/pull/15), [#16](https://github.com/PedroGomesFR/deadlock-blueprint/pull/16)).

### New
- **Active build as a command center**: the page now fits on one screen at 1080p and 1440p, in the order you look at it during a match.
  - One line at the top with the clock, the laning or teamfight phase, the Mid Boss (and its "taken" button) and your souls.
  - From 1280 px wide, two columns: **Buy next** on the left (spike bars, purchase #1 large, #2–#4 as rows, up to #6 on demand), **Now** and **Counter the enemies** on the right.
  - Enemies are small chips coloured by whether to avoid or focus them. One is open at a time, with their ultimate, their best counters and the fed button; by default, the first live enemy to focus.
  - Ability order, counter items, the build's phases and your owned items are in a folded section.
- **Interface size** in Settings: Auto, 100, 115 or 130 %. Auto picks 115 % on screens 2,400 px wide or more.
- **Deadlock's own fonts** for titles and names, bundled with the app (it no longer loads fonts from the internet).

### Changed
- **One meaning per colour**: amber is what to act on (purchase #1, the open tab, the enemy to focus), red is danger, teal is souls, green only marks small "affordable" or "done" signals, and the Weapon / Vitality / Spirit colours only mark item categories. Matchup danger is now neutral when low, amber when medium, red when high or extreme (before, always red).
- **Safer buying**: "Skip" is now a real button (clicking a card no longer marks it bought) and shows a notice with **Undo**. "Reset" is now **New match** and needs a second click within 4 seconds, since it clears your owned and sold items, the fed enemies and the Mid Boss.
- Less small text: help paragraphs and purchase statistics are behind an ⓘ. Clearer labels ("Enemies: 2 in lane · 4 other", "Auto-detect", "Buy next", "New match") in English, French and Italian.
- Keyboard and screen readers: Escape closes dialogs and pickers, focus is visible, toggles say whether they are on, icon buttons have labels.
- New screenshots in the README.

## [2.0.3] — 2026-10-31

### Changed
- **The list goes on after your build**: the meta builds stop at 18 items, with a single 6,400 item for most heroes, so "Buy right now" ran dry late in the game (in 250 of 264 simulated games, at about 40,000 souls spent). Once your build is done it now goes on with its situational items and the late items your hero's high-rank players buy ("Late game: after the build"), such as Juggernaut or Witchmail for Rat King, most picked first. With a full inventory, they only replace a weaker item.
- **No more lanes after 10 minutes**: from 10:00 everyone roams with the team, so the app stops reasoning in lanes. The "Now" orders no longer say "push your lane", "your partner is dead" or "go help a lane"; every enemy is rated from your whole-game win rate against them and weighs the same in the counters; the enemy cards are sorted by danger (fed, avoid, even, focus) instead of lane first. A "🛣 Laning" / "⚔ Teamfights" label next to the clock shows which phase the app is in.
- **Your souls**: a reading with a digit added or dropped by the text recognition (2,472 read as 24,388, 3,312 as 331) is no longer shown: a big jump is only taken once the next reading agrees, or after 2 seconds. On a recorded 40-minute game, souls were shown 3 times too high or too low 10 times out of 2,192 readings instead of 32.
- The game log (opt-in) now keeps the full image at the captured size every minute when the capture is not 1920×1080, and writes the capture size, so the scanner can be checked on a real 2K or 4K image.

### Fixed
- **An item you sold came back at once in "Buy right now"**, often with "Sell" another item of the same tier. Items you sell are now remembered for the match and never suggested again (nor the items they were built from). An item turned into an upgrade is not a sale. Buy it back, or mark it by hand, and it counts again. In simulated games, a sold item came back among the 6 cards after 1,003 of 1,274 sales; now never.
- **Items not recognized at 2560×1440 (2K)**: Deadlock places the item slots 82 px apart at 1440p, not exactly 4/3 of their 1080p spacing, so the last columns were read 2-3 px off (Spirit Burn and Spirit Rend stayed unknown on real 2K captures). Captures that are not 1920×1080 now read each slot at both spacings and keep the better match. 1080p is unchanged.
- With a full inventory, a strong item outside your build (the first one to sell) could hide every lower-tier item of your build from "Buy right now".

## [2.0.2] — 2026-10-30

### New
- **Investment spikes**: owned items in one shop category (Weapon, Spirit, Vitality) give a bonus at fixed soul totals, the biggest at **4,800**. Good builds and high-rank players take one category to 4,800, then the next, then the last. A line above "Buy right now" now shows the three categories in your build's order, the souls in each, and when players usually have each spike ("most players have it by 12 min"). An item that finishes the next spike says so ("Reaches the 4,800 Spirit spike", "Last 800 souls to…"). The overlay shows the next spike. Thanks to [@roroos](https://github.com/roroos) ([#11](https://github.com/PedroGomesFR/deadlock-blueprint/pull/11)).

### Changed
- **Buy right now helps you reach the spikes**: when the #2 or #3 finishes the next 4,800 spike and players usually buy it within 2 minutes of the #1, it moves to #1. It never moves above an item bought in 70% of your hero's games. Thanks to [@roroos](https://github.com/roroos) ([#12](https://github.com/PedroGomesFR/deadlock-blueprint/pull/12)).
- **"Sell X" never breaks a spike you have**: with a full inventory, the app no longer suggests selling the item that holds a category at 4,800 (it did in 9% of simulated games). Thanks to [@roroos](https://github.com/roroos) ([#12](https://github.com/PedroGomesFR/deadlock-blueprint/pull/12)).
- **Counters come when you need them**: before, a lane counter was in the list in almost every game, and usually came up after laning was over. Now lane counters only show up against a real lane threat (an opponent you usually lose to, one marked fed, or a hard lane), right after your build's first two items, and cheap ones leave the list once laning ends (10 min). Team counters wait for your first 4,800 spike (or 14 min). Counters against a fed enemy come first. No counter is suggested against an enemy your build already answers. In 1,760 simulated games, lane counters came at 1,600 souls spent instead of 12,000. Thanks to [@roroos](https://github.com/roroos) ([#13](https://github.com/PedroGomesFR/deadlock-blueprint/pull/13)).
- New screenshots in the README ([#10](https://github.com/PedroGomesFR/deadlock-blueprint/issues/10)).

### Fixed
- **The #1 locked at the end of a game stayed #1 at the start of the next one** (a late Tier III item at 0 items): it is now released when a new match starts. Thanks to [@roroos](https://github.com/roroos) ([#13](https://github.com/PedroGomesFR/deadlock-blueprint/pull/13)).
- "3 enemies dead against 1 allies" → "1 ally" in the "Now" orders (French, English, Italian).

## [2.0.1] — 2026-10-29

### New
- **Street Brawl tab**: helps with the item picks of the Street Brawl mode. At the start of each round the game offers three cards and a re-roll; the tab reads that screen on its own and says which card to take ("Take Close Quarters", "Close call: Extra Spirit or Melee Lifesteal"), or to **re-roll** when the best card is worth less than a re-roll. Cards are ranked for your hero from Street Brawl games: each item against the other items of its tier, what a higher tier is worth, and what its upgrades add. It reads rare, enhanced, legendary and two-item cards, the pick of the round and the re-rolls left, the items you already own (they come last), the round, the end of the game and your hero. It also shows the ability upgrades to take each round, and where to imbue. The normal scan is paused while the tab is open. **Only tested at 2560×1440 (16:9)**: other resolutions are not measured yet, and the tab says so for captures that are not 16:9. Thanks to [@roroos](https://github.com/roroos) ([#9](https://github.com/PedroGomesFR/deadlock-blueprint/pull/9)).

## [2.0.0] — 2026-10-27

The app no longer only tells you what to buy: it now tells you **what to do right now** and **how to beat each enemy**. This version also includes everything planned for 1.4.8, which was never published.

### New
- **Now**: a new section at the top of the main window and of the overlay says what to do right now, from who is dead on each side (the respawn timers of the portraits at the top of the screen), your souls and your matchups. For example: "Buy Mystic Burst: you have the souls", "Farm: 450 souls short of Mystic Burst", "4 enemies dead against 1 ally: push, take a guardian or an objective", "Play safe: 3 allies dead", "Go help York Avenue: Vindicta is alone against Apollo and Warden", "Paige and Wraith are dead: push your lane", "Focus Haze first: you win 56% of your games against them", "Avoid 1v1s against Warden". Each order shows the **portraits** of the heroes it names, so you see at a glance who it is. The app does not see the map (positions, health, objectives), so these orders are only about who is alive in each lane, the match clock and the team souls.
- **Mid Boss**: "Take the Mid Boss with your team" when your team has the advantage (3 enemies dead and 2 more than allies, or a soul lead with 2 more enemies dead), after 10:00. The app can't see whether it is alive: click **Mid Boss taken** when a team kills it, and it counts its respawn (7, then 6, then 5 min) with a timer.
- **Team souls**: the app reads the match clock and both teams' souls at the top of the screen. "Your team is 10k souls behind: stay grouped, farm" or "10k souls ahead: force the guardians and objectives".
- **Counter the enemies**: one card per enemy in the main window, with their portrait, whether to avoid or focus them, whether they are dead, their ultimate (icon and name), and the 3 best items against them with the reason ("Immunity to Wraith's bullets", "+1.9 pts win rate against Paige"…). Click a card to mark that enemy fed.
- **Who to avoid, who to focus**: each enemy is now rated from your hero's real win rate against them in high-rank games (in lane for your lane opponents): **Avoid 1v1s**, **Even** or **Focus**, with the numbers ("You win 44.9% of games laning against them, usually 47.8%"). The danger level comes from it too: before, it only depended on what the enemy does (any enemy with crowd control was "High"), whatever hero you played. Shown in the Matchups tab, on the enemy cards and in the "Now" orders.
- **Lane outlook and duo**: the Matchups tab says whether your lane is hard, even or favourable against your opponents, and how your hero does with your lane partner.
- **Items that win against each enemy**: the counters now include the items that win more than usual for your hero when that enemy is on the other team ("+2.1 pts win rate against Haze"), on top of the anti-heal / resist / CC-immunity rules.
- **Mark an enemy as fed**: click their card (or "Mark fed" in the Matchups tab). Their counters come first, they are always "Avoid 1v1s", and the "Now" orders tell you to focus them in fights. Cleared at the next match.
- **Where to imbue**: an imbue item now shows the ability most players put it on ("Imbue on Napalm 53%"), from the week's most popular published builds. Thanks to [@roroos](https://github.com/roroos) ([#7](https://github.com/PedroGomesFR/deadlock-blueprint/pull/7)).

### Changed
- **Buy right now** follows the moment high-rank players usually buy each item, instead of the build's fixed order: an item bought around 23:00 no longer sits above items bought around 15:00. Thanks to [@roroos](https://github.com/roroos) ([#6](https://github.com/PedroGomesFR/deadlock-blueprint/pull/6)).
- **Counters no longer take over the purchase list**: at most one Tier I-II and one Tier III-IV counter are added to it, and only those that answer your lane opponent or at least two enemies (one Bebop on the other side was enough to put Spirit Resilience at #1). The counters panel is unchanged. Thanks to [@roroos](https://github.com/roroos) ([#6](https://github.com/PedroGomesFR/deadlock-blueprint/pull/6)).
- On the overlay, the "Now" orders replace the "Avoid · Focus" line.

### Fixed
- **Some items you bought stayed "unknown"** at 2560×1440 (Spirit Resilience, Greater Expansion): a match slightly above the limit is now accepted when it clearly beats every other item. Thanks to [@roroos](https://github.com/roroos) ([#8](https://github.com/PedroGomesFR/deadlock-blueprint/pull/8)).
- A component consumed by an upgrade you own (Mystic Expansion once you have Greater Expansion) no longer shows as missing in the counters list and the build columns. Thanks to [@roroos](https://github.com/roroos) ([#6](https://github.com/PedroGomesFR/deadlock-blueprint/pull/6)).

### Thanks
Thanks to everyone who contributed to this version and the ones before it: [@roroos](https://github.com/roroos) (#5, #6, #7, #8), [@vshtykhnov](https://github.com/vshtykhnov) (#3), and the players who suggested features and reported problems in the issues.

## [1.4.7] — 2026-10-26

### Fixed
- **Items you bought are recognised again without HDR.** The HDR correction of 1.4.6 made some items you had bought go unrecognised on screens without HDR, so they stayed in "Buy right now". It is removed for now: with Windows HDR on, the app detects nothing again. Turn HDR off while playing (Settings › Display › Use HDR) until HDR is supported properly.

## [1.4.6] — 2026-10-26

### Fixed
- **The app now works with Windows HDR turned on.** With HDR, the screen capture does not give the colours the game shows (darker, or too bright and washed out, depending on the "SDR content brightness" setting of Windows): the app saw no match at all, so no hero, no lineups and no items. It now recognises an HDR capture from the colours of the score boxes at the top of the screen and corrects it. On a real HDR capture, everything is read as without HDR. With a high "SDR content brightness", the capture itself loses the brightest details: some portraits are not read on every frame (the lineups are voted over the whole match anyway), and from about 320 nits some items too. If detection stays incomplete, lower that setting (Settings › Display › HDR) or turn HDR off while playing.

### New
- **Nurse Harrow** is in the hero list (guide, abilities, builds and counters): the hero was missing, so the app could not show or detect them. Thanks to [@roroos](https://github.com/roroos) ([#5](https://github.com/PedroGomesFR/deadlock-blueprint/pull/5)).

## [1.4.5] — 2026-10-23

### Fixed
- **A counter item that is also in your build now says why it counters your enemies.** When an item was both in the build and recommended against your opponents (Healbane against a healer, Reactive Barrier against a hook…), the card showed the generic build text ("End of the early lane phase") instead of "[LANE] Anti-heal (-40%) against Solomon", and it was not highlighted as a counter. The purchase order is unchanged. Thanks to [@vshtykhnov](https://github.com/vshtykhnov) ([#3](https://github.com/PedroGomesFR/deadlock-blueprint/pull/3)).

## [1.4.4] — 2026-10-23

### Fixed
- **The overlay could no longer be moved, resized or set** since 1.4.3, which stopped it from taking the focus (so clicking it no longer muted the game). It now has an **arrange mode**: its ⚙ button or <kbd>Alt</kbd> + <kbd>K</kbd> gives it the focus, like before 1.4.3, to drag its header, resize it from its new ↙ corner and set its opacity and size. Click the game (or press <kbd>Alt</kbd> + <kbd>K</kbd> again) to go back: the game gets the focus back. The copy buttons still never take the focus.
- Resizing the overlay from its edges barely worked even before: they are in its transparent margin, which lets clicks through to the game. The ↙ corner replaces them.

## [1.4.3] — 2026-10-21

### Fixed
- **Clicking the overlay sent the game to the background** (its audio stopped, as after an alt-tab): the overlay window took the focus. It no longer takes it, so its buttons (copy, settings) work while Deadlock stays in front.

## [1.4.2] — 2026-10-20

Interface improvements suggested by a player in the issues.

### New
- **Italian interface** (Italiano), chosen automatically on an Italian system. Item and ability names, descriptions and stats use the official Italian texts of the game, and the hero guides are translated, with the game's own item and ability names.
- **Overlay settings** (⚙ in its header): **opacity**, so it hides less of the minimap, and **size** (100 / 85 / 70 %). The window shrinks with it, so the empty part never catches your clicks.
- **Copy the item name** (button next to each recommendation), to paste it into the shop search. It only writes to the clipboard: nothing is typed into the game.

### Changed
- **Less to read in the middle of a fight**: bigger item icons, and the shop tab shown as its colour and icon plus "Vitality · Tier II" instead of "SHOP: VITALITY TAB (Green) / Tier II (1,600 souls)". The full sentence is still in the tooltip, and the price is shown once.
- **Consistent text sizes**: the interface now uses four text sizes instead of six, and the smallest is 11 px (some overlay labels were 9 px).
- In ghost mode the overlay hides its buttons (settings, copy), which clicks could not reach anyway; its banner says that <kbd>Alt</kbd>+<kbd>L</kbd> brings them back.
- French: the spirit category is now called "Esprit", as in the game.
- Weekly builds and item data refreshed.

## [1.4.1] — 2026-10-20

### Fixed
- **Your hero kept changing and your items were wiped every few seconds** when the app could not find your highlighted portrait (Rat King: his crown covers the corners it looked at). The hero then came from the ability icons, which read Rat King as Pocket or Paradox, and every switch wiped the owned items. Your portrait is now found from the edges of its frame, which hero art does not cover, and the ability icons can no longer switch between heroes.
- **A hero locked from the previous match made the app ignore your inventory for the whole next match** (your new hero's portrait was taken for a teammate you were spectating). The new match is now detected, and your new hero locked.
- The scan could stop for good if opening the capture of the game window never answered, and one failed opening switched the app to the heavy thumbnail capture until it was restarted. It now gives up after 5 s and tries again.
- The capture uses the same Windows capture as before 1.4.0 again (1.4.0 switched to Windows.Graphics.Capture, which draws a yellow border around the game on Windows 10).

### Changed
- Captures larger than 2560×1600 are scaled down while captured (4K: 2560×1440): the scanner reads at 1920×1080 anyway, and a 4K frame cost four times the work.
- 16:10, ultrawide, 4:3 and windowed with borders are marked as experimental: their layouts have only been checked on simulated frames.
- Game logs: the full image of a capture that is not 16:9 is saved as captured, to show where its HUD really is.

## [1.4.0] — 2026-10-19

First public version.

### New
- **English interface**, with a French / English switch (it follows the system language on first launch). Item names, descriptions and stats come from the official game data in both languages, and the hand-written hero guides are translated.
- **Why this item?** Each recommendation shows how often high-rank players of your hero buy it, their win rate with it, and when they usually buy it.
- **Automatic updates**: a new installer updates itself. The portable exe shows a notice with a download link.
- **Builds stay up to date on their own**: the meta builds and the item catalogue are refreshed every week and downloaded at launch, so a Deadlock patch no longer needs a new release.
- **Report a problem** (Diagnostics or Settings): creates a .zip with the system info and, if you want, your last game log, then opens a pre-filled GitHub issue.
- **Settings**: language, game logs, updates, about.
- **All screen sizes & formats supported**: 720p, 1080p, 2K (`2560×1440`, `2560×1600`, `3440×1440`), 4K (`3840×2160`), 16:9, 16:10, ultrawide 21:9 / 32:9, High-DPI Windows scaling (125% / 150% / 200%), and windowed mode with borders. A hint appears when Deadlock is open but no in-game HUD has been recognized for several minutes.
- The **Diagnostics** tab now shows what the scanner reads, live: capture, portraits slot by slot, inventory slot by slot.

### Detection
- **Lineups are voted slot by slot over the whole match.** On recorded games, 95–97% of the portrait readings are right, and the voted lineups had all 12 heroes right. Before, the enemy list changed every few seconds.
- **Dead heroes** (respawn timer over a grey portrait) are no longer read as a random hero.
- **Rat King and Deadman Danny** were missing. Rat King was read as Solomon or Warden.
- A new match is only detected in the first 3 minutes after leaving the game screens. A late first lineup could wipe your items in the middle of a match.
- Item stats come from the current game data.
- **The OCR model is bundled**: souls are read offline, with no request to a CDN.

### Privacy & security
- **Game logs are now opt-in** (off by default), stay on your PC and can be deleted from Settings.
- Content-Security-Policy on the application pages.

### Project
- Tests: buying rules, match rules, three recorded games replayed through the rules, translations, and a vision regression of the real scanner on saved game frames.
- Releases are built by GitHub Actions from the tagged sources, with SHA-256 checksums and VirusTotal links. CI runs on every push.
- MIT licence, third-party notice (Valve, deadlock-api.com), issue templates, contributor guide.

## [1.3.2] — 2026-10-19
- Game logs (journal + HUD captures) to replay a match and recalibrate the scanner.
- Inventory read with the shop open, items on cooldown, padlocked slots.
- Death cam and spectating ignored (killer's inventory, other heroes' portraits).
- Fixes: false "new match" when enemies die, items dropped by the shop's fade-out, own portrait on the Sapphire side.

## [1.2.0]
- Single video stream capture: about 130 MB of RAM for the main process instead of 600 MB, and up to several GB on PCs with many windows.

## [1.1.0], [1.0.0]
- First versions (French interface).
