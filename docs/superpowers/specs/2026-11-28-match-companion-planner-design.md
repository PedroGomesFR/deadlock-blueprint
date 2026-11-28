# Match companion, part 1: the build planner

Status: implemented (part 1). Date: 2026-11-28.

## Goal

The buy tab follows the active build (the meta build by default) and adds counters, 4,800 spikes and, since the
per-phase statistics, late items and late-buy demotion around it. The build itself never changes during a match.

The match companion adapts the build to each game: the next purchases, scored for the current state of the match, and
a line showing where the build is heading, updated during the match. The meta stays the backbone: the companion only
departs from it on evidence, and every departure says why on its card.

This document covers part 1, the **planner**: the engine that adjusts the build, with the data the app already has.
The later parts each add a new source of evidence to it, without changing the engine:

| Part | Evidence | Status |
| --- | --- | --- |
| 1. Planner | Item win rate by game phase at equal souls (`itemPhaseStats.ts`) | this document |
| 2. Enemies | Items' effect against each enemy (`enemyItemLifts`), team swaps, counters from the numbers | done, see below |
| 3. Team lead | Item win rate when the team is behind or ahead (data lake, no rank filter) | later, to be measured |
| 4. Live queries | Statistics for this exact match from deadlock-api.com during the game | later, needs the maintainers' agreement |

## Why the planner and the queue stay separate

Three approaches were weighed:

- **A. Planner + queue (chosen).** A pure function adjusts the active build; the existing buy queue
  (`computeBuyQueue`) runs on the adjusted build. "Which items" and "in what order, with which slots" stay apart. The
  queue keeps everything it does well (inventory, sales, 4,800 spikes, key core items, counter timing) and its 264
  simulated games stay valid.
- **B. One score for every candidate at every purchase.** One model, but it rewrites the most tested part of the app,
  and with "meta + proven departures" the score would spend its time imitating the meta.
- **C. Precomputed build variants per hero** (anti-heal, anti-spirit...). Simple at runtime, but frozen: it reacts
  neither to the phase nor to the team lead.

## The planner

`src/services/buildPlanner.ts`, a pure function (no React, no `localStorage`), tested like the buy queue.

```ts
planBuild(input: PlannerInput): BuildPlan
```

**Input**

- `build`: the active build (`HeroBuildArchetype`: Build #1 meta, #2 published or a hand-written one).
- The match: `phase` (of the clock when read, otherwise estimated from the souls spent, `estimateClockS`),
  `ownedItems`, `soldItems`, `lockedItemId` (the locked #1), `enemyCounters` (the items that answer one of the current
  enemies: `generateTacticalPlan`'s counters and each enemy's best counters) and `previousSwaps` (the replacements
  already made this match).
- Evidence, as lookup functions so that parts 2-4 plug in without touching the planner. Part 1 has one:
  `phaseStat(itemId, phase)` → `{ lift, games }` (`getItemPhaseStat`), and the hero's candidate items: the items its
  players buy in at least 2 % of their games (`itemStats`), with `stat(itemId)` → `{ pickRate, buyTimeS }`.

**Output**

```ts
interface BuildPlan {
  build: HeroBuildArchetype;          // same shape as the input: the queue uses it as is
  swaps: PlanSwap[];                  // { fromId, toId, phase, gain }: one item replaced by another
  demoted: PlanDeparture[];           // { itemId, phase, lift }: left for the end of the queue
  heading: string[];                  // the plan's next big items (Tier III-IV), at most 4, not owned
}
```

**What it does in part 1: late-buy departures only**

An item of the plan, not owned, whose usual phase is past (`phaseAt(buyTimeS) < phaseAt(nowS)`) is judged in the
current phase:

1. **Replaced** when it does at least **2 points worse** than the phase's usual item, on at least **300 games**
   (`LATE_BUY_MAX_LIFT`, `LATE_BUY_MIN_GAMES`, unchanged from step 1), and a candidate does at least **3 points
   better** than it in that phase (`SWAP_MIN_GAIN`), also on 300 games or more. A candidate is in the **same shop
   category** (weapon, vitality, spirit: the 4,800 spikes stay where they were), of the **same tier or higher**, bought
   in at least 2 % of the hero's games, not already in the plan, not owned, not sold. The best candidate wins.
   Example, Haze at 20-30 min (Oracle+, smoothed): Slowing Hex −5.5 points on 2,119 games → Mercurial Magnum +4.4 on
   5,337 games, a 9.9-point gain.
2. **Demoted** otherwise: it goes to the end of the queue, as `demoteLateBuys` does today. `demoteLateBuys` moves from
   `buyQueue.ts` into the planner, and `computeBuyQueue` no longer calls it.
3. **Counters are not judged here.** These win rates are over all games, and a counter is bought because an enemy
   calls for it: Healbane bought late is bought against healers, in games that are often going badly already. A
   first version dropped the counters that failed the test (858 counter-steps out of the queue over the 264 simulated
   games): the opposite of a companion that follows the enemies. Part 2 judges them on the games against that enemy.
4. **Key core items** (bought in 70 %+ of the hero's games) are no longer exempt, but need **1,000 games** in that
   phase (`KEY_CORE_MIN_GAMES`). Their protection was about counters not overtaking them, not about keeping them when
   they come too late (Infernus at 20-30 min: Swift Striker −3.8 points on 1,253 games).

**A clean build, coherent for the hero**

The plan must still read as this hero's build, not as a list of statistics:

- A candidate is bought in at least **5 %** of the hero's games (`SWAP_MIN_PICK_RATE`), not the 2 % of `itemStats`:
  no item the hero's players almost never buy.
- Same shop category as the item it replaces: the build's weapon / vitality / spirit balance and its 4,800 spikes
  stay as they were (a spirit Infernus stays a spirit Infernus).
- At most **3 swaps per match** (`MAX_SWAPS_PER_MATCH`); beyond, a late item is only demoted. The build the player
  chose stays recognizable.

**Fluid and fast**

- Nothing runs at the scan rate (350 ms): the plan is recomputed only when its inputs change (see "Stability").
- No network during the match: the evidence is the data already loaded at startup.
- `planBuild` is synchronous and cheap: every statistic is read by key in the data already loaded (no scan of the
  data per call), and the candidates are the hero's ~100 items. Budget: under 1 ms per call; a test runs it for the
  44 heroes in the 4 phases and fails above 100 ms in total.

**Guard rails**

- Never replaced or demoted: an owned or sold item, the locked #1, a component of another item still in the plan
  (its upgrade needs it), and **an item one of the current enemies calls for** (`enemyCounters`). Without this, the
  simulated games swapped Billy's Healbane for Colossus and Nurse Harrow's Unstoppable for Divine Barrier.
- A replacement is never judged again (Billy: Grit → Bullet Resilience, then Bullet Resilience → Phantom Strike a
  phase later, in the simulated games).
- A swap made this match stays (`previousSwaps`): no going back when the next phase's numbers say otherwise. When the
  player buys the original anyway, that swap is simply dropped (the original is owned).
- No data for the hero (an older cached data file, a hero without phase statistics): the plan is the build, with no
  departures.

**Out of part 1, on purpose:** no "cold" swap of a meta item that comes on time, even with a low adjusted win rate.
That would correct the meta for everyone, and the defensive items' bias would lead it astray (players buy Unstoppable
or Juggernaut in games that are already going badly). The match-specific departures come with the enemies (part 2)
and the team lead (part 3).

## In the app

**Data flow.** `App.tsx` computes `plan = planBuild(...)` once (`useMemo`), then everything that decides purchases
uses `plan.build` instead of `activeBuild`: `computeBuyQueue`, `getSellCandidates` (a replacement counts as wanted,
the item it replaces no longer), the 4,800 spike order. The build picker and the build's title keep `activeBuild`: the player still sees the build
they chose, the departures show on top of it.

**Stability.** The plan only changes at a phase change (9, 20, 30 min, `clockMinuteS` is enough), when the owned or
sold items change, or when the enemies' counters change. Swaps are saved in `localStorage` (`dl_planSwaps`: `[fromId, toId]`
pairs), shared with the overlay and cleared at every new match with `dl_soldItems` (`clearOwnedItems` in `App.tsx`). The overlay computes the same plan from the same `localStorage`.

**Cards.**

- A replacing item's reason: "Replaces Slowing Hex: +9.9 pts bought at 20-30 min, at equal souls" (FR / EN / IT,
  `reason.planSwap`). "Why this item?" is unchanged (it already shows the phase win rate).
- A demoted item keeps "Too late for it now" (`reason.lateBuy`).

**"Where your build is heading".** One line under the 4,800 spike bars in "Buy next": the icons of `plan.heading`
with arrows, a replaced item marked with a small ⇄ badge and its tooltip ("instead of Slowing Hex"). In the overlay,
the same icons on one line, without text (the overlay has no room, and no text field). Typography: the existing
`text-small` size, existing tokens only (`designTokens.test.ts`, `typeScale.test.ts`).

**Match log.** A `PLAN` line in `journal.log` at every change: swaps, demoted items, heading (in
French, like the rest of the log; `journalReplay.ts` ignores unknown lines).

## Tests

- `buildPlanner.test.ts`: a swap (same category, tier, 2 / 3 points, 300 games); no swap below a threshold or on too
  few games, then the item is demoted; an item an enemy calls for kept; a replacement never judged again; a key core item needs 1,000
  games; never an owned, sold or locked item or a needed component; a previous swap kept; no candidate under 5 %
  pick rate; at most 3 swaps, then demotions; the time budget (44 heroes × 4 phases under 100 ms); no departure before the
  item's usual phase; no data → the build unchanged.
- `buyQueue.test.ts`: the 264 simulated games run on the plan (`planBuild` at every purchase, the clock estimated
  from the souls spent). New invariants: no owned or sold item swapped, the shop category of every swap kept; the
  existing ones still hold. Result: 68 swaps over the 264 games, no existing rule broken. The `demoteLateBuys` tests move to the planner.
- A measure on the real data, reported in the pull request: swaps and demotions per hero and phase in the simulated
  games (how often the companion departs from the meta, and on which items).
- The vision test and the README screenshots (`npm run screenshots`, the heading line is a visible change).

## Data and compatibility

No new field in the generated data: part 1 uses `phaseStats` and `itemStats`. No `SCHEMA_VERSION` change. A data
file without `phaseStats` gives a plan identical to the build.

## Part 2: the enemies (implemented)

Measured first (Oracle+, 30 days): one hero against one enemy, split by game phase, is mostly noise (Infernus against
Lady Geist: 8 of 114 item × phase cells beyond 2 standard errors, about what chance gives). The same enemy across all
heroes is not (29 of 477 cells beyond 2.5 standard errors, ~6 by chance), and it contradicts the hand-written counters:
Healbane +0.3 points against Lady Geist, regeneration items +3 to +4. The phase hardly changes an item's effect against
an enemy, but the enemy's strength over the game does: Lady Geist's opponents are 5.9 points below their usual win
rate before 9 min and 0.7 after 30, so every late item looked good against her.

- **Data** (`scripts/update-builds.mjs` › `enemyItemLifts`): one `item-stats` call per hero with `bucket=enemy_hero`
  (~60 MB read, instead of one call per enemy at ~2.4 GB). Each item is compared with what it would do without any
  effect of its own against the enemy: its usual win rate on the hero, shifted by the real matchup and by how the
  enemy's opponents fare at the item's phase of the game. The effect is first measured against the enemy across all
  heroes (smoothed over 300 games), then for the hero (smoothed over 300 games towards the common effect). Kept: the
  items the hero buys in 5 %+ of its games, |effect| ≥ 1 point. `counterItems` (read by 2.0.0+) is derived from it.
- **Counters from the numbers** (`generateTacticalPlan`): a counter from the enemy's tags that the hero's players buy,
  with no effect of 1 point or more against that enemy, is left out. The tags remain for the items the numbers do not
  cover.
- **Team swaps** (`planBuild`, `evidence.compScore`, from 4 voted enemies): an item of the plan that suits the enemy
  team badly (sum of its effects ≤ −2 points, ≤ −4 for a key core item) gives way to an item of the same shop category
  and the **same tier** (the build keeps its pace), bought in 5 %+ of the hero's games, that suits the team at least 3
  points better. Same guard rails and same limit of 3 swaps per match as the late-buy swaps (`why: 'enemies'`).
- **Measured** on the 264 simulated games: 209 swaps, 110 of them for the enemy team; no rule of the queue broken.
