/**
 * Scoreboard (TAB, also shown on its own while dead): one column per player under each portrait of the top bar
 * (same 88 px pitch), with the player's souls, K/D/A, and a grid of their items (2 per row, up to 6 rows).
 * The only screen where the enemies' items are visible.
 *
 * Detection (this file): the category corner (orange weapon, green vitality, purple spirit) of the items of the
 * first 2 rows, the same corner as in the inventory, on a smaller icon (27 px, 35 px pitch, first item at
 * portrait x + 6). The grid is a few pixels higher or lower from one frame to the next (first row at y 332..345
 * on 1080p, measured on 5 real scoreboards): each offset of SCOREBOARD_DY_RANGE is tried, the one that finds
 * the most players with items is kept. The strip just right of the icon must not have the corner's colour
 * (the scoreboard's dark panel is there): without it, a green-lit scene behind the HUD passed for the scoreboard
 * (8 players' vitality corners, vision case green_scene_no_scoreboard).
 *
 * Measured on 202 full frames of 5 recorded games (2560x1440) and one player's screenshot (1920x1080):
 * scoreboards 9 to 12 players with items (12/12 from mid-game on; 9 at 4:37 with 1 or 2 items each; 7 when an
 * ability tooltip covered the enemy columns: missed); other frames with the top bar visible at most 5, the shop up
 * to 7 (no top bar, excluded). Hence SCOREBOARD_MIN_PLAYERS = 8 with the top bar visible: the real scanner on the
 * 202 frames finds the 5 uncovered scoreboards and nothing else.
 *
 * Reading the items themselves (and the souls of each player) comes next, calibrated on the scoreboard frames the
 * game log now keeps (tab_*.jpg).
 */
import type { ItemCategory } from '../data/deadlockData';

export const SCOREBOARD_ALLY_X = 339; // portrait x of the first ally, as in the top bar
export const SCOREBOARD_ENEMY_X = 1071;
export const SCOREBOARD_PITCH_X = 88;
export const SCOREBOARD_ITEM_DX = 6; // first item icon: portrait x + 6
export const SCOREBOARD_ITEM_PITCH = 35;
export const SCOREBOARD_ITEM_SIZE = 27;
export const SCOREBOARD_FIRST_ROW_Y = 337;
export const SCOREBOARD_DY_RANGE = 10; // first row searched at 337 ± 10, every 2 px
export const SCOREBOARD_MIN_PLAYERS = 8;

/** Region of the 1080p frame to read: the first 2 item rows of the 12 columns, every offset. */
export const SCOREBOARD_REGION = {
  x: SCOREBOARD_ALLY_X,
  y: SCOREBOARD_FIRST_ROW_Y - SCOREBOARD_DY_RANGE,
  w: SCOREBOARD_ENEMY_X + 5 * SCOREBOARD_PITCH_X + SCOREBOARD_ITEM_DX + SCOREBOARD_ITEM_PITCH + 32 - SCOREBOARD_ALLY_X,
  h: 2 * SCOREBOARD_DY_RANGE + SCOREBOARD_ITEM_PITCH + SCOREBOARD_ITEM_SIZE,
};

export interface ScoreboardReading {
  players: number; // players (of 12) with at least one item corner found in the first 2 rows
  dy: number; // offset of the item grid from y 337
  corners: string[]; // per player (6 allies then 6 enemies), the 4 first items: w / v / s, '.' none ("vs.s")
}

// Top-right corner of an icon (triangle), and the strip just right of the icon (scoreboard panel)
const CORNER: [number, number][] = [];
for (let dy = 1; dy <= 8; dy++) for (let dx = 17; dx <= 25; dx++) if (dx - 16 >= dy) CORNER.push([dx, dy]);
const OUTSIDE: [number, number][] = [];
for (let dy = 1; dy <= 8; dy++) for (let dx = 29; dx <= 31; dx++) OUTSIDE.push([dx, dy]);

/** Same thresholds as the inventory's category corner (visionScanner.ts). */
function categoryOf(r: number, g: number, b: number): ItemCategory | null {
  if (r > 170 && g > 90 && b < 90 && r - b > 95) return 'weapon';
  if (g > 110 && g > r + 8 && g - b > 30) return 'vitality';
  if (b > 120 && r > 85 && b - g > 20) return 'spirit';
  return null;
}

/** Mean colour of the bright pixels (the tier numeral and dark edges skipped), and how many there were. */
function brightMean(data: Uint8ClampedArray, width: number, x: number, y: number, offsets: [number, number][]) {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (const [dx, dy] of offsets) {
    const i = ((y + dy) * width + x + dx) * 4;
    const pr = data[i];
    const pg = data[i + 1];
    const pb = data[i + 2];
    if (0.299 * pr + 0.587 * pg + 0.114 * pb > 70) {
      r += pr;
      g += pg;
      b += pb;
      n++;
    }
  }
  return n > 0 ? { r: r / n, g: g / n, b: b / n, n } : { r: 0, g: 0, b: 0, n: 0 };
}

/** Category of the item icon at (x, y) of the region, or null (no icon, or the same colour outside it). */
function iconCategory(data: Uint8ClampedArray, width: number, x: number, y: number): ItemCategory | null {
  const corner = brightMean(data, width, x, y, CORNER);
  if (corner.n < 6) return null;
  const category = categoryOf(corner.r, corner.g, corner.b);
  if (!category) return null;
  const outside = brightMean(data, width, x, y, OUTSIDE);
  if (outside.n >= OUTSIDE.length / 2 && categoryOf(outside.r, outside.g, outside.b) === category) return null;
  return category;
}

const LETTER: Record<ItemCategory, string> = { weapon: 'w', vitality: 'v', spirit: 's' };

/**
 * Reads the item corners of the scoreboard in `data`, the RGBA pixels of SCOREBOARD_REGION on the 1080p frame.
 * The scoreboard is open when `players >= SCOREBOARD_MIN_PLAYERS` and the top bar is visible.
 */
export function readScoreboardCorners(data: Uint8ClampedArray): ScoreboardReading {
  const width = SCOREBOARD_REGION.w;
  const columnsX = [
    ...Array.from({ length: 6 }, (_, i) => SCOREBOARD_ALLY_X + i * SCOREBOARD_PITCH_X),
    ...Array.from({ length: 6 }, (_, i) => SCOREBOARD_ENEMY_X + i * SCOREBOARD_PITCH_X),
  ];
  let best: ScoreboardReading = { players: -1, dy: 0, corners: [] };
  for (let dy = -SCOREBOARD_DY_RANGE; dy <= SCOREBOARD_DY_RANGE; dy += 2) {
    const corners = columnsX.map((x0) => {
      let s = '';
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 2; col++) {
          const x = x0 - SCOREBOARD_REGION.x + SCOREBOARD_ITEM_DX + col * SCOREBOARD_ITEM_PITCH;
          const y = SCOREBOARD_DY_RANGE + dy + row * SCOREBOARD_ITEM_PITCH;
          const category = iconCategory(data, width, x, y);
          s += category ? LETTER[category] : '.';
        }
      }
      return s;
    });
    const players = corners.filter((s) => s !== '....').length;
    if (players > best.players) best = { players, dy, corners };
  }
  return best;
}

/**
 * Reminder "Hold TAB": the enemies' items are only visible on the scoreboard, so the app asks for it once the
 * players have items (match clock 3:00, a little before the earliest scoreboard measured, 4:37 with 1 or 2 items
 * each) and again when it has not been seen for 3 minutes (a few buys per player in between). No clock read
 * (menus, death camera, top bar hidden): no reminder.
 */
export const SCOREBOARD_REMINDER_FROM_S = 180;
export const SCOREBOARD_REMINDER_EVERY_MS = 3 * 60_000;

export function needsScoreboardLook(clockS: number | undefined, lastSeenAt: number | null, now: number): boolean {
  if (clockS === undefined || clockS < SCOREBOARD_REMINDER_FROM_S) return false;
  return lastSeenAt === null || now - lastSeenAt >= SCOREBOARD_REMINDER_EVERY_MS;
}
