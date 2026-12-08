/**
 * What the application concludes from each scan (every 350 ms): my hero, the lineups, my lane, my souls and the
 * items I own. Kept out of React so that a recorded game can be replayed through the very same rules
 * (matchTracker.test.ts); App.tsx applies the returned update to its state.
 *
 * The rules below were tuned on whole recorded games (journal de partie, AGENTS.md § 1): keep their comments.
 */
import { ITEMS_DB, type LaneColor, type LaneMode } from '../data/deadlockData';
import { getComponentIds, InventoryStatus } from './recommendations';
import { ItemAbsence, ItemConfirmation, SlotVoter, StableValue } from './detectionStabilizer';
import type { VisionDetectionResult } from './visionScanner';

/** The part of the application state the scanner reads and updates. */
export interface MatchSnapshot {
  myHeroId: string;
  heroLocked: boolean;
  ownedItems: string[];
  soldItems: string[]; // left the inventory this match without being upgraded: never suggested again this match
  manualOwned: Set<string>; // marked by hand ("Skip"): never removed by the scanner
  manuallyExcluded: Set<string>; // removed by hand: never added back by the scanner
  laneColor: LaneColor;
  laneMode: LaneMode;
  allyPartnerId: string | null;
  laneEnemyIds: string[];
  teamEnemyIds: string[];
  currentSouls: number | null;
  inventoryStatus: InventoryStatus | null;
}

export type MatchPatch = Partial<
  Pick<
    MatchSnapshot,
    | 'myHeroId'
    | 'laneColor'
    | 'laneMode'
    | 'allyPartnerId'
    | 'laneEnemyIds'
    | 'teamEnemyIds'
    | 'ownedItems'
    | 'soldItems'
    | 'currentSouls'
    | 'inventoryStatus'
  >
>;

/** Who is alive in each slot of the top bar, from my team's point of view (slots go by lane pairs). */
export interface TeamBoard {
  allies: { heroId: string | null; dead: boolean }[]; // 6 slots, hero voted over the match
  enemies: { heroId: string | null; dead: boolean }[];
  mySlot: number; // my slot among the allies, -1 when unknown
  clock?: MatchClock; // match clock, read every few seconds and extrapolated in between (clockAt)
  souls?: { ally: number; enemy: number }; // souls of each team, in thousands as the top bar shows them
}

/** The match clock read at a given time: `seconds` on the clock at `at` (Date.now()). */
export interface MatchClock {
  seconds: number;
  at: number;
}

/** The match clock at `now`, extrapolated from its last reading. */
export const clockAt = (clock: MatchClock, now: number) => clock.seconds + Math.max(0, now - clock.at) / 1000;

/**
 * Items of a player seen on the scoreboard (TAB, also shown while dead), by hero: the only screen where the enemies'
 * items are visible. `items` in the order the scoreboard lists them (buying order), icons not recognized left out.
 */
export interface SeenPlayerItems {
  ally: boolean;
  items: string[];
  unknown: number; // icons on the scoreboard that matched no item
  at: number; // Date.now() of the reading
}
export type PlayerItemsMap = Record<string, SeenPlayerItems>;

export interface MatchUpdate {
  patch: MatchPatch;
  /** Every player's items seen on the scoreboard, whenever they changed ({} at a new match). */
  playerItems?: PlayerItemsMap;
  /** Who is dead right now; null once the top bar has not been seen for a while (shop, menus, end of match). */
  board: TeamBoard | null;
  heroLocked?: boolean; // new lock state of my hero
  clearOwned: boolean; // new match or other hero: owned items (scanned and by hand) are forgotten before `patch`
  /** Decisions for the game log, in order; 'restart': new match detected, the current game log is closed. */
  log: { kind: 'event' | 'restart'; text: string }[];
  changes: string[]; // short summary of what changed
  /** Capture whose format the scanner is not calibrated for: nothing was applied. */
  formatIssue?: { width: number; height: number };
  /** Deadlock is captured but no game screen has been recognized for a long time. */
  hudMissing: boolean;
}

// Above any respawn timer: a "foreign" inventory still on screen after that really is mine (sold + bought)
const FOREIGN_INVENTORY_MAX_SCANS = 250; // ~90 s

// Sold items: several items leaving within a few seconds is never a sale (one at a time, at the shop) but a new
// match missed, or someone else's inventory taken for mine (recorded games: 5, 9 and 12 items "sold" at once, the
// build's key items then never suggested again)
const SOLD_BURST_MS = 5000;
const SOLD_BURST_MIN = 3;

// Between two matches there is always longer than this without the top bar or the shop on screen
export const NEW_MATCH_MIN_GAP_MS = 30000;
// ...and the new match's lineup is read within its first minutes: later, a lineup change is never a new match.
// Replay of a recorded game (old scanner, slot order rarely known): its first full lineup came 7.6 min in and
// wiped the items and unlocked the hero mid-game, which then flipped 3 times on the ability icons.
const NEW_MATCH_WINDOW_MS = 3 * 60 * 1000;
// ...or the match clock starts over: back under 3:00, at least 3 min below where the last match's clock would be.
// The lineup alone missed new matches with 3 of the 6 enemies in common (the same players queued again): the last
// hero stayed locked, its items owned, then all marked sold (2 recorded games: the new hero's key items never
// suggested). Only in the window above, so an OCR slip (a dropped leading digit, 10:30 read 0:30) decides nothing.
const CLOCK_RESTART_MAX_S = 180;
const CLOCK_RESTART_DROP_S = 180;

// The scanner normalizes 16:9, 16:10, 21:9, 32:9, 4:3, 5:4 and windowed frames onto 1920x1080
const MIN_ASPECT_RATIO = 1.2; // 5:4 (1.25) and 4:3 (1.33)
const MAX_ASPECT_RATIO = 3.8; // 32:9 super-ultrawide (3.55)
const FORMAT_SCANS = 3;
// Deadlock captured this long without any game screen: the HUD is probably not where the scanner looks
const HUD_MISSING_AFTER_MS = 5 * 60 * 1000;

export const LANE_BY_PAIR: LaneColor[] = ['yellow', 'blue', 'orange'];

// Who is dead is only shown while the top bar was seen this recently: in the shop or the menus it is unknown
const BOARD_STALE_MS = 15000;
// Scoreboard: a player's item list is adopted once read the same on 2 scoreboard frames in a row (holding TAB 2 s
// gives ~6), so a frame of the scoreboard opening or closing is never used
const SCOREBOARD_SCANS = 2;
// Top bar OCR (one reading every ~4 s): a reading that disagrees with the current value is only adopted once the next
// one agrees with it (OCR slip, or a new match / a paused game)
const CLOCK_TOLERANCE_S = 3;
const TEAM_SOULS_TOLERANCE = 0.15; // the team souls only grow: at most 15 % (or 5k) between two readings
const TEAM_SOULS_MIN_TOLERANCE = 5;

/** Is the captured frame a valid landscape game resolution (16:9, 16:10, 21:9, 32:9, 4:3, windowed)? */
export function isSupportedFormat(width?: number, height?: number): boolean {
  if (!width || !height) return true;
  if (width < 640 || height < 360) return false;
  const ratio = width / height;
  return ratio >= MIN_ASPECT_RATIO && ratio <= MAX_ASPECT_RATIO;
}

/**
 * An inventory that cannot be mine (spectated teammate while dead): in the same frame, at least 2 of my items
 * are gone and 2 unknown items appeared. Upgrades don't count (the new item replaces its component), nor do
 * items that unrecognized slots may be hiding (active item on cooldown).
 */
export function isForeignInventory(ownedIds: string[], seenIds: string[], unmatchedSlots: number): boolean {
  const owned = new Set(ownedIds);
  const seen = new Set(seenIds);
  const appeared = seenIds.filter((id) => !owned.has(id));
  const replacedComponents = new Set<string>();
  const unexplainedNew = appeared.filter((id) => {
    const components = [...getComponentIds(id)].filter((c) => owned.has(c));
    components.forEach((c) => replacedComponents.add(c));
    return components.length === 0;
  });
  const missing = ownedIds.filter((id) => !seen.has(id) && !replacedComponents.has(id));
  // 3+ new items in one frame are never bought one by one: a teammate's inventory while I own 0-1 items (a recorded
  // game, dead at 7 min: 3 items added, then "sold"), which the rule above cannot see
  const manyAppeared = ownedIds.length >= 1 && unexplainedNew.length >= 3;
  return (missing.length - unmatchedSlots >= 2 && unexplainedNew.length >= 2) || manyAppeared;
}

const formatClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const overlap = (a: (string | null | undefined)[], b: (string | null | undefined)[]) =>
  a.filter((id) => id && b.includes(id)).length;

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * A value read by OCR every few seconds: kept while each reading agrees with it, replaced only by two readings in a
 * row that agree with each other.
 */
class CheckedReading<T> {
  value: T | null = null;
  private candidate: T | null = null;

  constructor(private readonly agrees: (current: T, next: T) => boolean) {}

  push(next: T): void {
    if (this.value && this.agrees(this.value, next)) {
      this.value = next;
      this.candidate = null;
    } else if (this.candidate && this.agrees(this.candidate, next)) {
      this.value = next;
      this.candidate = null;
    } else {
      this.candidate = next;
    }
  }

  reset(): void {
    this.value = null;
    this.candidate = null;
  }
}

// My souls (OCR of the bottom-left counter, kept by the scanner until its digits change): a reading only grows by
// farming. A jump (a digit added or dropped by the OCR: 2,472 -> 24,388, 3,312 -> 331 in a 2.0.2 game log, or a
// purchase) is adopted once a newer reading agrees with it, or once it stayed the reading for SOULS_HOLD_MS. Replay
// of that 40 min game: souls shown 3x too high or too low 10 times out of 2,192 samples instead of 32.
const SOULS_HOLD_MS = 2000;
const soulsAgree = (current: number, next: number) =>
  next >= current - 30 && next - current <= Math.max(2500, current * 0.6);

const teamSoulsAgree = (a: number, b: number) =>
  b >= a - 1 && b - a <= Math.max(TEAM_SOULS_MIN_TOLERANCE, a * TEAM_SOULS_TOLERANCE);

export class MatchTracker {
  // Anti-flicker: a detection is applied only once it has been seen several scans in a row (350 ms each)
  private heroStabilizer = new StableValue<string>(3, (id) => id);
  private allyStabilizer = new StableValue<{ partnerId?: string; laneColor?: LaneColor }>(
    4,
    (a) => `${a.partnerId ?? ''}|${a.laneColor ?? ''}`
  );
  // Portraits of both teams, voted slot by slot over the whole match
  private allyVoter = new SlotVoter();
  private enemyVoter = new SlotVoter();
  // Occupied / padlocked slot counts (inventory full or not): a single transition frame (shop opening, padlock
  // hidden for a moment) must not make the "⇄ Sell" hint blink
  private slotCountsStabilizer = new StableValue<{ occupied: number; locked: number }>(
    3,
    (c) => `${c.occupied}|${c.locked}`
  );
  private itemConfirmation = new ItemConfirmation(3);
  // ~2 s missing from a readable inventory before an item is dropped (sold, upgraded, previous match); ~10 s when
  // 3+ items are missing together (a game log showed all 11 items dropped 11 times by the shop's fade-out)
  private itemAbsence = new ItemAbsence(6, 30, 3);
  private foreignInventoryStreak = 0;
  private inventoryIgnoreReason = '';
  // A new match can only be detected after NEW_MATCH_MIN_GAP_MS without any game screen (end screen, menus,
  // matchmaking, loading), until the first full enemy lineup of the next game screens
  private lastGameScreenAt = 0;
  private newMatchPossible = true;
  private newMatchUntil = Infinity;
  // Respawn timer on each portrait (6 allies then 6 enemies), confirmed over 2 scans
  private deadStabilizers = Array.from({ length: 12 }, () => new StableValue<boolean>(2, String));
  private dead: boolean[] = new Array(12).fill(false);
  private lastBoardAt = -Infinity;
  // Match clock and team souls of the top bar (background OCR: each reading is handled once)
  private clock = new CheckedReading<MatchClock>(
    (current, next) => Math.abs(next.seconds - clockAt(current, next.at)) <= CLOCK_TOLERANCE_S
  );
  private teamSouls = new CheckedReading<{ ally: number; enemy: number }>(
    (current, next) => teamSoulsAgree(current.ally, next.ally) && teamSoulsAgree(current.enemy, next.enemy)
  );
  private lastTopBarAt = -Infinity;
  private pendingSouls: { value: number; since: number } | null = null;
  private formatStabilizer = new StableValue<boolean>(FORMAT_SCANS, (ok) => String(ok));
  private formatSupported = true;
  private deadlockSince: number | null = null;
  // Items of each scoreboard column (6 allies, 6 enemies), confirmed over SCOREBOARD_SCANS frames, kept by hero
  private scoreboardStabilizers = Array.from(
    { length: 12 },
    () => new StableValue<(string | null)[]>(SCOREBOARD_SCANS, (items) => items.map((id) => id ?? '?').join(' '))
  );
  private playerItems: PlayerItemsMap = {};
  // The last confirmed match clock, kept across the gap between two matches (CLOCK_RESTART_*)
  private lastClock: MatchClock | null = null;
  private gapSinceClock = false; // a gap without game screens since lastClock (only then can the clock start over)
  // Items that left the owned list in the last SOLD_BURST_MS, and when
  private recentGone = new Map<string, number>();
  // The inventory slot ("1.1".."2.6") each item was last recognized in
  private lastSlotOf = new Map<string, string>();

  /** Forgets everything learnt about the owned items (new match, Reset). */
  resetOwned(): void {
    this.itemConfirmation.reset();
    this.itemAbsence.reset();
    this.slotCountsStabilizer.reset();
    this.foreignInventoryStreak = 0;
    this.recentGone.clear();
    this.lastSlotOf.clear();
  }

  private resetBoard(): void {
    this.deadStabilizers.forEach((s) => s.reset());
    this.dead.fill(false);
    this.lastBoardAt = -Infinity;
    this.clock.reset();
    this.teamSouls.reset();
  }

  /**
   * The death cam shows the killer's top bar: their team on the left (my enemies), mine on the right (me included).
   * My hero among the enemies only counts once my team's votes confirm it (a hero locked from the last match may be
   * played by an enemy in the new one).
   */
  private isFlippedView(allySlots: (string | null)[], enemySlots: (string | null)[], myHeroId: string): boolean {
    const votedAllies = this.allyVoter.result();
    const votedEnemies = this.enemyVoter.result();
    return (
      (votedAllies.includes(myHeroId) && enemySlots.includes(myHeroId)) ||
      overlap(allySlots, votedEnemies) >= 2 ||
      overlap(enemySlots, votedAllies) >= 2
    );
  }

  /** The souls to show for this reading (SOULS_HOLD_MS), null to keep the current ones. */
  private checkSouls(value: number, current: number | null, now: number): number | null {
    const pending = this.pendingSouls;
    const adopt =
      current === null ||
      soulsAgree(current, value) ||
      (pending !== null && pending.value !== value && soulsAgree(pending.value, value)) ||
      (pending !== null && pending.value === value && now - pending.since >= SOULS_HOLD_MS);
    if (adopt) {
      this.pendingSouls = null;
      return value;
    }
    if (pending?.value !== value) this.pendingSouls = { value, since: now };
    return null;
  }

  /** Forgets the players' items seen on the scoreboard (new match, Reset). */
  resetPlayerItems(): void {
    this.scoreboardStabilizers.forEach((s) => s.reset());
    this.playerItems = {};
  }

  /** My hero was picked by hand: re-detection starts over. */
  resetHero(): void {
    this.heroStabilizer.reset();
  }

  push(detection: VisionDetectionResult, state: MatchSnapshot, now: number): MatchUpdate {
    const update: MatchUpdate = { patch: {}, board: null, clearOwned: false, log: [], changes: [], hudMissing: false };
    const event = (text: string) => update.log.push({ kind: 'event', text });
    const isGameScreen = Boolean(detection.hudVisible || detection.shopOpen);

    // Capture in another format than 16:9 (ultrawide, 16:10, windowed with borders): every coordinate would be
    // wrong. Nothing is applied, and the application says why instead of showing wrong recommendations.
    if (detection.isDeadlockWindow) {
      const stable = this.formatStabilizer.push(isSupportedFormat(detection.frameWidth, detection.frameHeight));
      if (stable !== undefined) this.formatSupported = stable;
    } else {
      this.formatStabilizer.reset();
      this.formatSupported = true;
    }
    if (!this.formatSupported) {
      update.formatIssue = { width: detection.frameWidth ?? 0, height: detection.frameHeight ?? 0 };
      return update;
    }

    if (isGameScreen) {
      if (now - this.lastGameScreenAt >= NEW_MATCH_MIN_GAP_MS) {
        this.newMatchPossible = true;
        this.newMatchUntil = now + NEW_MATCH_WINDOW_MS;
        this.gapSinceClock = true;
        // A new match may start: its portraits are voted from scratch
        this.allyVoter.reset();
        this.enemyVoter.reset();
        this.resetBoard();
      }
      this.lastGameScreenAt = now;
    }
    if (detection.isDeadlockWindow) {
      this.deadlockSince ??= now;
      update.hudMissing = now - Math.max(this.lastGameScreenAt, this.deadlockSince) > HUD_MISSING_AFTER_MS;
    } else {
      this.deadlockSince = null;
    }

    let owned = state.ownedItems;
    let heroLocked = state.heroLocked;
    const clearOwned = () => {
      this.resetOwned();
      this.lastClock = null; // this match's clock starts from nothing
      update.clearOwned = true;
      owned = [];
      // The players' items belong to the match too
      this.resetPlayerItems();
      update.playerItems = {};
    };
    const lockHero = (locked: boolean) => {
      heroLocked = locked;
      update.heroLocked = locked;
    };
    const startNewMatch = (why: string) => {
      update.log.push({ kind: 'restart', text: `Nouvelle partie : ${why} (objets vidés, héros déverrouillé)` });
      clearOwned();
      lockHero(false); // my hero is re-detected (and re-locked) for this new match
      this.heroStabilizer.reset();
      this.newMatchPossible = false;
      update.changes.push('newMatch');
    };

    // My hero: auto-detected once per match, then locked. While dead (death cam, spectating a teammate)
    // the screen shows other heroes; once locked, the hero only changes at the next match (new enemy
    // lineup) or when picked by hand.
    // The ability icons are a weak fallback (icons for 18 heroes only, cooldown numbers fool them): playing Rat King,
    // whose highlighted portrait was never found, they read Pocket or Paradox, and the hero flipped between the two
    // every few seconds, wiping the owned items each time (15 times in 2.5 min). They may only replace a hero who
    // is not on my team (the last match's) by one who is.
    let activeHeroId = state.myHeroId;
    const alliesSoFar = this.allyVoter.result();
    const abilityHeroId =
      detection.abilityHeroId &&
      alliesSoFar.includes(detection.abilityHeroId) &&
      !alliesSoFar.includes(state.myHeroId)
        ? detection.abilityHeroId
        : undefined;
    const heroEvidence = detection.highlightedHeroId ?? abilityHeroId;
    const stableHeroId = heroEvidence ? this.heroStabilizer.push(heroEvidence) : undefined;
    if (stableHeroId && !heroLocked) {
      // Only the highlighted portrait is trusted enough to lock (cooldown numbers fool the abilities)
      if (stableHeroId === detection.highlightedHeroId) {
        lockHero(true);
        event(`Héros verrouillé : ${stableHeroId} (portrait surligné)`);
      }
      if (stableHeroId !== state.myHeroId) {
        event(`Héros changé : ${state.myHeroId} → ${stableHeroId} (objets possédés vidés)`);
        // Another hero = another match: the previous match's items and portraits no longer apply
        activeHeroId = stableHeroId;
        update.patch.myHeroId = stableHeroId;
        this.allyStabilizer.reset();
        this.allyVoter.reset();
        this.enemyVoter.reset();
        this.resetBoard();
        clearOwned();
        update.changes.push(`hero:${stableHeroId}`);
      }
    }

    // Another hero highlighted than my locked one (spectating a teammate): inventory, souls and lane are
    // left untouched. Only the highlighted portrait counts: a whole game log showed the abilities reading
    // Infernus as Paradox in a third of the frames, which kept ignoring my own inventory while alive.
    // The death cam shows the killer's own HUD (their team on the left, their portrait highlighted) with
    // frames without any highlight in between.
    const heroOnScreen = detection.highlightedHeroId;
    const isWatchingOtherHero = heroLocked && heroOnScreen !== undefined && heroOnScreen !== activeHeroId;

    // Portrait votes, only from my team's point of view: never from the death cam's killer HUD (its left side
    // holds my enemies, its right side my team, me included). Spectating a teammate keeps my team on the left, so
    // those frames vote: a hero locked from the last match took the new one's highlighted hero for a spectated
    // teammate, no lineup was voted, and the new match was never detected (my inventory ignored on 64 % of a game).
    // For the same reason my hero among the enemies only means the killer's view once my team's votes confirm it.
    const allySlots = detection.allySlots;
    const enemySlots = detection.enemySlots;
    if (detection.hudVisible && allySlots && enemySlots) {
      if (!this.isFlippedView(allySlots, enemySlots, activeHeroId)) {
        this.allyVoter.push(allySlots);
        this.enemyVoter.push(enemySlots);
        // Who is dead, read from the same frames: the death cam would swap the two teams
        if (detection.allyDead && detection.enemyDead) {
          [...detection.allyDead, ...detection.enemyDead].forEach((dead, i) => {
            const stable = this.deadStabilizers[i].push(dead);
            if (stable !== undefined) this.dead[i] = stable;
          });
          this.lastBoardAt = now;
        }
      }
    }
    // Match clock and team souls, read in the background from an earlier frame: the clock is the same on every
    // screen, the team souls only count from my team's point of view (that frame's portraits, not the death cam's)
    const topBar = detection.topBar;
    if (topBar && topBar.at > this.lastTopBarAt) {
      this.lastTopBarAt = topBar.at;
      if (topBar.clockS !== undefined) {
        const before = this.clock.value;
        this.clock.push({ seconds: topBar.clockS, at: topBar.at });
        const confirmed = this.clock.value;
        if (confirmed && confirmed !== before) {
          const previous = this.lastClock;
          const restarted =
            previous !== null &&
            this.gapSinceClock &&
            now <= this.newMatchUntil &&
            confirmed.seconds <= CLOCK_RESTART_MAX_S &&
            clockAt(previous, confirmed.at) - confirmed.seconds >= CLOCK_RESTART_DROP_S;
          if (restarted) {
            startNewMatch(`chrono ${formatClock(clockAt(previous, previous.at))} → ${formatClock(confirmed.seconds)}`);
          }
          this.lastClock = confirmed;
          this.gapSinceClock = false;
        }
      }
      if (
        topBar.allySouls !== undefined &&
        topBar.enemySouls !== undefined &&
        !this.isFlippedView(topBar.allySlots, topBar.enemySlots, activeHeroId)
      ) {
        this.teamSouls.push({ ally: topBar.allySouls, enemy: topBar.enemySouls });
      }
    }

    const votedAllies = this.allyVoter.result();
    const votedEnemies = this.enemyVoter.result();
    // My slot among the voted allies gives my lane (slots go by lane pairs) and my lane partner
    const mySlot = votedAllies.indexOf(activeHeroId);
    if (now - this.lastBoardAt <= BOARD_STALE_MS) {
      update.board = {
        allies: votedAllies.map((heroId, i) => ({ heroId, dead: this.dead[i] })),
        enemies: votedEnemies.map((heroId, i) => ({ heroId, dead: this.dead[6 + i] })),
        mySlot,
        ...(this.clock.value ? { clock: this.clock.value } : {}),
        ...(this.teamSouls.value ? { souls: this.teamSouls.value } : {}),
      };
    }
    let lanePair = mySlot >= 0 ? Math.floor(mySlot / 2) : -1;

    if (!isWatchingOtherHero) {
      let stableAlly: { partnerId?: string; laneColor?: LaneColor } | undefined;
      if (mySlot >= 0) {
        const partnerId = votedAllies[mySlot % 2 === 0 ? mySlot + 1 : mySlot - 1] ?? undefined;
        stableAlly = { partnerId, laneColor: LANE_BY_PAIR[lanePair] };
      } else {
        const detectedPartnerId = detection.detectedPartnerId ?? detection.detectedAllyIds[0];
        if (detectedPartnerId || detection.detectedLaneColor) {
          stableAlly = this.allyStabilizer.push({ partnerId: detectedPartnerId, laneColor: detection.detectedLaneColor });
          if (stableAlly?.laneColor) lanePair = LANE_BY_PAIR.indexOf(stableAlly.laneColor);
        }
      }
      if (stableAlly?.laneColor && stableAlly.laneColor !== state.laneColor) {
        update.patch.laneColor = stableAlly.laneColor;
      }
      if (stableAlly?.partnerId) {
        if (state.laneMode !== 'duo') update.patch.laneMode = 'duo';
        if (state.allyPartnerId !== stableAlly.partnerId) {
          update.patch.allyPartnerId = stableAlly.partnerId;
          update.changes.push(`partner:${stableAlly.partnerId}`);
        }
      }
    }

    if (votedEnemies.some(Boolean)) {
      // My lane pair unknown on this frame: the current lane colour (otherwise the split would change every frame)
      if (lanePair < 0) lanePair = LANE_BY_PAIR.indexOf(update.patch.laneColor ?? state.laneColor);
      // Sorted so that a mere change of order is not a change of lineup
      const laneSlots = lanePair >= 0 ? [lanePair * 2, lanePair * 2 + 1] : [];
      const known = votedEnemies
        .map((id, slot) => ({ id, slot }))
        .filter((e): e is { id: string; slot: number } => Boolean(e.id));
      const laneIds = (laneSlots.length > 0 ? known.filter((e) => laneSlots.includes(e.slot)) : known.slice(0, 2)).map(
        (e) => e.id
      );
      const lane = [...laneIds].sort();
      const team = known
        .map((e) => e.id)
        .filter((id) => !laneIds.includes(id))
        .sort();

      // Mostly different enemies (same hero picked again) = new match: drop last match's items. Only
      // after a long stretch without any game screen: mid-game, dead enemies turn into unreadable
      // silhouettes, the lineup shrinks to 1-3 heroes then grows back, which looked like a new match
      // (4 times in one game: owned items wiped, hero unlocked then switched on the end screen).
      const previousLineup = new Set([...state.laneEnemyIds, ...state.teamEnemyIds]);
      const lineup = [...lane, ...team];
      const common = lineup.filter((id) => previousLineup.has(id)).length;
      if (now > this.newMatchUntil) this.newMatchPossible = false;
      // Half of a full lineup in common is a new match too: the same players often queue again (a recorded game, 3
      // of 6 in common, was missed). A full lineup voted right after a gap is the new match's.
      const mostlyNew = common * 2 < lineup.length || (lineup.length === 6 && common * 2 <= lineup.length);
      const isNewMatch = this.newMatchPossible && previousLineup.size > 0 && lineup.length >= 4 && mostlyNew;
      if (lineup.length >= 4) this.newMatchPossible = false;
      if (isNewMatch) {
        startNewMatch(`ennemis [${[...previousLineup].join(',')}] → [${lineup.join(',')}]`);
      }
      // Within a match, enemies only leave the lineup by dying (unreadable portrait): keep the fuller one,
      // so the counters do not change every time an enemy is dead
      if (isNewMatch || lineup.length >= previousLineup.size) {
        if (!sameList(lane, state.laneEnemyIds)) update.patch.laneEnemyIds = lane;
        if (!sameList(team, state.teamEnemyIds)) update.patch.teamEnemyIds = team;
        if (update.patch.laneEnemyIds || update.patch.teamEnemyIds) update.changes.push('enemies');
      }
    }

    // Scoreboard (TAB): every player's items, by the hero voted in each slot. Only from my team's point of view (the
    // frame's portraits): the death cam's top bar has the killer's team on the left.
    const boardItems = detection.scoreboardItems;
    if (
      detection.scoreboardOpen &&
      boardItems &&
      allySlots &&
      enemySlots &&
      !this.isFlippedView(allySlots, enemySlots, activeHeroId)
    ) {
      let changed = false;
      boardItems.slice(0, 12).forEach((items, i) => {
        const stable = this.scoreboardStabilizers[i].push(items);
        const heroId = i < 6 ? votedAllies[i] : votedEnemies[i - 6];
        if (!stable || !heroId) return;
        const known = stable.filter((id): id is string => id !== null);
        const unknown = stable.length - known.length;
        // A column read empty (corners missed) never erases a list: items are never all sold at once
        if (stable.length === 0) return;
        const previous = this.playerItems[heroId];
        if (previous && sameList(previous.items, known) && previous.unknown === unknown) return;
        this.playerItems = { ...this.playerItems, [heroId]: { ally: i < 6, items: known, unknown, at: now } };
        changed = true;
        event(`Tableau : ${i < 6 ? 'allié' : 'ennemi'} ${heroId} [${stable.map((id) => id ?? '?').join(', ')}]`);
      });
      if (changed) update.playerItems = this.playerItems;
    }

    if (!isWatchingOtherHero && detection.detectedSouls !== undefined) {
      const souls = this.checkSouls(detection.detectedSouls, state.currentSouls, now);
      if (souls !== null && souls !== state.currentSouls) update.patch.currentSouls = souls;
    }

    // Inventory Sync: the owned list mirrors the inventory on screen.
    // - an item seen 3 consecutive scans (~1 s) is added;
    // - an item missing for ~2 s is removed (~10 s when 3+ go together), but only from a readable inventory:
    //   the HUD (top bar) or the shop must be detected, with at least one occupied slot. Being the Deadlock
    //   window is not enough: the shop's fade-out and the death screen read neither as HUD nor as shop, and
    //   the HUD position then falls between the shop's slot rows (a whole game log: all items dropped 11
    //   times). Hidden HUD, menus, Alt-Tab and black frames all read as an empty inventory. Items marked by
    //   hand are never removed by the scanner.
    // - frames showing someone else's inventory (another hero on screen, or an inventory that cannot be
    //   mine, like the killer's on the death cam) are ignored altogether.
    // The scoreboard (TAB) hides the inventory: its frames read 0-1 unknown slots, and holding TAB 2 s dropped my
    // items and "sold" them (recorded game)
    const canReadInventory = isGameScreen && detection.occupiedSlotsCount > 0 && !detection.scoreboardOpen;
    const scannedOwned = owned.filter((id) => !state.manualOwned.has(id));
    const looksForeign =
      canReadInventory &&
      isForeignInventory(scannedOwned, detection.detectedOwnedItemIds, detection.unmatchedSlotsCount ?? 0);
    this.foreignInventoryStreak = looksForeign ? this.foreignInventoryStreak + 1 : 0;
    const ignoreInventory =
      isWatchingOtherHero || (looksForeign && this.foreignInventoryStreak < FOREIGN_INVENTORY_MAX_SCANS);
    const ignoreReason = isWatchingOtherHero
      ? `autre héros à l'écran (${heroOnScreen}) : mort ou spectateur`
      : ignoreInventory
      ? 'inventaire étranger (plusieurs de mes objets absents et objets inconnus)'
      : '';
    if (ignoreReason !== this.inventoryIgnoreReason) {
      event(ignoreReason ? `Inventaire ignoré : ${ignoreReason}` : 'Inventaire de nouveau pris en compte');
      this.inventoryIgnoreReason = ignoreReason;
    }

    // An ignored frame (death cam, spectating) breaks the 3-scan streak of a new item: otherwise the killer's
    // items, also seen on the frames of the death cam without highlighted portrait, add up to 3 scans
    if (ignoreInventory) this.itemConfirmation.reset();
    const confirmedItemIds =
      ignoreInventory || !isGameScreen || detection.scoreboardOpen
        ? []
        : this.itemConfirmation.push(detection.detectedOwnedItemIds);
    // An unrecognized slot (item on cooldown) whose best candidate is one of my items: that item is most likely
    // there. Otherwise a legit removal (upgraded component) plus a cooldown made both items go (game log).
    // Otherwise a missing item of mine of the slot's category, the one last recognized in that slot first: an active
    // on a long cooldown (Cultist Sacrifice, moved to another slot then best candidate Frenzy for 3 min in a recorded
    // game, dropped and "sold" when a used Grit left one more item missing than unknown slots).
    const slots = detection.inventorySlots ?? [];
    if (canReadInventory && !ignoreInventory) {
      for (const s of slots) if ((s.state === 'item' || s.state === 'cooldown') && s.itemId) this.lastSlotOf.set(s.itemId, s.slot);
    }
    const unknownCandidates: string[] = [];
    const unknownSlots = slots.filter((s) => s.state === 'unknown');
    for (const s of unknownSlots) {
      if (s.itemId && scannedOwned.includes(s.itemId) && !unknownCandidates.includes(s.itemId)) unknownCandidates.push(s.itemId);
    }
    for (const s of unknownSlots) {
      if (s.itemId && unknownCandidates.includes(s.itemId)) continue;
      const missing = scannedOwned.filter(
        (id) =>
          !detection.detectedOwnedItemIds.includes(id) &&
          !unknownCandidates.includes(id) &&
          ITEMS_DB[id]?.category === s.category
      );
      const pick = missing.find((id) => this.lastSlotOf.get(id) === s.slot) ?? missing.find((id) => ITEMS_DB[id]?.isActive);
      if (pick) unknownCandidates.push(pick);
    }
    // A component consumed by an upgrade I own (or that is on screen) is gone for a known reason: dropped at once and
    // left out of the absence count. Counted as missing, it plus 2 actives on cooldown outnumbered the 2 unknown slots
    // and all three were dropped, the actives "sold" (recorded game: Cultist Sacrifice never suggested again).
    const onScreen = new Set(detection.detectedOwnedItemIds);
    const consumed = new Set([...owned, ...confirmedItemIds].flatMap((id) => [...getComponentIds(id)]));
    const upgradedAway =
      canReadInventory && !ignoreInventory ? scannedOwned.filter((id) => consumed.has(id) && !onScreen.has(id)) : [];
    // Actives may read as an empty slot for a few seconds once used (Grit: dropped and "sold" 8 times in one game):
    // they wait as long as a group of missing items, unless another item now sits in their slot (sold, then the slot
    // reused: a recorded game sold Slowing Hex and the next frames showed another item there)
    const slotTaken = (id: string) => {
      const slot = slots.find((s) => s.slot === this.lastSlotOf.get(id));
      return Boolean(slot && (slot.state === 'item' || slot.state === 'cooldown') && slot.itemId !== id);
    };
    const actives = new Set(scannedOwned.filter((id) => ITEMS_DB[id]?.isActive && !slotTaken(id)));
    const goneItemIds =
      canReadInventory && !ignoreInventory
        ? [
            ...upgradedAway,
            ...this.itemAbsence.push(
              scannedOwned.filter((id) => !upgradedAway.includes(id)),
              [...detection.detectedOwnedItemIds, ...unknownCandidates],
              (detection.unmatchedSlotsCount ?? 0) - unknownCandidates.length,
              actives
            ),
          ]
        : [];

    const slotCounts =
      canReadInventory && !ignoreInventory
        ? this.slotCountsStabilizer.push({
            occupied: detection.occupiedSlotsCount,
            locked: detection.lockedSlotsCount ?? 0,
          })
        : undefined;
    if (slotCounts) {
      const status: InventoryStatus = {
        itemIds: [...confirmedItemIds].sort(),
        occupied: slotCounts.occupied,
        locked: slotCounts.locked,
        unmatched: detection.unmatchedSlotsCount ?? 0,
      };
      const previous = update.clearOwned ? null : state.inventoryStatus;
      if (!previous || JSON.stringify(previous) !== JSON.stringify(status)) update.patch.inventoryStatus = status;
    }

    if (confirmedItemIds.length > 0 || goneItemIds.length > 0) {
      const gone = new Set(goneItemIds);
      const filteredNew = confirmedItemIds.filter((id) => !state.manuallyExcluded.has(id));
      const merged = Array.from(new Set([...owned.filter((id) => !gone.has(id)), ...filteredNew]));
      if (!sameList(merged, owned)) {
        update.patch.ownedItems = merged;
        update.changes.push(`items:${merged.length}`);
      }

      // Sold: gone without an owned item (or one on screen) having consumed it as a component. Once sold, the item
      // left the build's queue for good: it came back at once, often with "⇄ Sell" another item of the same tier (late
      // game, the item to sell is the build's weakest). Seen again in the inventory (bought back, or a misread
      // removal), it is no longer sold.
      const previousSold = update.clearOwned ? [] : state.soldItems;
      const kept = new Set([...merged, ...detection.detectedOwnedItemIds]);
      const keptComponents = new Set([...kept].flatMap((id) => [...getComponentIds(id)]));
      for (const id of goneItemIds) this.recentGone.set(id, now);
      for (const [id, at] of this.recentGone) if (now - at > SOLD_BURST_MS) this.recentGone.delete(id);
      const burst = this.recentGone.size >= SOLD_BURST_MIN ? new Set(this.recentGone.keys()) : new Set<string>();
      if (burst.size > 0 && goneItemIds.length > 0) {
        event(`Objets retirés ensemble : [${[...burst].join(', ')}] (pas une vente : nouvelle partie ou autre inventaire)`);
      }
      const newlySold = goneItemIds.filter(
        (id) => !keptComponents.has(id) && !consumed.has(id) && !burst.has(id) && !previousSold.includes(id)
      );
      const sold = [...previousSold.filter((id) => !kept.has(id) && !burst.has(id)), ...newlySold];
      if (!sameList(sold, previousSold)) {
        update.patch.soldItems = sold;
        if (newlySold.length > 0) event(`Objet(s) vendu(s) : [${newlySold.join(', ')}] (plus proposé(s) cette partie)`);
      }
    }

    return update;
  }
}
