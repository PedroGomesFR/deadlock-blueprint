import { describe, expect, it, vi } from 'vitest';

const meta = {
  heroes: {
    a: {
      phaseWinRates: [0.5, 0.5, 0.52, 0.5],
      phaseStats: {
        // 20-30 min: 44 % over 600 games
        hex: [0.5, 2000, 0.51, 3000, 0.44, 600, 0, 0],
      },
    },
    old: {}, // data file cached by a version before the phase statistics
  },
};

vi.mock('./dataSource', () => ({ getMetaData: () => meta }));

const { getItemPhaseStat, phaseAt } = await import('./itemPhaseStats');

describe('item statistics by game phase', () => {
  it("uses the API's fixed phases", () => {
    expect(phaseAt(0)).toBe(0);
    expect(phaseAt(539)).toBe(0);
    expect(phaseAt(540)).toBe(1);
    expect(phaseAt(1199)).toBe(1);
    expect(phaseAt(1200)).toBe(2);
    expect(phaseAt(1800)).toBe(3);
    expect(phaseAt(4000)).toBe(3);
  });

  it("smooths the win rate towards the phase's usual one", () => {
    const stat = getItemPhaseStat('a', 'hex', 2)!;
    // (0.44 × 600 + 300 × 0.52) / (600 + 300)
    expect(stat.winRate).toBeCloseTo((0.44 * 600 + 300 * 0.52) / 900);
    expect(stat.usualWinRate).toBe(0.52);
    expect(stat.lift).toBeCloseTo(stat.winRate - 0.52);
    expect(stat.games).toBe(600);
  });

  it('has nothing for a phase without games, an unknown item, or a data file without the statistics', () => {
    expect(getItemPhaseStat('a', 'hex', 3)).toBeUndefined();
    expect(getItemPhaseStat('a', 'other', 1)).toBeUndefined();
    expect(getItemPhaseStat('old', 'hex', 1)).toBeUndefined();
    expect(getItemPhaseStat('missing', 'hex', 1)).toBeUndefined();
  });
});
