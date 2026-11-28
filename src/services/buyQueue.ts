/**
 * "Buy right now" pipeline as one pure function (tested in buyQueue.test.ts on simulated games): the counters worth
 * queueing, the purchase order, what is left to buy, the counters placed by the time they are due, and the gentle
 * 4,800 spike nudge. The priority when two items are due together, first to last:
 * 1. a key core item that is due (bought in 70% or more of the hero's games, never overtaken),
 * 2. a counter against a fed enemy that nothing owned or in the build answers,
 * 3. a lane counter against a real lane threat, after the first two items and gone at 10 min,
 * 4. a spike item (up to 2 min early, only while the spike is worth it),
 * 5. the other build items, by usual buy time,
 * 6. a team counter, once the first spike is done,
 * 7. once the build runs out: its situational items and the hero's usual late items (Tier 3-4), the ones that win most
 *    in the current phase at equal souls first (itemPhaseStats.ts), otherwise the most picked,
 * 8. a build item bought too late: players who buy it in a later phase than usual win clearly less with it.
 */
import type { DeadlockItem, HeroBuildArchetype, TacticalRecommendation } from '../data/deadlockData';
import type { LaneOutlook } from '../data/matchupStats';
import { GamePhase, phaseAt } from '../data/itemPhaseStats';
import type { Translate } from '../i18n';
import { KEY_CORE_PICK_RATE, SPIKES, InvestmentProgress, sellKeepsSpikes, spikeBadge, totalInvested } from './investments';
import {
  CounterRole,
  InventoryStatus,
  QueueEntry,
  buildPurchaseOrder,
  dropAnsweredCounters,
  effectiveOwnedSet,
  getBuildItemIds,
  getComponentIds,
  getNextPurchases,
  getPurchaseCounters,
  getSlotPlans,
  hasLaneThreat,
} from './recommendations';

/** What the player has, and what could be sold if the inventory is full. */
export interface InventoryView {
  /** Owned items, and the ones the 4,800 spikes count (investmentItems) */
  ownedItems: string[];
  investedItems: string[];
  inventoryStatus: InventoryStatus | null;
  sellCandidates: string[];
}

export interface BuyQueueInput extends InventoryView {
  build: HeroBuildArchetype;
  priorityItems: TacticalRecommendation['priorityItems'];
  matchupAlerts: TacticalRecommendation['matchupAlerts'];
  laneOutlook?: LaneOutlook;
  items: Record<string, DeadlockItem>;
  t: Translate;
  investment: InvestmentProgress;
  /** The hero's statistics of an item: pick rate and usual buy time (getHeroItemStat) */
  stat: (itemId: string) => { pickRate: number; buyTimeS: number } | undefined;
  /** The match clock in seconds when it is read */
  clockS?: number;
  /** Laning is over (isLaneOver, latched for the match) */
  laneOver: boolean;
  /** Items sold this match (MatchTracker): never suggested again, nor the components they were built from */
  soldItems?: string[];
  /** Late items beyond the build, best first (getHeroLateItems): the queue goes on with them once the build runs out */
  lateItems?: string[];
  /** The hero's win rate with an item bought in a game phase, at equal souls (getItemPhaseStat), when known */
  phaseStat?: PhaseStatLookup;
}

export type PhaseStatLookup = (itemId: string, phase: GamePhase) => { lift: number; games: number } | undefined;

export interface BuyQueue {
  /** What to buy, best first (before the locked #1) */
  queue: QueueEntry[];
  /** The counters the queue and the cards highlight */
  counters: TacticalRecommendation['priorityItems'];
}

export function computeBuyQueue(input: BuyQueueInput): BuyQueue {
  const { build, ownedItems, investedItems, inventoryStatus, sellCandidates, investment, stat } = input;
  const buyTimeS = (itemId: string) => stat(itemId)?.buyTimeS || undefined;
  const isKeyCore = (itemId: string) => (stat(itemId)?.pickRate ?? 0) >= KEY_CORE_PICK_RATE;
  const buildItemIds = getBuildItemIds(build);

  // Counters: not against an enemy that an owned or build item already answers, and lane ones only for a lane threat
  const answered = new Set([...effectiveOwnedSet(ownedItems), ...buildItemIds]);
  const priorityItems = dropAnsweredCounters(input.priorityItems, input.matchupAlerts, answered);
  const counterContext = {
    laneThreat: hasLaneThreat(input.matchupAlerts, input.laneOutlook),
    laneOver: input.laneOver,
  };
  const counters = getPurchaseCounters(priorityItems, counterContext);
  const nowS = input.clockS ?? estimateClockS(totalInvested(ownedItems));
  const phase = phaseAt(nowS);
  // The late items are bought after 15 min: judged in the 20-30 min phase at least
  const latePhase = Math.max(phase, 2) as GamePhase;
  const order = [
    ...buildPurchaseOrder(build, priorityItems, input.items, input.t, counterContext),
    ...lateGameEntries(build, input.lateItems ?? [], input.items, input.t, stat, (id) => input.phaseStat?.(id, latePhase)?.lift),
  ];

  const firstSpikeDone = investment.categories.some((c) => c.done);
  const sold = effectiveOwnedSet(input.soldItems ?? []);
  const remaining = getNextPurchases(order, ownedItems, inventoryStatus, sellCandidates, (id) => stat(id)?.buyTimeS).filter(
    (entry) => !sold.has(entry.item.id)
  );
  const placed = placeCounters(remaining, {
    nowS,
    buyTimeS,
    isKeyCore,
    laneDueS: laneCounterDueS(buildItemIds, buyTimeS),
    teamReleased: firstSpikeDone || nowS >= SPIKES[0].pushUntilMin * 60,
  });

  // The item each card will say to sell (inventory full) leaves before the spike is counted
  const soldFor = (queue: QueueEntry[], itemId: string) => {
    const plan = getSpikeSafeSlotPlans(queue.slice(0, 6), input).get(itemId);
    return plan?.kind === 'sell' ? plan.itemId : undefined;
  };
  const timely = input.phaseStat
    ? demoteLateBuys(placed, { phase, buyTimeS, isKeyCore, phaseStat: input.phaseStat, t: input.t })
    : placed;
  return {
    queue: nudgeTowardKeySpike(timely, investedItems, investment, { buyTimeS, isKeyCore, soldFor }),
    counters,
  };
}

/**
 * What each shown card does to the inventory (getSlotPlans), never selling an item whose sale would drop a finished
 * 4,800 spike. One function for the cards and for the nudge, so they can never disagree about what is sold.
 */
export function getSpikeSafeSlotPlans(shown: QueueEntry[], inventory: InventoryView) {
  const { ownedItems, investedItems, inventoryStatus, sellCandidates } = inventory;
  return getSlotPlans(shown, ownedItems, inventoryStatus, sellCandidates, (soldId, itemId) =>
    sellKeepsSpikes(investedItems, soldId, itemId)
  );
}

// ---- The steps of the pipeline above ----

/**
 * The late items beyond the build (`extra`): its situational items and the hero's usual late items, Tier 3-4. With
 * `phaseLift` (the item's win rate in the current phase at equal souls, minus the phase's usual one), the ones that
 * win most first, then the ones without enough games in that phase, most picked first; without it, most picked first
 * (a situational item no stat knows of last). The build itself stops at 18 items, one Tier 4 for most heroes: the
 * queue was empty at a median 40,000 souls spent (264 simulated games). The most picked late items are often the
 * defensive ones (Rat King, 20-30 min: Juggernaut, Escalating Resilience, Plated Armor all 2.5-3.6 points below the
 * phase's usual item), which the counters bring in when an enemy calls for them.
 */
export function lateGameEntries(
  build: HeroBuildArchetype,
  lateItems: string[],
  items: Record<string, DeadlockItem>,
  t: Translate,
  stat: BuyQueueInput['stat'],
  phaseLift: (itemId: string) => number | undefined = () => undefined
): QueueEntry[] {
  const inBuild = new Set(getBuildItemIds(build));
  const ids = [...new Set([...build.phases.situational, ...lateItems])].filter(
    (id) => !inBuild.has(id) && (items[id]?.tier ?? 0) >= 3
  );
  const pickRate = (id: string) => stat(id)?.pickRate ?? -1;
  const lift = (id: string) => phaseLift(id) ?? -Infinity;
  return ids
    .sort((a, b) => lift(b) - lift(a) || pickRate(b) - pickRate(a))
    .map((id) => ({
      item: items[id],
      reason: t('reason.lateExtra'),
      phase: build.phases.situational.includes(id) ? ('situational' as const) : undefined,
      extra: true,
    }));
}

/** Laning ends at 10 min: the game clock when it is read, otherwise about what players have spent by then. */
export const LANE_END_S = 600;
export const LANE_END_SOULS = 6400;
export const isLaneOver = (clockS: number | undefined, soulsSpent: number) =>
  clockS !== undefined ? clockS >= LANE_END_S : soulsSpent >= LANE_END_SOULS;

/**
 * Median souls spent on build items by game minute (44 meta builds, usual buy times, 2026-10-26 data). Gives a clock
 * when none is read: the same curve puts about 6,400 souls at 10 min, the end of laning (LANE_END_SOULS).
 */
const SOULS_BY_MINUTE: [number, number][] = [
  [0, 0],
  [5, 1600],
  [8, 4000],
  [10, 6400],
  [12, 8000],
  [15, 12000],
  [20, 17600],
  [25, 26400],
  [30, 34400],
];

/** Game seconds estimated from the souls spent, by the curve above (capped at 40 min). */
export function estimateClockS(soulsSpent: number): number {
  const points = SOULS_BY_MINUTE;
  if (soulsSpent >= points[points.length - 1][1]) return 40 * 60;
  const i = points.findIndex(([, souls]) => souls > soulsSpent);
  const [m0, s0] = points[i - 1] ?? points[0];
  const [m1, s1] = points[i];
  return Math.round((m0 + ((soulsSpent - s0) / (s1 - s0)) * (m1 - m0)) * 60);
}

/** A lane counter comes right after the build's first two items: just after the second one's usual buy time. */
export function laneCounterDueS(buildItemIds: string[], buyTimeS: (itemId: string) => number | undefined): number {
  const times = buildItemIds
    .map((id) => buyTimeS(id))
    .filter((time): time is number => time !== undefined)
    .sort((a, b) => a - b);
  return (times[1] ?? 240) + 1;
}

export interface DueContext {
  /** The game clock in seconds (read, or estimated from the souls spent) */
  nowS: number;
  buyTimeS: (itemId: string) => number | undefined;
  /** A key core item: bought in 70% or more of the hero's games (KEY_CORE_PICK_RATE) */
  isKeyCore: (itemId: string) => boolean;
  /** When a lane counter is due (laneCounterDueS) */
  laneDueS: number;
  /** The first 4,800 spike is done, or its window is over: the team counters (not against a fed enemy) are released */
  teamReleased: boolean;
}

const ROLE_RANK: Record<CounterRole, number> = { fed: 0, lane: 1, team: 2 };

/** The queue's own items with the time each is due: its usual buy time, an item without one following the one before. */
function withDueTimes(entries: QueueEntry[], buyTimeS: DueContext['buyTimeS']) {
  let due = 0;
  return entries.map((entry) => {
    due = buyTimeS(entry.item.id) ?? due;
    return { entry, due };
  });
}

/**
 * When a counter is due. A Tier 3-4 counter against a fed enemy cannot be bought at once: it is due at its usual buy
 * time, which is already past when an enemy is marked fed late, so it still goes to the front then.
 */
function counterDueS(counter: QueueEntry, ctx: DueContext): number {
  if (counter.role === 'lane') return ctx.laneDueS;
  if (counter.role === 'fed' && counter.item.tier <= 2) return 0;
  return ctx.buyTimeS(counter.item.id) ?? ctx.nowS;
}

/**
 * Places the counters outside the build by the time they are due, among the queue's other items (which keep their
 * order): a counter against a fed enemy at once, a lane counter right after the first two items, a team counter at
 * its usual buy time once the first spike is done. None goes ahead of a key core item that is already due. Team
 * counters before that wait out of the queue (the counters panel still lists them). Measured on 1,760 simulated
 * lineups, the queue sorted by usual buy time put the lane counter at a median 12,000 souls, after laning.
 */
export function placeCounters(queue: QueueEntry[], ctx: DueContext): QueueEntry[] {
  if (!queue.some((entry) => entry.role)) return queue;
  const items = withDueTimes(queue.filter((entry) => !entry.role), ctx.buyTimeS);
  const counters = queue
    .filter((entry) => entry.role && (entry.role !== 'team' || ctx.teamReleased))
    .map((entry) => ({ entry, due: counterDueS(entry, ctx) }))
    .sort((a, b) => a.due - b.due || ROLE_RANK[a.entry.role!] - ROLE_RANK[b.entry.role!]);

  // No counter goes before the last key core item that is already due
  let afterDueKeyCore = 0;
  items.forEach(({ entry, due }, index) => {
    if (ctx.isKeyCore(entry.item.id) && due <= ctx.nowS) afterDueKeyCore = index + 1;
  });

  for (const counter of counters) {
    const next = items.findIndex((item, index) => index >= afterDueKeyCore && item.due > counter.due);
    items.splice(next < 0 ? items.length : next, 0, counter);
  }
  return items.map((item) => item.entry);
}

/** A spike item may move to #1 only when players usually buy it this close to the current #1 (seconds). */
const NUDGE_WINDOW_S = 120;

export interface NudgeOptions {
  /** The usual buy time of an item, if known */
  buyTimeS: (itemId: string) => number | undefined;
  /** The items a spike item never moves above (default: none) */
  isKeyCore?: (itemId: string) => boolean;
  /** The item sold to make room for the #1 of a queue (inventory full), as the cards will show it */
  soldFor?: (queue: QueueEntry[], itemId: string) => string | undefined;
}

/**
 * Gentle nudge: when the #1 has no spike badge but #2 or #3 has (spikeBadge) and players usually buy it
 * at about the same time, that item becomes #1. The rest of the queue keeps its order. Never when the target
 * comes from the inventory: the queue follows the build, and the player who left it does not need it reordered.
 */
export function nudgeTowardKeySpike(
  queue: QueueEntry[],
  ownedItems: string[],
  progress: InvestmentProgress,
  { buyTimeS, isKeyCore = () => false, soldFor = () => undefined }: NudgeOptions
): QueueEntry[] {
  const hasBadge = (q: QueueEntry[]) => spikeBadge(q[0].item.id, ownedItems, progress, soldFor(q, q[0].item.id)) !== null;
  if (progress.fromInventory || queue.length < 2 || hasBadge(queue)) return queue;
  const firstTime = buyTimeS(queue[0].item.id);
  if (firstTime === undefined) return queue;
  for (const [index, spike] of queue.slice(1, 3).entries()) {
    // Never above a key core item: the spike item waits behind it
    if (queue.slice(0, index + 1).some((entry) => isKeyCore(entry.item.id))) break;
    const time = buyTimeS(spike.item.id);
    if (time === undefined || time - firstTime > NUDGE_WINDOW_S) continue;
    const nudged = [spike, ...queue.filter((entry) => entry !== spike)];
    if (hasBadge(nudged)) return nudged;
  }
  return queue;
}

/** A build item bought this much worse than the phase's usual item, at equal souls, is too late (2 win-rate points) */
export const LATE_BUY_MAX_LIFT = -0.02;
/** ...measured on at least this many games of the hero bought in that phase */
export const LATE_BUY_MIN_GAMES = 300;

export interface LateBuyContext {
  /** The current game phase (phaseAt of the clock, read or estimated) */
  phase: GamePhase;
  buyTimeS: (itemId: string) => number | undefined;
  isKeyCore: (itemId: string) => boolean;
  phaseStat: PhaseStatLookup;
  t: Translate;
}

/**
 * Build items still unbought in a later phase than players usually buy them, that players who buy them that late
 * win clearly less with (at equal souls), go to the end of the queue: bought when nothing better is left. Measured on
 * 6 heroes (Oracle+, 30 days): Haze's Slowing Hex 1.6 points below the usual item at 9-20 min, 5.4 at 20-30 min;
 * Mina's Quicksilver Reload 0.5 at 0-9 min, 10.9 at 9-20 min. Never a key core item, a counter, a late item beyond
 * the build, nor a component of another item still in the queue (its upgrade needs it).
 */
export function demoteLateBuys(queue: QueueEntry[], ctx: LateBuyContext): QueueEntry[] {
  const components = new Set(queue.flatMap((entry) => [...getComponentIds(entry.item.id)]));
  const late = new Map<QueueEntry, number>();
  for (const entry of queue) {
    const id = entry.item.id;
    const usual = ctx.buyTimeS(id);
    if (entry.role || entry.extra || usual === undefined || phaseAt(usual) >= ctx.phase) continue;
    if (ctx.isKeyCore(id) || components.has(id)) continue;
    const stat = ctx.phaseStat(id, ctx.phase);
    if (stat && stat.games >= LATE_BUY_MIN_GAMES && stat.lift <= LATE_BUY_MAX_LIFT) late.set(entry, stat.lift);
  }
  if (late.size === 0) return queue;
  const demoted = [...late].map(([entry, lift]) => ({
    ...entry,
    reason: ctx.t('reason.lateBuy', -lift),
  }));
  return [...queue.filter((entry) => !late.has(entry)), ...demoted];
}
