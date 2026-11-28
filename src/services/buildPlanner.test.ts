import { describe, expect, it } from 'vitest';
import type { HeroBuildArchetype } from '../data/deadlockData';
import { HEROES_DB, ITEMS_DB, getHeroItemStat, getHeroStatItemIds } from '../data/deadlockData';
import { GamePhase, getItemPhaseStat } from '../data/itemPhaseStats';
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
};

// Win-rate points against the phase's usual item, at equal souls, in the 20-30 min phase: [lift, games]
const PHASE2: Record<string, [number, number]> = {
  slowing_hex: [-0.055, 2000],
  swift_striker: [-0.038, 1253],
  extended_magazine: [-0.05, 2000],
  mercurial_magnum: [0.044, 5000],
  spirit_burn: [0.06, 800],
  silencer: [-0.01, 900],
};

function input(over: Partial<PlannerInput> = {}, phase2 = PHASE2): PlannerInput {
  return {
    build: BUILD,
    phase: 2,
    ownedItems: [],
    soldItems: [],
    lockedItemId: null,
    enemyCounters: [],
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

  it('never judges a replacement again', () => {
    const earlier: PlanSwap[] = [{ fromId: 'superior_duration', toId: 'slowing_hex', phase: 1, gain: 0.04 }];
    // Slowing Hex is 5.5 points below the 20-30 min phase's usual item, but it came in as a replacement
    const phases = { ...BUILD.phases, late: ['superior_duration'] };
    const plan = planBuild(input({ build: { ...BUILD, phases }, previousSwaps: earlier }));
    expect(plan.build.phases.late).toEqual(['slowing_hex']);
    expect(plan.swaps.filter((swap) => swap.fromId === 'slowing_hex')).toEqual([]);
    expect(plan.demoted.map((d) => d.itemId)).not.toContain('slowing_hex');
  });

  it('keeps an item one of the current enemies calls for', () => {
    const plan = planBuild(input({ enemyCounters: ['slowing_hex', 'swift_striker'] }));
    expect(plan).toMatchObject({ swaps: [], demoted: [] });
  });

  it('has no departure without phase statistics (older data file)', () => {
    const plan = planBuild(input({}, {}));
    expect(plan.build.phases).toEqual(BUILD.phases);
    expect(plan).toMatchObject({ swaps: [], demoted: [] });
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

describe('planBuild: the enemy team', () => {
  // Sum of each item's effects against the enemies; Titanic Magazine is needed by nothing in this build variant
  const COMP: Record<string, number> = { swift_striker: -0.025, titanic_magazine: -0.05, soul_shredder_bullets: 0.02, slowing_hex: 0.0 };
  const teamInput = (over: Partial<PlannerInput> = {}) => {
    const base = input({ phase: 0, ...over });
    return { ...base, evidence: { ...base.evidence, compScore: (id: string) => COMP[id] ?? 0, candidates: [...base.evidence.candidates, 'soul_shredder_bullets'] } };
  };
  STATS.soul_shredder_bullets = [0.12, 650];

  it('swaps an item that suits the enemy team badly for one of its category and tier that suits it better', () => {
    // Titanic Magazine (weapon T2, key core, -5.0) → Soul Shredder Bullets (weapon T2, +2.0): +7.0 points
    const plan = planBuild(teamInput());
    expect(plan.swaps[0]).toMatchObject({ fromId: 'titanic_magazine', toId: 'soul_shredder_bullets', why: 'enemies' });
    expect(plan.swaps[0].gain).toBeCloseTo(0.07);
  });

  it('needs a bigger gap for a key core item, and never takes a Tier IV for a Tier II', () => {
    // Swift Striker (key core, -2.5) is above the key core limit (-4.0); Silencer (T4) is never a candidate for a T2
    const plan = planBuild(teamInput({ ownedItems: ['titanic_magazine'] }));
    expect(plan.swaps).toEqual([]);
  });

  it('makes no team swap without the enemies (compScore absent) or for an item an enemy calls for', () => {
    expect(planBuild(input({ phase: 0 })).swaps).toEqual([]);
    expect(planBuild(teamInput({ enemyCounters: ['titanic_magazine'] })).swaps).toEqual([]);
  });
});

describe('planBuild: heading', () => {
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
