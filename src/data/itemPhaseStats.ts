/**
 * Win rate of an item on a hero by the game phase it was bought in (scripts/update-builds.mjs › phaseStatsFor,
 * item-flow-stats of deadlock-api.com, high ranks over 30 days), standardized to the net worth players had when they
 * bought it. The plain win rate of an item is confounded by wealth: players already ahead buy their items sooner and
 * win more, so late, expensive items looked better than they are (Infernus, Oracle+, 20-30 min: Boundless Spirit
 * 54.5 % plain, 50.8 % at equal souls). Optional fields, added after 2.1.4: a data file cached by an older version has
 * none, every function then returns undefined and the app keeps the plain win rate (itemStats).
 *
 * What it does not correct: who buys the item. A defensive item bought because the enemy is fed (Unstoppable,
 * Juggernaut, Dispel Magic) shows a low win rate against its phase because of the game it was bought in, not only
 * because of the item. The counters (generateTacticalPlan) answer those games; these numbers are for the hero's own
 * build and late items.
 */
import { getMetaData } from './dataSource';

interface GeneratedPhaseStats {
  /** phase 0..3 -> mean adjusted win rate of the hero's items bought in that phase (weighted by games) */
  phaseWinRates?: [number, number, number, number];
  /** itemId -> [win rate, games] for phase 0, then 1, 2, 3 (0, 0 when too few games in that phase) */
  phaseStats?: Record<string, [number, number, number, number, number, number, number, number]>;
}

const phaseData = (): Record<string, GeneratedPhaseStats> =>
  (getMetaData() as unknown as { heroes?: Record<string, GeneratedPhaseStats> }).heroes ?? {};

/** The API's fixed phases: 0-9 min, 9-20 min, 20-30 min, 30 min and more. */
export type GamePhase = 0 | 1 | 2 | 3;
export const PHASE_STARTS_S = [0, 9 * 60, 20 * 60, 30 * 60] as const;

export const phaseAt = (clockS: number): GamePhase =>
  clockS >= PHASE_STARTS_S[3] ? 3 : clockS >= PHASE_STARTS_S[2] ? 2 : clockS >= PHASE_STARTS_S[1] ? 1 : 0;

/** Win rates are smoothed towards the phase's usual one, as if this many games had been played at that rate */
const SMOOTHING_GAMES = 300;

export interface ItemPhaseStat {
  phase: GamePhase;
  winRate: number; // smoothed, at equal souls, when bought in this phase
  usualWinRate: number; // the mean of the hero's items bought in this phase
  lift: number; // winRate - usualWinRate (0.031 = 3.1 points better than the phase's usual item)
  games: number;
}

/** How the hero does with this item when it is bought in this phase, at equal souls. */
export function getItemPhaseStat(heroId: string, itemId: string, phase: GamePhase): ItemPhaseStat | undefined {
  const hero = phaseData()[heroId];
  const row = hero?.phaseStats?.[itemId];
  const usual = hero?.phaseWinRates?.[phase];
  if (!row || !usual) return undefined;
  const rate = row[phase * 2];
  const games = row[phase * 2 + 1];
  if (!(games > 0)) return undefined;
  const winRate = (rate * games + SMOOTHING_GAMES * usual) / (games + SMOOTHING_GAMES);
  return { phase, winRate, usualWinRate: usual, lift: winRate - usual, games };
}
