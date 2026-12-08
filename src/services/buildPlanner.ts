/**
 * The build planner (match companion, part 1, docs/superpowers/specs/2026-11-28-match-companion-planner-design.md):
 * adjusts the active build to the match, on evidence only. The buy queue (buyQueue.ts) then runs on the adjusted
 * build: the planner decides which items, the queue their order, slots, sales and spikes.
 *
 * Part 1 only makes late-buy departures: an item whose usual phase is past is judged in the current phase, at equal
 * souls (itemPhaseStats.ts), and replaced by a better item of its shop category, or left for the end of the queue.
 * Counters are never judged here: these win rates are over all games, and a counter is bought because an enemy calls
 * for it (Healbane bought late is bought against healers, in games that are often going badly already). Measured on
 * the 264 simulated games, judging them this way left 858 counter-steps out of the queue. Part 2 judges them on the
 * games against that enemy.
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
/** A plan item this bad against the enemy team (sum of its effects against the enemies: 2 points) is swapped... */
export const COMP_MAX_SCORE = -0.02;
/** ...a key core item only this bad (4 points) */
export const COMP_KEY_CORE_MAX_SCORE = -0.04;
/** ...for an item of its shop category and tier that suits the team at least 3 points better */
export const COMP_SWAP_MIN_GAIN = 0.03;

export interface PlanSwap {
  fromId: string;
  toId: string;
  phase: GamePhase;
  gain: number; // win-rate points over the replaced item (0.099 = 9.9)
  /** Why: bought too late ('late', the default for swaps saved before 'enemies' existed), or the enemy team */
  why?: 'late' | 'enemies';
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
  /**
   * How much an item suits the enemy team: the sum of its effects against each enemy for the hero (compScore of
   * matchupStats.ts). Absent until enough enemies are known (the app passes it from 4 voted enemies).
   */
  compScore?: (itemId: string) => number;
}

export interface PlannerInput {
  build: HeroBuildArchetype;
  /** The current game phase (phaseAt of the clock, read or estimated from the souls spent) */
  phase: GamePhase;
  ownedItems: string[];
  soldItems: string[];
  /** The locked #1 of the buy queue: never replaced nor demoted */
  lockedItemId: string | null;
  /**
   * The items that answer one of the current enemies (generateTacticalPlan: its counters and each enemy's best
   * counters): never replaced nor demoted, the enemy calls for them. Without this, the 264 simulated games swapped
   * Billy's Healbane for Colossus and Nurse Harrow's Unstoppable for Divine Barrier: these items' win rate over all
   * games says nothing about the games against the enemy they answer.
   */
  enemyCounters: string[];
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
  const calledFor = new Set(input.enemyCounters);
  for (const itemId of planIds()) {
    if (owned.has(itemId) || sold.has(itemId) || itemId === input.lockedItemId || calledFor.has(itemId)) continue;
    // A replacement is not judged again: it was the best choice when it came in (Billy: Grit → Bullet Resilience,
    // then Bullet Resilience → Phantom Strike a phase later, in the simulated games)
    if (swaps.some((swap) => swap.toId === itemId)) continue;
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

  // Departures for the enemy team: an item that suits it badly gives way to one of its shop category and tier (the
  // build keeps its pace: no 6,400-soul item at 5 min) that suits it at least 3 points better
  const compScore = evidence.compScore;
  if (compScore) {
    const demotedIds = new Set(demoted.map((d) => d.itemId));
    for (const itemId of planIds()) {
      if (swaps.length >= MAX_SWAPS_PER_MATCH) break;
      if (owned.has(itemId) || sold.has(itemId) || itemId === input.lockedItemId || calledFor.has(itemId)) continue;
      if (demotedIds.has(itemId) || swaps.some((swap) => swap.toId === itemId)) continue;
      if (planIds().some((other) => other !== itemId && !owned.has(other) && getComponentIds(other).has(itemId))) continue;
      const item = ITEMS_DB[itemId];
      const own = compScore(itemId);
      const isKeyCore = (evidence.stat(itemId)?.pickRate ?? 0) >= KEY_CORE_PICK_RATE;
      if (!item || own > (isKeyCore ? COMP_KEY_CORE_MAX_SCORE : COMP_MAX_SCORE)) continue;
      const inPlan = new Set(planIds());
      let best: { toId: string; score: number } | undefined;
      for (const candidateId of evidence.candidates) {
        const candidate = ITEMS_DB[candidateId];
        if (!candidate || candidate.category !== item.category || candidate.tier !== item.tier) continue;
        if (inPlan.has(candidateId) || owned.has(candidateId) || sold.has(candidateId)) continue;
        if ((evidence.stat(candidateId)?.pickRate ?? 0) < SWAP_MIN_PICK_RATE) continue;
        const score = compScore(candidateId);
        if (score - own >= COMP_SWAP_MIN_GAIN && (!best || score > best.score)) best = { toId: candidateId, score };
      }
      if (!best) continue;
      replace(itemId, best.toId);
      swaps.push({ fromId: itemId, toId: best.toId, phase, gain: best.score - own, why: 'enemies' });
    }
  }

  // Where the build is heading: its next big items, in the order players usually buy them
  const buyTime = (id: string) => evidence.stat(id)?.buyTimeS ?? Infinity;
  const heading = planIds()
    .filter((id) => (ITEMS_DB[id]?.tier ?? 0) >= 3 && !owned.has(id) && !sold.has(id))
    .sort((a, b) => buyTime(a) - buyTime(b))
    .slice(0, MAX_HEADING);

  return { build: { ...input.build, phases }, swaps, demoted, heading };
}
