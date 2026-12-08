# Match companion, part 1: build planner — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Repo rule (CLAUDE.md): **never run `git commit` / `git push` without the user's explicit go-ahead**: the commit steps below only prepare the commit and show it.

**Goal:** A pure planner adjusts the active build during the match (late-buy swaps, demotions, dropped counters, a "where your build is heading" line), and the existing buy queue runs on the adjusted build.

**Architecture:** `src/services/buildPlanner.ts` (`planBuild`, pure, no React) decides *which items*; `computeBuyQueue` (`src/services/buyQueue.ts`) keeps deciding *order, slots, sales, spikes, counter timing* on `plan.build`. `App.tsx` computes the plan once per phase / inventory change, persists swaps in `localStorage` (`dl_planSwaps`, shared with the overlay), and shows the heading line and the dropped counters.

**Tech Stack:** TypeScript, React 18, Vitest, Electron (no new dependency).

**Spec:** [`docs/superpowers/specs/2026-11-28-match-companion-planner-design.md`](../specs/2026-11-28-match-companion-planner-design.md)

## Changes made during execution

- Counters are **not** judged by the planner (no `counters` input, no `droppedCounters`, no faded counter line, no
  `plan.counterLate` message): judging them on all-games win rates dropped 858 counter-steps in the simulated games.
- New input `enemyCounters`: items one of the current enemies calls for are never replaced nor demoted.
- A replacement is never judged again.

## Global Constraints

- Thresholds: `LATE_BUY_MAX_LIFT = -0.02`, `LATE_BUY_MIN_GAMES = 300`, `SWAP_MIN_GAIN = 0.03`, `SWAP_MIN_PICK_RATE = 0.05`, `KEY_CORE_MIN_GAMES = 1000`, `MAX_SWAPS_PER_MATCH = 3`, `MAX_HEADING = 4`.
- A swap candidate: same shop category, same tier or higher, pick rate ≥ 5 %, not in the plan, not owned, not sold, ≥ 300 games in the phase.
- Never replaced or demoted: an owned or sold item, the locked #1, a component of another plan item. Counters against a fed enemy are never dropped.
- A swap made this match stays (`dl_planSwaps`), dropped only when the original item is owned. Cleared at a new match with `dl_soldItems`.
- Nothing at the scan rate: the plan depends on the phase (not the second), owned / sold items, counters, lock, previous swaps. No network during the match.
- Budget: 44 heroes × 4 phases under 100 ms in total.
- No new generated-data field, no `SCHEMA_VERSION` change; without `phaseStats` the plan equals the build.
- UI: only `text-small` / `text-body` / `text-title` / `text-heading` and design tokens (`typeScale.test.ts`, `designTokens.test.ts`). Every new message in `fr.ts`, `en.ts`, `it.ts`. The overlay has no text field and never takes focus.
- Code comments in English, match log lines in French (`journal.log`).

## File map

| File | Change |
| --- | --- |
| `src/services/buildPlanner.ts` | **Create.** Types (`PlanSwap`, `PlanDeparture`, `BuildPlan`, `PlannerInput`, `PlannerEvidence`), thresholds, `planBuild`. |
| `src/services/buildPlanner.test.ts` | **Create.** Unit tests and the time budget. |
| `src/data/deadlockData.ts` | **Modify.** Add `getHeroStatItemIds(heroId)`. |
| `src/services/buyQueue.ts` | **Modify.** Remove `demoteLateBuys` and its constants (moved), add `applyPlan` (swap reasons, demotions) driven by `BuyQueueInput.swaps` / `.demoted`. |
| `src/services/buyQueue.test.ts` | **Modify.** Replace the `demoteLateBuys` tests by `applyPlan` tests; the 264 simulated games run on `planBuild`; new invariants. |
| `src/App.tsx` | **Modify.** Plan memo, `dl_planSwaps`, counters filter, sell candidates and spike order on `plan.build`, heading line, dropped counters, `PLAN` log line. |
| `src/components/PlanHeading.tsx` | **Create.** The heading line (main window and overlay). |
| `src/i18n/fr.ts`, `en.ts`, `it.ts` | **Modify.** `reason.planSwap`, `plan.heading`, `plan.instead`, `plan.counterLate`. |
| `AGENTS.md`, `CHANGELOG.md`, `docs/app*.png`, `docs/overlay*.png` | **Modify.** Docs and README screenshots. |

---

### Task 1: The planner — late-buy swaps and demotions

**Files:**
- Create: `src/services/buildPlanner.ts`
- Create: `src/services/buildPlanner.test.ts`

**Interfaces:**
- Consumes: `GamePhase`, `phaseAt` (`src/data/itemPhaseStats.ts`); `ITEMS_DB`, `HeroBuildArchetype` (`src/data/deadlockData.ts`); `getComponentIds`, `effectiveOwnedSet` (`src/services/recommendations.ts`); `KEY_CORE_PICK_RATE` (`src/services/investments.ts`).
- Produces (used by Tasks 2-5):

```ts
export interface PlanSwap { fromId: string; toId: string; phase: GamePhase; gain: number }
export interface PlanDeparture { itemId: string; phase: GamePhase; lift: number }
export interface BuildPlan {
  build: HeroBuildArchetype;
  swaps: PlanSwap[];
  demoted: PlanDeparture[];
  droppedCounters: PlanDeparture[];
  heading: string[];
}
export interface PlannerEvidence {
  phaseStat: (itemId: string, phase: GamePhase) => { lift: number; games: number } | undefined;
  stat: (itemId: string) => { pickRate: number; buyTimeS: number } | undefined;
  candidates: string[];
}
export interface PlannerInput {
  build: HeroBuildArchetype;
  phase: GamePhase;
  ownedItems: string[];
  soldItems: string[];
  lockedItemId: string | null;
  counters: { itemId: string; fed: boolean }[];
  previousSwaps: PlanSwap[];
  evidence: PlannerEvidence;
}
export function planBuild(input: PlannerInput): BuildPlan;
export const LATE_BUY_MAX_LIFT, LATE_BUY_MIN_GAMES, SWAP_MIN_GAIN, SWAP_MIN_PICK_RATE, KEY_CORE_MIN_GAMES, MAX_SWAPS_PER_MATCH, MAX_HEADING;
```

- [ ] **Step 1: Write the failing tests**

Create `src/services/buildPlanner.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import type { HeroBuildArchetype } from '../data/deadlockData';
import { ITEMS_DB } from '../data/deadlockData';
import type { GamePhase } from '../data/itemPhaseStats';
import { BuildPlan, LATE_BUY_MIN_GAMES, MAX_SWAPS_PER_MATCH, PlanSwap, PlannerInput, planBuild } from './buildPlanner';

// A spirit build: Slowing Hex and Swift Striker usually bought at 9-20 min, Titanic Magazine upgrades Extended Magazine
const BUILD = {
  id: 'test',
  phases: {
    early: ['extra_spirit', 'extended_magazine'],
    mid: ['slowing_hex', 'swift_striker', 'titanic_magazine'],
    late: ['superior_duration', 'boundless_spirit'],
    situational: [],
  },
} as unknown as HeroBuildArchetype;

// itemId -> [pick rate, usual buy time (s)]
const STATS: Record<string, [number, number]> = {
  extra_spirit: [0.9, 150],
  extended_magazine: [0.8, 300],
  slowing_hex: [0.5, 700],
  swift_striker: [0.77, 600],
  titanic_magazine: [0.8, 750],
  superior_duration: [0.6, 1300],
  boundless_spirit: [0.5, 1800],
  mercurial_magnum: [0.2, 1500],
  spirit_burn: [0.03, 1900],
  silencer: [0.1, 1600],
  healbane: [0.68, 620],
};

// Win-rate points against the phase's usual item, at equal souls, in the 20-30 min phase: [lift, games]
const PHASE2: Record<string, [number, number]> = {
  slowing_hex: [-0.055, 2000],
  swift_striker: [-0.038, 1253],
  extended_magazine: [-0.05, 2000],
  mercurial_magnum: [0.044, 5000],
  spirit_burn: [0.06, 800],
  silencer: [-0.01, 900],
  healbane: [-0.041, 1149],
};

function input(over: Partial<PlannerInput> = {}, phase2 = PHASE2): PlannerInput {
  return {
    build: BUILD,
    phase: 2,
    ownedItems: [],
    soldItems: [],
    lockedItemId: null,
    counters: [],
    previousSwaps: [],
    evidence: {
      phaseStat: (id, p) => {
        const row = p === 2 ? phase2[id] : undefined;
        return row && { lift: row[0], games: row[1] };
      },
      stat: (id) => STATS[id] && { pickRate: STATS[id][0], buyTimeS: STATS[id][1] },
      candidates: Object.keys(STATS),
    },
    ...over,
  };
}
const ids = (plan: BuildPlan) => [...plan.build.phases.early, ...plan.build.phases.mid, ...plan.build.phases.late];

describe('planBuild: late-buy departures', () => {
  it('replaces a late item by the best candidate of its shop category, tier or higher, bought in 5 %+ of games', () => {
    const plan = planBuild(input());
    // Spirit Burn does better (+6.0) but its players buy it in 3 % of games
    expect(plan.swaps[0]).toMatchObject({ fromId: 'slowing_hex', toId: 'mercurial_magnum', phase: 2 });
    expect(plan.swaps[0].gain).toBeCloseTo(0.099);
    expect(plan.build.phases.mid[0]).toBe('mercurial_magnum');
    expect(ITEMS_DB.mercurial_magnum.category).toBe(ITEMS_DB.slowing_hex.category);
  });

  it('demotes a late item when no candidate does 3 points better', () => {
    // Swift Striker (weapon, key core, 1,253 games): Silencer only does 2.8 points better
    const plan = planBuild(input());
    expect(plan.demoted).toEqual([{ itemId: 'swift_striker', phase: 2, lift: -0.038 }]);
    expect(ids(plan)).toContain('swift_striker');
  });

  it('leaves an item alone in its usual phase, above -2 points, or on too few games', () => {
    expect(planBuild(input({ phase: 1 }))).toMatchObject({ swaps: [], demoted: [] });
    const small = planBuild(input({}, { ...PHASE2, slowing_hex: [-0.019, 5000], swift_striker: [-0.05, LATE_BUY_MIN_GAMES - 1] }));
    expect(small.swaps).toEqual([]);
    expect(small.demoted).toEqual([]);
  });

  it('needs 1,000 games for a key core item (bought in 70 %+ of games)', () => {
    const few = planBuild(input({}, { ...PHASE2, swift_striker: [-0.038, 999] }));
    expect(few.demoted.map((d) => d.itemId)).not.toContain('swift_striker');
  });

  it('never touches an owned, sold or locked item, nor a component another plan item upgrades from', () => {
    // Extended Magazine is bad at 20-30 min, but Titanic Magazine (in the plan) is built from it
    expect(ids(planBuild(input()))).toContain('extended_magazine');
    for (const over of [{ ownedItems: ['slowing_hex'] }, { soldItems: ['slowing_hex'] }, { lockedItemId: 'slowing_hex' }]) {
      expect(planBuild(input(over)).swaps).toEqual([]);
    }
  });

  it('has no departure without phase statistics (older data file)', () => {
    const plan = planBuild(input({}, {}));
    expect(plan.build.phases).toEqual(BUILD.phases);
    expect(plan).toMatchObject({ swaps: [], demoted: [], droppedCounters: [] });
  });

  it(`makes at most ${MAX_SWAPS_PER_MATCH} swaps per match, then only demotes`, () => {
    const earlier: PlanSwap[] = [
      { fromId: 'a1', toId: 'b1', phase: 1, gain: 0.05 },
      { fromId: 'a2', toId: 'b2', phase: 1, gain: 0.05 },
      { fromId: 'a3', toId: 'b3', phase: 1, gain: 0.05 },
    ];
    const plan = planBuild(input({ previousSwaps: earlier }));
    expect(plan.swaps.map((s) => s.toId)).not.toContain('mercurial_magnum');
    expect(plan.demoted.map((d) => d.itemId)).toContain('slowing_hex');
  });

  it('keeps a swap made earlier this match, and drops it once the original is bought anyway', () => {
    const earlier: PlanSwap[] = [{ fromId: 'superior_duration', toId: 'spirit_burn', phase: 1, gain: 0.04 }];
    expect(planBuild(input({ phase: 1, previousSwaps: earlier })).build.phases.late[0]).toBe('spirit_burn');
    const bought = planBuild(input({ phase: 1, previousSwaps: earlier, ownedItems: ['superior_duration'] }));
    expect(bought.swaps).toEqual([]);
    expect(bought.build.phases.late[0]).toBe('superior_duration');
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/services/buildPlanner.test.ts`
Expected: FAIL, `Failed to resolve import "./buildPlanner"`.

- [ ] **Step 3: Write the planner**

Create `src/services/buildPlanner.ts`:

```ts
/**
 * The build planner (match companion, part 1, docs/superpowers/specs/2026-11-28-match-companion-planner-design.md):
 * adjusts the active build to the match, on evidence only. The buy queue (buyQueue.ts) then runs on the adjusted
 * build: the planner decides which items, the queue their order, slots, sales and spikes.
 *
 * Part 1 only makes late-buy departures: an item whose usual phase is past is judged in the current phase, at equal
 * souls (itemPhaseStats.ts), and replaced by a better item of its shop category, or left for the end of the queue.
 * Measured on Haze, Oracle+, 20-30 min: Slowing Hex 5.5 points below the phase's usual item (2,119 games), Mercurial
 * Magnum 4.4 above (5,337 games).
 */
import { HeroBuildArchetype, ITEMS_DB } from '../data/deadlockData';
import { GamePhase, phaseAt } from '../data/itemPhaseStats';
import { KEY_CORE_PICK_RATE } from './investments';
import { effectiveOwnedSet, getComponentIds } from './recommendations';

/** A plan item bought this much worse than the phase's usual item, at equal souls, is too late (2 points) */
export const LATE_BUY_MAX_LIFT = -0.02;
/** ...measured on at least this many games of the hero bought in that phase */
export const LATE_BUY_MIN_GAMES = 300;
/** A key core item (bought in 70 %+ of the hero's games) needs more evidence */
export const KEY_CORE_MIN_GAMES = 1000;
/** A replacement must do at least this much better than the item it replaces in that phase (3 points) */
export const SWAP_MIN_GAIN = 0.03;
/** ...and be bought in this share of the hero's games: no item the hero's players almost never buy */
export const SWAP_MIN_PICK_RATE = 0.05;
/** The build the player chose stays recognizable: beyond this, a late item is only demoted */
export const MAX_SWAPS_PER_MATCH = 3;
/** The "where your build is heading" line: the plan's next big items */
export const MAX_HEADING = 4;

export interface PlanSwap {
  fromId: string;
  toId: string;
  phase: GamePhase;
  gain: number; // win-rate points over the replaced item in that phase (0.099 = 9.9)
}

export interface PlanDeparture {
  itemId: string;
  phase: GamePhase;
  lift: number; // win-rate points against the phase's usual item (negative)
}

export interface BuildPlan {
  /** The active build with the swaps applied: same shape, the queue uses it as is */
  build: HeroBuildArchetype;
  swaps: PlanSwap[];
  /** Plan items left for the end of the queue */
  demoted: PlanDeparture[];
  /** Counters left out of the queue */
  droppedCounters: PlanDeparture[];
  /** The plan's next big items (Tier III-IV), not owned, in usual buy order */
  heading: string[];
}

export interface PlannerEvidence {
  /** The item's win rate when bought in this phase against the phase's usual item, at equal souls (getItemPhaseStat) */
  phaseStat: (itemId: string, phase: GamePhase) => { lift: number; games: number } | undefined;
  /** The hero's pick rate and usual buy time of the item (getHeroItemStat) */
  stat: (itemId: string) => { pickRate: number; buyTimeS: number } | undefined;
  /** The items the hero's players buy (getHeroStatItemIds): the replacement candidates */
  candidates: string[];
}

export interface PlannerInput {
  build: HeroBuildArchetype;
  /** The current game phase (phaseAt of the clock, read or estimated from the souls spent) */
  phase: GamePhase;
  ownedItems: string[];
  soldItems: string[];
  /** The locked #1 of the buy queue: never replaced nor demoted */
  lockedItemId: string | null;
  /** The counters generateTacticalPlan suggests; a counter against a fed enemy is never dropped */
  counters: { itemId: string; fed: boolean }[];
  /** The swaps already made this match (dl_planSwaps): they stay */
  previousSwaps: PlanSwap[];
  evidence: PlannerEvidence;
}

const PLAN_PHASES = ['early', 'mid', 'late'] as const;

export function planBuild(input: PlannerInput): BuildPlan {
  const { phase, evidence } = input;
  const owned = effectiveOwnedSet(input.ownedItems);
  const sold = effectiveOwnedSet(input.soldItems);
  const phases = {
    early: [...input.build.phases.early],
    mid: [...input.build.phases.mid],
    late: [...input.build.phases.late],
    situational: [...input.build.phases.situational],
  };
  const planIds = () => PLAN_PHASES.flatMap((p) => phases[p]);
  const replace = (fromId: string, toId: string) => {
    for (const p of PLAN_PHASES) phases[p] = phases[p].map((id) => (id === fromId ? toId : id));
  };

  // Swaps made earlier this match stay, unless the player bought the original anyway
  const swaps: PlanSwap[] = [];
  for (const swap of input.previousSwaps) {
    if (owned.has(swap.fromId)) continue;
    replace(swap.fromId, swap.toId);
    swaps.push(swap);
  }

  /** The item's lift in the current phase when it is clearly too late for it, otherwise undefined */
  const tooLate = (itemId: string): number | undefined => {
    const usual = evidence.stat(itemId)?.buyTimeS;
    if (usual === undefined || phaseAt(usual) >= phase) return undefined;
    const stat = evidence.phaseStat(itemId, phase);
    const isKeyCore = (evidence.stat(itemId)?.pickRate ?? 0) >= KEY_CORE_PICK_RATE;
    const minGames = isKeyCore ? KEY_CORE_MIN_GAMES : LATE_BUY_MIN_GAMES;
    return stat && stat.games >= minGames && stat.lift <= LATE_BUY_MAX_LIFT ? stat.lift : undefined;
  };

  const bestReplacement = (itemId: string, lift: number): { toId: string; gain: number } | undefined => {
    const item = ITEMS_DB[itemId];
    const inPlan = new Set(planIds());
    let best: { toId: string; gain: number } | undefined;
    for (const candidateId of evidence.candidates) {
      const candidate = ITEMS_DB[candidateId];
      if (!item || !candidate || candidate.category !== item.category || candidate.tier < item.tier) continue;
      if (inPlan.has(candidateId) || owned.has(candidateId) || sold.has(candidateId)) continue;
      if ((evidence.stat(candidateId)?.pickRate ?? 0) < SWAP_MIN_PICK_RATE) continue;
      const stat = evidence.phaseStat(candidateId, phase);
      if (!stat || stat.games < LATE_BUY_MIN_GAMES) continue;
      const gain = stat.lift - lift;
      if (gain >= SWAP_MIN_GAIN && (!best || gain > best.gain)) best = { toId: candidateId, gain };
    }
    return best;
  };

  // Late-buy departures, in plan order
  const demoted: PlanDeparture[] = [];
  for (const itemId of planIds()) {
    if (owned.has(itemId) || sold.has(itemId) || itemId === input.lockedItemId) continue;
    // A component another plan item upgrades from is still needed
    const needed = planIds().some((other) => other !== itemId && !owned.has(other) && getComponentIds(other).has(itemId));
    if (needed) continue;
    const lift = tooLate(itemId);
    if (lift === undefined) continue;
    const replacement = swaps.length < MAX_SWAPS_PER_MATCH ? bestReplacement(itemId, lift) : undefined;
    if (replacement) {
      replace(itemId, replacement.toId);
      swaps.push({ fromId: itemId, toId: replacement.toId, phase, gain: replacement.gain });
    } else {
      demoted.push({ itemId, phase, lift });
    }
  }

  return { build: { ...input.build, phases }, swaps, demoted, droppedCounters: [], heading: [] };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/services/buildPlanner.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit -p .`
Expected: no output.

- [ ] **Step 6: Prepare the commit (do not run it without the user's go-ahead)**

```bash
git add src/services/buildPlanner.ts src/services/buildPlanner.test.ts
git commit -m "feat: build planner with late-buy swaps and demotions"
```

---

### Task 2: The planner — counters, heading line, time budget

**Files:**
- Modify: `src/services/buildPlanner.ts`
- Modify: `src/services/buildPlanner.test.ts`
- Modify: `src/data/deadlockData.ts` (after `getHeroItemStat`, ~line 2559)

**Interfaces:**
- Consumes: Task 1's `planBuild`, `PlannerInput`, `BuildPlan`.
- Produces: `BuildPlan.droppedCounters`, `BuildPlan.heading` filled; `getHeroStatItemIds(heroId: string): string[]` in `deadlockData.ts`.

- [ ] **Step 1: Write the failing tests**

Append to `src/services/buildPlanner.test.ts` (and add `HEROES_DB, getHeroItemStat, getHeroStatItemIds` to the `deadlockData` import, `getItemPhaseStat` from `'../data/itemPhaseStats'`):

```ts
describe('planBuild: counters and heading', () => {
  it('drops a counter clearly worse this late, never one against a fed enemy', () => {
    // Healbane usually bought at 10:20, 4.1 points below the 20-30 min phase's usual item (1,149 games)
    const plan = planBuild(input({ counters: [{ itemId: 'healbane', fed: false }] }));
    expect(plan.droppedCounters).toEqual([{ itemId: 'healbane', phase: 2, lift: -0.041 }]);
    expect(planBuild(input({ counters: [{ itemId: 'healbane', fed: true }] })).droppedCounters).toEqual([]);
    expect(planBuild(input({ phase: 1, counters: [{ itemId: 'healbane', fed: false }] })).droppedCounters).toEqual([]);
  });

  it('heads for the next big items of the plan, swaps included, not owned, in usual buy order', () => {
    const plan = planBuild(input({ ownedItems: ['superior_duration'] }));
    // Mercurial Magnum replaced Slowing Hex; Superior Duration is owned
    expect(plan.heading).toEqual(['mercurial_magnum', 'boundless_spirit']);
  });
});

describe('planBuild on the real data', () => {
  it('plans the 44 heroes in the 4 phases in under 100 ms', () => {
    const phases: GamePhase[] = [0, 1, 2, 3];
    const start = performance.now();
    for (const hero of HEROES_DB) {
      const evidence = {
        phaseStat: (id: string, p: GamePhase) => getItemPhaseStat(hero.id, id, p),
        stat: (id: string) => getHeroItemStat(hero.id, id),
        candidates: getHeroStatItemIds(hero.id),
      };
      for (const phase of phases) {
        planBuild({ ...input(), build: hero.builds[0], phase, evidence });
      }
    }
    expect(performance.now() - start).toBeLessThan(100);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/services/buildPlanner.test.ts`
Expected: FAIL: `getHeroStatItemIds` is not exported; `droppedCounters` is `[]`; `heading` is `[]`.

- [ ] **Step 3: Add `getHeroStatItemIds` to `src/data/deadlockData.ts`**

Right after `getHeroItemStat`:

```ts
/** The items the hero's players buy (in 2 %+ of their games, itemStats): the build planner's replacement candidates. */
export function getHeroStatItemIds(heroId: string): string[] {
  return Object.keys(generatedHeroes()[heroId]?.itemStats ?? {}).filter((id) => ITEMS_DB[id]);
}
```

- [ ] **Step 4: Fill the counters and the heading in `planBuild`**

In `src/services/buildPlanner.ts`, replace the final `return` of `planBuild` with:

```ts
  // Counters go through the same test, except against a fed enemy: they leave the queue (part 2 will know which
  // items answer the same threat). Infernus at 31 min: Healbane against Lady Geist, 4.1 points below the usual item.
  const droppedCounters: PlanDeparture[] = [];
  for (const counter of input.counters) {
    if (counter.fed || owned.has(counter.itemId) || counter.itemId === input.lockedItemId) continue;
    const lift = tooLate(counter.itemId);
    if (lift !== undefined) droppedCounters.push({ itemId: counter.itemId, phase, lift });
  }

  // Where the build is heading: its next big items, in the order players usually buy them
  const buyTime = (id: string) => evidence.stat(id)?.buyTimeS ?? Infinity;
  const heading = planIds()
    .filter((id) => (ITEMS_DB[id]?.tier ?? 0) >= 3 && !owned.has(id) && !sold.has(id))
    .sort((a, b) => buyTime(a) - buyTime(b))
    .slice(0, MAX_HEADING);

  return { build: { ...input.build, phases }, swaps, demoted, droppedCounters, heading };
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/services/buildPlanner.test.ts`
Expected: PASS, 11 tests. If the time budget fails, profile `bestReplacement` (it must not rescan `planIds()` per candidate: it builds `inPlan` once per call).

- [ ] **Step 6: Typecheck, then prepare the commit (do not run it without the user's go-ahead)**

Run: `npx tsc --noEmit -p .` — Expected: no output.

```bash
git add src/services/buildPlanner.ts src/services/buildPlanner.test.ts src/data/deadlockData.ts
git commit -m "feat: planner drops late counters and heads for the next big items"
```

---

### Task 3: The buy queue runs on the plan

**Files:**
- Modify: `src/services/buyQueue.ts` (imports; `BuyQueueInput`; `computeBuyQueue` end; remove `LATE_BUY_*`, `LateBuyContext`, `demoteLateBuys` at the end of the file)
- Modify: `src/services/buyQueue.test.ts` (the `demoteLateBuys` describe block; `simulate()`; new invariant tests)
- Modify: `src/i18n/fr.ts`, `src/i18n/en.ts`, `src/i18n/it.ts` (after `reason.lateBuy`)

**Interfaces:**
- Consumes: `PlanSwap`, `PlanDeparture`, `planBuild` (Tasks 1-2).
- Produces: `BuyQueueInput.swaps?: PlanSwap[]`, `BuyQueueInput.demoted?: PlanDeparture[]`; `applyPlan(queue: QueueEntry[], plan: { swaps: PlanSwap[]; demoted: PlanDeparture[] }, items: Record<string, DeadlockItem>, t: Translate): QueueEntry[]`. `BuyQueueInput.phaseStat` stays (late items order, step 1).

- [ ] **Step 1: Add the swap reason messages**

`src/i18n/fr.ts`, after `'reason.lateBuy'`:

```ts
  'reason.planSwap': (from: string, points: number, phase: number) =>
    `Remplace ${from} : +${(points * 100).toFixed(1).replace('.', ',')} pts acheté ${['avant 9 min', 'entre 9 et 20 min', 'entre 20 et 30 min', 'après 30 min'][phase]}, à âmes égales`,
```

`src/i18n/en.ts`, after `'reason.lateBuy'`:

```ts
  'reason.planSwap': (from, points, phase) =>
    `Replaces ${from}: +${(points * 100).toFixed(1)} pts bought ${['before 9 min', 'at 9-20 min', 'at 20-30 min', 'after 30 min'][phase]}, at equal souls`,
```

`src/i18n/it.ts`, after `'reason.lateBuy'`:

```ts
  'reason.planSwap': (from, points, phase) =>
    `Sostituisce ${from}: +${(points * 100).toFixed(1).replace('.', ',')} punti se comprato ${['prima dei 9 min', 'tra 9 e 20 min', 'tra 20 e 30 min', 'dopo i 30 min'][phase]}, a parità di anime`,
```

- [ ] **Step 2: Replace the `demoteLateBuys` tests by `applyPlan` tests (failing)**

In `src/services/buyQueue.test.ts`: in the `./buyQueue` import, replace `LATE_BUY_MIN_GAMES,` and `demoteLateBuys,` by `applyPlan,`; remove `GamePhase, ` from the `itemPhaseStats` import if it is no longer used there. Replace the whole `describe('demoteLateBuys', ...)` block by:

```ts
describe('applyPlan', () => {
  const plan = {
    swaps: [{ fromId: 'slowing_hex', toId: 'mercurial_magnum', phase: 2 as const, gain: 0.099 }],
    demoted: [{ itemId: 'swift_striker', phase: 2 as const, lift: -0.038 }],
  };

  it('moves the demoted items to the end, and says why on a replacing item', () => {
    const queue = [entry('swift_striker'), entry('mercurial_magnum'), entry('boundless_spirit')];
    const out = applyPlan(queue, plan, ITEMS_DB, t);
    expect(ids(out)).toEqual(['mercurial_magnum', 'boundless_spirit', 'swift_striker']);
    const from = ITEMS_DB.slowing_hex.name.split('(')[0].trim();
    expect(out[0].reason).toBe(`Replaces ${from}: +9.9 pts bought at 20-30 min, at equal souls`);
    expect(out[2].reason).toBe('Too late for it now: −3.8 pts at equal souls');
  });

  it('returns the queue itself without a plan', () => {
    const queue = [entry('swift_striker')];
    expect(applyPlan(queue, { swaps: [], demoted: [] }, ITEMS_DB, t)).toBe(queue);
  });
});
```

Run: `npx vitest run src/services/buyQueue.test.ts`
Expected: FAIL, `applyPlan` is not exported.

- [ ] **Step 3: Implement `applyPlan` and wire it in `computeBuyQueue`**

In `src/services/buyQueue.ts`:

1. Add the import: `import type { PlanDeparture, PlanSwap } from './buildPlanner';` and remove `getComponentIds,` from the `./recommendations` import if nothing else uses it.
2. In `BuyQueueInput`, after `phaseStat?: PhaseStatLookup;` add:

```ts
  /** The build planner's departures (buildPlanner.ts): the replacing items' reasons, the items left for the end */
  swaps?: PlanSwap[];
  demoted?: PlanDeparture[];
```

3. In `computeBuyQueue`, replace:

```ts
  const timely = input.phaseStat
    ? demoteLateBuys(placed, { phase, buyTimeS, isKeyCore, phaseStat: input.phaseStat, t: input.t })
    : placed;
```

by:

```ts
  const timely = applyPlan(placed, { swaps: input.swaps ?? [], demoted: input.demoted ?? [] }, input.items, input.t);
```

4. Delete everything from `/** A build item bought this much worse than the phase's usual item` to the end of `demoteLateBuys` (the constants `LATE_BUY_MAX_LIFT`, `LATE_BUY_MIN_GAMES`, the `LateBuyContext` interface and `demoteLateBuys`: they now live in `buildPlanner.ts`), and append:

```ts
/**
 * The build planner's departures on the queue (buildPlanner.ts): a replacing item says what it replaces and why,
 * a demoted item goes to the end ("Too late for it now"), bought when nothing better is left.
 */
export function applyPlan(
  queue: QueueEntry[],
  plan: { swaps: PlanSwap[]; demoted: PlanDeparture[] },
  items: Record<string, DeadlockItem>,
  t: Translate
): QueueEntry[] {
  if (plan.swaps.length === 0 && plan.demoted.length === 0) return queue;
  const swapOf = new Map(plan.swaps.map((swap) => [swap.toId, swap]));
  const liftOf = new Map(plan.demoted.map((d) => [d.itemId, d.lift]));
  const explained = queue.map((entry) => {
    const swap = swapOf.get(entry.item.id);
    if (!swap || entry.role) return entry;
    const from = (items[swap.fromId]?.name ?? swap.fromId).split('(')[0].trim();
    return { ...entry, reason: t('reason.planSwap', from, swap.gain, swap.phase) };
  });
  const kept = explained.filter((entry) => !liftOf.has(entry.item.id) || entry.role || entry.extra);
  const demoted = explained
    .filter((entry) => !kept.includes(entry))
    .map((entry) => ({ ...entry, reason: t('reason.lateBuy', -liftOf.get(entry.item.id)!) }));
  return [...kept, ...demoted];
}
```

5. In the header comment of the file, replace item 8 (`a build item bought too late: ...`) by: `8. the build planner's demoted items (buildPlanner.ts): bought too late, players win clearly less with them.`

Run: `npx vitest run src/services/buyQueue.test.ts` — Expected: the `applyPlan` tests PASS.

- [ ] **Step 4: Run the 264 simulated games on the plan (failing invariants first)**

In `src/services/buyQueue.test.ts`:

1. Imports: `import { getHeroStatItemIds } from '../data/deadlockData';` (add to the existing import), `import { phaseAt } from '../data/itemPhaseStats';` (add to the existing import), `import { PlanSwap, planBuild } from './buildPlanner';`, and `counterRole` from `./recommendations`.
2. In `interface Tally` add:

```ts
  swaps: number;
  demotions: number;
  droppedCounters: number;
  swapOfOwnedOrSold: number; // a swap from or to an item owned or sold at that point
  swapCategoryChanged: number; // a swap that changes the shop category
  fedCounterDropped: number;
```

and initialize them to `0` in `simulate()`'s `tally`.
3. Before `for (let step = 0; ...)`, add `let planSwaps: PlanSwap[] = [];`. Replace the `computeBuyQueue({...})` call by:

```ts
          const phase = phaseAt(estimateClockS(spent));
          const buildPlan = planBuild({
            build,
            phase,
            ownedItems: owned,
            soldItems: sold,
            lockedItemId: null,
            counters: plan.priorityItems.map((r) => ({ itemId: r.item.id, fed: counterRole(r) === 'fed' })),
            previousSwaps: planSwaps,
            evidence: { phaseStat: (id, p) => getItemPhaseStat(heroId, id, p), stat, candidates: getHeroStatItemIds(heroId) },
          });
          const ownedOrSold = effectiveOwnedSet([...owned, ...sold]);
          for (const swap of buildPlan.swaps.filter((s) => !planSwaps.includes(s))) {
            tally.swaps++;
            if (ownedOrSold.has(swap.fromId) || ownedOrSold.has(swap.toId)) tally.swapOfOwnedOrSold++;
            if (ITEMS_DB[swap.fromId].category !== ITEMS_DB[swap.toId].category) tally.swapCategoryChanged++;
          }
          planSwaps = buildPlan.swaps;
          tally.demotions += buildPlan.demoted.length;
          tally.droppedCounters += buildPlan.droppedCounters.length;
          const droppedIds = new Set(buildPlan.droppedCounters.map((d) => d.itemId));
          const fedIds = new Set(plan.priorityItems.filter((r) => counterRole(r) === 'fed').map((r) => r.item.id));
          if ([...droppedIds].some((id) => fedIds.has(id))) tally.fedCounterDropped++;
          const { queue }: BuyQueue = computeBuyQueue({
            build: buildPlan.build,
            priorityItems: plan.priorityItems.filter((r) => !droppedIds.has(r.item.id)),
            matchupAlerts: plan.matchupAlerts,
            laneOutlook: plan.laneStrategy.outlook?.outlook,
            items: ITEMS_DB,
            t,
            ownedItems: owned,
            investedItems: owned,
            inventoryStatus: status,
            sellCandidates,
            investment,
            stat,
            phaseStat: (id, p) => getItemPhaseStat(heroId, id, p),
            swaps: buildPlan.swaps,
            demoted: buildPlan.demoted,
            laneOver,
            soldItems: sold,
            lateItems,
          });
```

(`effectiveOwnedSet` comes from `./recommendations`; add it to that import.) Also compute `sellCandidates` from `buildPlan.build`: move the `const sellCandidates = getSellCandidates(status, build, counterIds);` line below `buildPlan` and pass `buildPlan.build`.
4. Add to `describe('the buy queue on simulated games', ...)`:

```ts
  it('plans within its guard rails: no owned or sold item swapped, shop category kept, fed counters kept', () => {
    expect(tally.swapOfOwnedOrSold).toBe(0);
    expect(tally.swapCategoryChanged).toBe(0);
    expect(tally.fedCounterDropped).toBe(0);
  });

  it('reports how often the planner departs from the build', () => {
    console.log(
      `planner on ${tally.games} games: ${tally.swaps} swaps, ${tally.demotions} demotions (item-steps), ` +
        `${tally.droppedCounters} dropped counters (item-steps)`
    );
    expect(tally.swaps).toBeGreaterThan(0);
  });
```

(Use the same `tally` variable the other tests of that `describe` use.)

- [ ] **Step 5: Run the whole buy queue suite**

Run: `npx vitest run src/services/buyQueue.test.ts src/services/buildPlanner.test.ts`
Expected: PASS, including the existing invariants (no key core behind a counter, lane counters before laning ends, spikes never broken by a sale, the queue never empty before 45,000 souls). If an existing invariant breaks, the plan must be fixed (not the invariant): look at the swap or demotion that caused it in the failing game.

- [ ] **Step 6: Typecheck, then prepare the commit (do not run it without the user's go-ahead)**

Run: `npx tsc --noEmit -p .` — Expected: no output.

```bash
git add src/services/buyQueue.ts src/services/buyQueue.test.ts src/i18n/fr.ts src/i18n/en.ts src/i18n/it.ts
git commit -m "feat: the buy queue runs on the build plan"
```

---

### Task 4: The plan in the app (data flow, persistence, log)

**Files:**
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `planBuild`, `PlanSwap`, `BuildPlan` (Tasks 1-2); `computeBuyQueue` with `swaps` / `demoted` (Task 3); `getHeroStatItemIds` (Task 2); `getItemPhaseStat`, `phaseAt` (`itemPhaseStats.ts`); `estimateClockS` (`buyQueue.ts`); `counterRole` (`recommendations.ts`).
- Produces: `plan: BuildPlan` and `droppedCounterIds: Set<string>` in `App` scope, used by Task 5.

- [ ] **Step 1: Swaps state shared with the overlay**

Next to `SOLD_ITEMS_KEY` (~line 194): `const PLAN_SWAPS_KEY = 'dl_planSwaps';`. After `storeSoldItems` (~line 293):

```tsx
  // The build planner's swaps this match (services/buildPlanner.ts): they stay for the match, shared with the overlay
  const [planSwaps, setPlanSwaps] = useState<PlanSwap[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(PLAN_SWAPS_KEY) || '[]');
    } catch {
      return [];
    }
  });
  const storePlanSwaps = useCallback((swaps: PlanSwap[]) => {
    setPlanSwaps(swaps);
    localStorage.setItem(PLAN_SWAPS_KEY, JSON.stringify(swaps));
  }, []);
```

In the `storage` sync block (~line 405, next to `setSoldItems(...)`): `setPlanSwaps(JSON.parse(localStorage.getItem(PLAN_SWAPS_KEY) || '[]'));`. In `clearOwnedItems` (~line 791, next to `storeSoldItems([])`): `storePlanSwaps([]);` and add `storePlanSwaps` to its dependency list.

- [ ] **Step 2: Compute the plan**

Move the two lines `const lockKey = ...` and `const lockedItemId = ...` (~lines 618-619) up, right after `const isFull = isInventoryFull(inventoryStatus);`. Right after them, add:

```tsx
  // The build planner (services/buildPlanner.ts): the active build adjusted to the match. Recomputed only when the
  // game phase, the owned or sold items, the counters, the lock or the swaps change, never at the scan rate.
  const planPhase = phaseAt(clockMinuteS ?? estimateClockS(soulsSpent));
  const plan = useMemo(
    () =>
      planBuild({
        build: activeBuild,
        phase: planPhase,
        ownedItems,
        soldItems,
        lockedItemId,
        counters: tacticalPlan.priorityItems.map((r) => ({ itemId: r.item.id, fed: counterRole(r) === 'fed' })),
        previousSwaps: planSwaps,
        evidence: {
          phaseStat: (itemId, phase) => getItemPhaseStat(myHeroId, itemId, phase),
          stat: (itemId) => getHeroItemStat(myHeroId, itemId),
          candidates: getHeroStatItemIds(myHeroId),
        },
      }),
    [activeBuild, planPhase, ownedItems, soldItems, lockedItemId, tacticalPlan.priorityItems, planSwaps, myHeroId]
  );
  const droppedCounterIds = useMemo(() => new Set(plan.droppedCounters.map((d) => d.itemId)), [plan.droppedCounters]);
  const plannedCounters = useMemo(
    () => tacticalPlan.priorityItems.filter((r) => !droppedCounterIds.has(r.item.id)),
    [tacticalPlan.priorityItems, droppedCounterIds]
  );
  // A new swap is kept for the match (dl_planSwaps); written only when it changes
  useEffect(() => {
    if (isDedicatedOverlayWindow) return; // the main window writes, the overlay reads
    if (JSON.stringify(plan.swaps) !== JSON.stringify(planSwaps)) storePlanSwaps(plan.swaps);
  }, [isDedicatedOverlayWindow, plan.swaps, planSwaps, storePlanSwaps]);
```

`clockMinuteS` is defined further down (~line 563): move its line (`const clockMinuteS = clockS === undefined ? undefined : Math.floor(clockS / 60) * 60;`) up, right after `const clockS = ...` (~line 492). Imports to add at the top: `planBuild, PlanSwap` from `'./services/buildPlanner'`, `getHeroStatItemIds` (with the other `deadlockData` imports), `estimateClockS` (with the other `buyQueue` imports), `counterRole` (with the other `recommendations` imports). `getItemPhaseStat, phaseAt` are already imported.

- [ ] **Step 3: Everything that decides purchases uses the plan**

1. `sellCandidates` memo: `activeBuild` → `plan.build`, `tacticalPlan.priorityItems` → `plannedCounters` (both in the call and the dependency list).
2. `buildSpikeOrder` memo: `getBuildItemIds(activeBuild)` → `getBuildItemIds(plan.build)`, dependency `activeBuild` → `plan.build`.
3. `computeBuyQueue({...})`: `build: activeBuild` → `build: plan.build`; `priorityItems: tacticalPlan.priorityItems` → `priorityItems: plannedCounters`; add `swaps: plan.swaps, demoted: plan.demoted,` after `phaseStat`. In its dependency list: `activeBuild` → `plan`, `tacticalPlan.priorityItems` → `plannedCounters`.
4. Keep `activeBuild` everywhere else (build picker, titles, ability order, `tacticalPlan`, `lockKey`, the scanner's `buildItemIds`).

- [ ] **Step 4: `PLAN` line in the match log**

After the `RECO` `useEffect` (~line 740):

```tsx
  useEffect(() => {
    logState(
      'PLAN',
      `phase=${planPhase} remplacés=[${plan.swaps.map((s) => `${s.fromId}→${s.toId} +${(s.gain * 100).toFixed(1)}`).join(', ')}] ` +
        `repoussés=[${plan.demoted.map((d) => d.itemId).join(', ')}] contres écartés=[${plan.droppedCounters
          .map((d) => d.itemId)
          .join(', ')}] vers=[${plan.heading.join(', ')}]`
    );
  }, [plan, planPhase]);
```

- [ ] **Step 5: Verify**

Run: `npx tsc --noEmit -p .` then `npx vitest run`
Expected: no type error; all test files PASS (the replay tests of `matchTracker.test.ts` ignore the new `PLAN` lines: `journalReplay.ts` only reads `SCAN` and `ÉTAT` lines).

- [ ] **Step 6: Prepare the commit (do not run it without the user's go-ahead)**

```bash
git add src/App.tsx
git commit -m "feat: the app plans the build and buys from the plan"
```

---

### Task 5: Heading line and dropped counters in the interface

**Files:**
- Create: `src/components/PlanHeading.tsx`
- Modify: `src/App.tsx` (main "Buy next" header ~line 2015, overlay ~line 1541, "Counter the enemies" list ~line 2126)
- Modify: `src/i18n/fr.ts`, `src/i18n/en.ts`, `src/i18n/it.ts`

**Interfaces:**
- Consumes: `plan`, `droppedCounterIds` (Task 4); `ItemArtworkIcon` (`src/components/DeadlockIcons.tsx`, props `itemId`, `category`, `size`).
- Produces: `PlanHeading: React.FC<{ heading: string[]; swaps: PlanSwap[]; items: Record<string, DeadlockItem>; compact?: boolean }>`.

- [ ] **Step 1: Messages**

`fr.ts` (next to `'buy.then'`):

```ts
  'plan.heading': 'Où va ton build',
  'plan.instead': (from: string) => `À la place de ${from}`,
  'plan.counterLate': (points: number) => `Acheté si tard : −${(points * 100).toFixed(1).replace('.', ',')} pts`,
```

`en.ts`:

```ts
  'plan.heading': 'Where your build is heading',
  'plan.instead': (from) => `Instead of ${from}`,
  'plan.counterLate': (points) => `Bought this late: −${(points * 100).toFixed(1)} pts`,
```

`it.ts`:

```ts
  'plan.heading': 'Dove va la tua build',
  'plan.instead': (from) => `Al posto di ${from}`,
  'plan.counterLate': (points) => `Comprato così tardi: −${(points * 100).toFixed(1).replace('.', ',')} punti`,
```

- [ ] **Step 2: The component**

Create `src/components/PlanHeading.tsx`:

```tsx
import React from 'react';
import { ArrowRight } from 'lucide-react';
import type { DeadlockItem } from '../data/deadlockData';
import { useI18n } from '../i18n';
import type { PlanSwap } from '../services/buildPlanner';
import { ItemArtworkIcon } from './DeadlockIcons';

/**
 * "Where your build is heading": the build plan's next big items (services/buildPlanner.ts), a replacing item marked
 * ⇄ with what it replaces in its tooltip. Compact (overlay): the icons only.
 */
export const PlanHeading: React.FC<{
  heading: string[];
  swaps: PlanSwap[];
  items: Record<string, DeadlockItem>;
  compact?: boolean;
}> = ({ heading, swaps, items, compact = false }) => {
  const { t } = useI18n();
  if (heading.length === 0) return null;
  const replaced = new Map(swaps.map((swap) => [swap.toId, swap.fromId]));
  const size = compact ? 22 : 28;
  return (
    <div className="flex items-center gap-1.5 flex-wrap text-small text-ink-muted">
      {!compact && <span className="font-display tracking-display">{t('plan.heading')}</span>}
      {heading.map((itemId, index) => {
        const item = items[itemId];
        if (!item) return null;
        const fromId = replaced.get(itemId);
        const name = item.name.split('(')[0].trim();
        const title = fromId ? `${name}\n${t('plan.instead', (items[fromId]?.name ?? fromId).split('(')[0].trim())}` : name;
        return (
          <React.Fragment key={itemId}>
            {index > 0 && <ArrowRight className="w-3 h-3 text-ink-faint" aria-hidden />}
            <span className="relative inline-flex" title={title}>
              <ItemArtworkIcon itemId={itemId} category={item.category} size={size} />
              {fromId && (
                <span className="absolute -top-1 -right-1 rounded-full bg-accent-500 text-on-accent px-1 text-small leading-none">⇄</span>
              )}
            </span>
          </React.Fragment>
        );
      })}
    </div>
  );
};
```

(Check `ItemArtworkIcon`'s exact props in `src/components/DeadlockIcons.tsx` and `useI18n`'s import path in other components, and follow them. If `lucide-react` has no `ArrowRight` in this version, use `ChevronRight`, already used in the app.)

- [ ] **Step 3: Show it**

In `src/App.tsx` (import `PlanHeading` from `'./components/PlanHeading'`):

1. Main window, right after `<InvestmentLine investment={investment} clockS={clockS} />` (~line 2015): `<PlanHeading heading={plan.heading} swaps={plan.swaps} items={ITEMS} />`
2. Overlay, right after `<InvestmentLine investment={investment} clockS={clockS} compact />` (~line 1541): `<PlanHeading heading={plan.heading} swaps={plan.swaps} items={ITEMS} compact />`
3. "Counter the enemies" list (~line 2126): replace

```tsx
                                const owned = effectiveOwned.has(item.id);
```

by

```tsx
                                const owned = effectiveOwned.has(item.id);
                                const late = plan.droppedCounters.find((d) => d.itemId === item.id);
```

then `${owned ? 'opacity-50' : ''}` by `${owned || late ? 'opacity-50' : ''}`, and `<span className="block text-small text-ink-muted truncate">{reason}</span>` by `<span className="block text-small text-ink-muted truncate">{late ? t('plan.counterLate', -late.lift) : reason}</span>`.

- [ ] **Step 4: Verify the design rules and the rendering**

Run: `npx tsc --noEmit -p .` then `npx vitest run src/typeScale.test.ts src/designTokens.test.ts`
Expected: no type error; both PASS (only `text-small`, tokens `ink-*`, `accent-500`, `on-accent`).

Then the staged-match check (main window and overlay, hidden windows, no `docs/` change): copy `scripts/readme-screenshots.cjs` to the scratchpad with `OUT` set to the scratchpad, the clock at `31 * 60 + 5`, `OWNED` = `['improved_spirit','swift_striker','titanic_magazine','duration_extender','spirit_lifesteal','mystic_vulnerability','rapid_recharge','toxic_bullets','superior_duration','escalating_exposure']`, run `npm run build` then `node_modules/electron/dist/electron.exe <copy>`. Expected on Infernus at 31 min: Healbane no longer #1, its line in "Counter the enemies" faded with "Acheté si tard : −4,1 pts", the heading line under the spike bars, the overlay the same icons.

- [ ] **Step 5: Prepare the commit (do not run it without the user's go-ahead)**

```bash
git add src/components/PlanHeading.tsx src/App.tsx src/i18n/fr.ts src/i18n/en.ts src/i18n/it.ts
git commit -m "feat: show where the build is heading and the counters bought too late"
```

---

### Task 6: Docs, screenshots, full verification

**Files:**
- Modify: `AGENTS.md` (§ 1 « Selon la phase de partie » bullet; § 2 file table)
- Modify: `CHANGELOG.md` (`## [Unreleased]` › `### New`)
- Modify: `docs/app.png`, `docs/app-en.png`, `docs/overlay.png`, `docs/overlay-en.png` (regenerated)

**Interfaces:**
- Consumes: everything above.
- Produces: nothing new.

- [ ] **Step 1: `AGENTS.md`**

In § 1, after the « Selon la phase de partie, à âmes égales » bullet, add:

```markdown
  - **Planificateur de build** (`src/services/buildPlanner.ts`, `planBuild`, pure, testé par `buildPlanner.test.ts`, spec [`docs/superpowers/specs/2026-11-28-match-companion-planner-design.md`](docs/superpowers/specs/2026-11-28-match-companion-planner-design.md)) : la partie 1 du compagnon de partie. Il ajuste le build actif à la partie, **sur preuve seulement** ; `computeBuyQueue` tourne ensuite sur `plan.build` (le planificateur décide quels objets, la file leur ordre, les places, les ventes et les paliers). Un objet du plan dont la phase habituelle est passée, ≥ 2 pts sous la moyenne de la phase actuelle sur ≥ 300 parties (≥ 1 000 pour un objet clé), est **remplacé** par le meilleur objet de la même catégorie de la boutique, de palier égal ou supérieur, acheté dans ≥ 5 % des parties du héros, qui fait ≥ 3 pts de mieux (Haze à 20–30 min : Slowing Hex → Mercurial Magnum, +9,9 pts), sinon **repoussé** en fin de file (« Trop tard pour lui »). Au plus 3 remplacements par partie, gardés dans `dl_planSwaps` (partagé avec l'overlay, vidé à chaque nouvelle partie) ; un remplacement disparaît si l'original est acheté quand même. Les **contres** passent le même test, sauf contre un ennemi fed : un contre trop tardif quitte la file et sa ligne de « Contrer les ennemis » est grisée (« Acheté si tard : −4,1 pts », Healbane d'Infernus à 31 min). Jamais un objet possédé, vendu, le n° 1 verrouillé, ni un composant d'un objet du plan. Ligne **« Où va ton build »** sous les paliers (et icônes seules dans l'overlay) : les 4 prochains gros objets du plan. Recalculé seulement au changement de phase, d'inventaire, de contres ou de verrou (jamais à chaque scan), sans réseau ; 44 héros × 4 phases en moins de 100 ms (test). Ligne `PLAN` dans le journal de partie. Les parties 2 à 4 (ennemis à âmes égales, avance de l'équipe, requêtes en direct) ajouteront des preuves au planificateur.
```

In the § 2 table, after the `buyQueue.ts` row:

```markdown
| [`src/services/buildPlanner.ts`](src/services/buildPlanner.ts) | Planificateur de build (`planBuild`, pur) : le build actif ajusté à la partie (remplacements et objets repoussés quand il est trop tard, contres écartés, ligne « Où va ton build »). |
```

In the « Selon la phase de partie » bullet, replace « un objet du build encore à acheter dans une phase plus tardive que d'habitude, ≥ 2 pts sous la moyenne de cette phase sur ≥ 300 parties, passe en fin de file (`demoteLateBuys`, « Trop tard pour lui » : Slowing Hex de Haze −5,4 pts à 20–30 min ; jamais un objet clé, un contre, ni un composant d'un objet encore dans la file) » by « les objets du build achetés trop tard : voir le planificateur ci-dessous ».

- [ ] **Step 2: `CHANGELOG.md`**

Under `## [Unreleased]` › `### New`, replace the bullet « A build item you have not bought yet, that wins clearly less when bought that late, goes to the end of the list… » by:

```markdown
  - **Your build adapts when an item comes too late.** A build item you have not bought yet, that wins clearly less when bought this late, is replaced by a better item of the same shop category, or goes to the end of the list ("Too late for it now"). Haze at 20–30 min: Slowing Hex is replaced by Mercurial Magnum (+9.9 points at equal souls). At most 3 replacements per match, kept for the match; the build you chose stays recognizable.
  - **Counters bought too late leave the list**, except against an enemy you marked fed: Infernus' Healbane at 31 min no longer comes first. Its line in "Counter the enemies" says why.
  - **"Where your build is heading"**: under the spike bars (and in the overlay), the next big items of your build, replacements marked ⇄.
```

- [ ] **Step 3: README screenshots**

Run: `npm run screenshots`
Expected: `app.png`, `overlay.png`, `app-en.png`, `overlay-en.png` written in `docs/`. Open `docs/app.png`: the heading line shows under the spike bars. (The staged match is at 13 min: no late-buy departure there, which is expected.)

- [ ] **Step 4: Full verification**

Run, in order:

```bash
npx tsc --noEmit -p .
npx vitest run
npm run check-data
npm run test:vision
```

Expected: no type error; every test file PASS (note the line `planner on 264 games: … swaps, … demotions, … dropped counters` printed by `buyQueue.test.ts`, for the pull request); `✔ Données générées valides.`; `33/33 frames as expected`.

- [ ] **Step 5: Prepare the commit (do not run it without the user's go-ahead)**

```bash
git add AGENTS.md CHANGELOG.md docs/app.png docs/app-en.png docs/overlay.png docs/overlay-en.png
git commit -m "docs: build planner"
```

---

## Execution order

Tasks 1 → 2 → 3 → 4 → 5 → 6 are sequential: each one uses the previous one's exports (`planBuild` → `applyPlan` → `plan` in `App.tsx` → the interface). Task 5's messages (Step 1) and component (Step 2) could start alongside Task 4, but both edit `src/App.tsx` and the i18n files: keep them sequential.
