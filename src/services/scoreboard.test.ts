import { describe, expect, it } from 'vitest';
import { needsScoreboardLook, SCOREBOARD_REMINDER_EVERY_MS } from './scoreboard';

describe('needsScoreboardLook', () => {
  const now = 10_000_000;

  it('waits for the players to have items, and for a match clock', () => {
    expect(needsScoreboardLook(undefined, null, now)).toBe(false);
    expect(needsScoreboardLook(120, null, now)).toBe(false);
    expect(needsScoreboardLook(180, null, now)).toBe(true);
  });

  it('asks again 3 minutes after the scoreboard was last seen', () => {
    expect(needsScoreboardLook(900, now - 60_000, now)).toBe(false);
    expect(needsScoreboardLook(900, now - SCOREBOARD_REMINDER_EVERY_MS + 1, now)).toBe(false);
    expect(needsScoreboardLook(900, now - SCOREBOARD_REMINDER_EVERY_MS, now)).toBe(true);
  });
});
