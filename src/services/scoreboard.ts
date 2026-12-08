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
 * Reading the items: readScoreboardItems below. The souls of each player are not read yet.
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
 * Reading the items of each player (calibrated on 4 real scoreboards: a 2000x1125 screenshot, a 4:37 and two
 * mid-game 2560x1440 frames of the game logs, all scaled to 1080p).
 *
 * Grid: icons of 26 px, 35 px apart in a row, rows 34.75 px apart, first icon of a player at x 344 + 87.8 i (allies)
 * or 1076 + 87.8 i (enemies): the top bar's 88 px pitch rounded by the game (measured on the 12 columns). Items are
 * packed in buying order, 2 per row (a row is a column of the player's inventory): the first tile without a category
 * corner ends the player's list, so the scene seen below a short panel is never read. The first row moves from one
 * frame to the next (y 331..340 measured): it is found by the top edge of the icons, brighter than the dark panel.
 *
 * The scoreboard washes the icons out (gain 0.58-0.72 and an offset of the shop icon's colours, measured), so each
 * icon is compared with the official icons after fitting a gain and an offset: correct items 6-17 (20-26 for an
 * active item before its round mask), best wrong candidate 15-40. Active items are drawn round with a label
 * ("ACTIF", "ACTIVE"...) over their bottom: their round inside is compared. The category corners are duller than in
 * the inventory (weapon (140,103,42), and warmer on the enemies' amber panel: spirit (149,100,146)): told by hue.
 */
export const SCOREBOARD_TILE_SIZE = 26;
export const SCOREBOARD_TILE_PITCH_X = 35;
export const SCOREBOARD_ROW_PITCH = 34.75;
export const SCOREBOARD_PLAYER_PITCH = 87.8;
export const SCOREBOARD_ALLY_TILE_X = 344;
export const SCOREBOARD_ENEMY_TILE_X = 1076;
export const SCOREBOARD_ROWS = 6;
export const SCOREBOARD_FIRST_ROW_MIN_Y = 322;
export const SCOREBOARD_FIRST_ROW_MAX_Y = 352;
export const SCOREBOARD_MATCH_GRID = 12;
// Accepted: error at most 22, and 3 better than the next item of the category (the 4:37 frame had Mystic Burst
// 11 against 13: left unknown)
export const SCOREBOARD_MATCH_MAX_ERROR = 22;
export const SCOREBOARD_MATCH_MIN_MARGIN = 3;

/** Region of the 1080p frame read for the items: every tile of the 12 players, any first-row position. */
export const SCOREBOARD_ITEMS_REGION = {
  x: SCOREBOARD_ALLY_TILE_X - 4,
  y: SCOREBOARD_FIRST_ROW_MIN_Y - 2,
  w: Math.ceil(SCOREBOARD_ENEMY_TILE_X + 5 * SCOREBOARD_PLAYER_PITCH + SCOREBOARD_TILE_PITCH_X + 34) - (SCOREBOARD_ALLY_TILE_X - 4),
  h:
    Math.ceil(SCOREBOARD_FIRST_ROW_MAX_Y + (SCOREBOARD_ROWS - 1) * SCOREBOARD_ROW_PITCH + SCOREBOARD_TILE_SIZE + 2) -
    (SCOREBOARD_FIRST_ROW_MIN_Y - 2),
};

/** An item's official icon reduced to SCOREBOARD_MATCH_GRID² (RGB). */
export interface ScoreboardTemplate {
  itemId: string;
  category: ItemCategory;
  active: boolean;
  rgb: Float32Array;
}

export interface ScoreboardItemTile {
  category: ItemCategory;
  itemId: string | null; // null: the icon matched no item clearly enough
  bestId?: string; // closest item, accepted or not
  error: number;
  secondId?: string;
  secondError?: number;
}

export interface ScoreboardItemsReading {
  firstRowY: number;
  players: ScoreboardItemTile[][]; // 6 allies then 6 enemies, in the order of their portraits
}

/**
 * Area-averaged (box filter) RGB of the square (x, y, size) of an RGBA image, at fractional coordinates, on an n x n
 * grid. The templates and the tiles go through it.
 */
export function areaSampleRgb(
  src: Uint8ClampedArray,
  srcW: number,
  x: number,
  y: number,
  size: number,
  n: number
): Float32Array {
  const out = new Float32Array(n * n * 3);
  const f = size / n;
  for (let oy = 0; oy < n; oy++) {
    const y0 = y + oy * f;
    const y1 = y0 + f;
    for (let ox = 0; ox < n; ox++) {
      const x0 = x + ox * f;
      const x1 = x0 + f;
      let r = 0;
      let g = 0;
      let b = 0;
      let wSum = 0;
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
        for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
          const wgt = wy * (Math.min(x1, sx + 1) - Math.max(x0, sx));
          const i = (sy * srcW + sx) * 4;
          r += src[i] * wgt;
          g += src[i + 1] * wgt;
          b += src[i + 2] * wgt;
          wSum += wgt;
        }
      }
      const o = (oy * n + ox) * 3;
      out[o] = r / wSum;
      out[o + 1] = g / wSum;
      out[o + 2] = b / wSum;
    }
  }
  return out;
}

export function scoreboardTemplate(
  itemId: string,
  category: ItemCategory,
  active: boolean,
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): ScoreboardTemplate {
  return { itemId, category, active, rgb: areaSampleRgb(rgba, width, 0, 0, Math.min(width, height), SCOREBOARD_MATCH_GRID) };
}

// Pixels compared: the square icon without its tier corner (top right), or the round inside of an active item
// without its label
const N = SCOREBOARD_MATCH_GRID;
const SQUARE_MASK: number[] = [];
const ROUND_MASK: number[] = [];
for (let py = 0; py < N; py++) {
  for (let px = 0; px < N; px++) {
    if (!(px >= N / 2 && py <= N / 2 && px - (N / 2 - 1) >= py)) SQUARE_MASK.push(py * N + px);
    if ((px + 0.5 - N / 2) ** 2 + (py + 0.5 - N / 2) ** 2 <= (N * 0.42) ** 2 && py < N - 3) ROUND_MASK.push(py * N + px);
  }
}
const MIN_GAIN = 0.45;
const MAX_GAIN = 0.85;

/** Mean RGB error of a tile against a template, after fitting the scoreboard's gain and offset (clamped). */
export function fittedError(tile: Float32Array, template: Float32Array, mask: number[]): number {
  let sa = 0;
  let sb = 0;
  let saa = 0;
  let sab = 0;
  const n = mask.length * 3;
  for (const p of mask) {
    for (let c = 0; c < 3; c++) {
      const a = template[p * 3 + c];
      const b = tile[p * 3 + c];
      sa += a;
      sb += b;
      saa += a * a;
      sab += a * b;
    }
  }
  const varA = saa / n - (sa / n) ** 2;
  const cov = sab / n - (sa / n) * (sb / n);
  const gain = Math.min(MAX_GAIN, Math.max(MIN_GAIN, varA > 0 ? cov / varA : MIN_GAIN));
  const offset = (sb - gain * sa) / n;
  let err = 0;
  for (const p of mask) {
    for (let c = 0; c < 3; c++) err += Math.abs(tile[p * 3 + c] - (gain * template[p * 3 + c] + offset));
  }
  return err / n;
}

/** Item category told by the hue of a (possibly dull) category corner. */
export function cornerCategoryByHue(r: number, g: number, b: number): ItemCategory | null {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 95 || (max - min) / max < 0.2) return null;
  const d = max - min;
  let hue = max === r ? 60 * ((g - b) / d) : max === g ? 60 * (2 + (b - r) / d) : 60 * (4 + (r - g) / d);
  hue = (hue + 360) % 360;
  if (hue >= 20 && hue <= 50) return 'weapon';
  if (hue >= 65 && hue <= 110) return 'vitality';
  if (hue >= 245 && hue <= 320) return 'spirit';
  return null;
}

/** Category corner of the tile at (x, y) of the region (fractional), or null: no item there. */
function tileCategory(data: Uint8ClampedArray, width: number, x: number, y: number): ItemCategory | null {
  const ix = Math.round(x) + 1;
  const iy = Math.round(y) - 1;
  const corner = brightMean(data, width, ix, iy, CORNER);
  if (corner.n < 6) return null;
  const category = cornerCategoryByHue(corner.r, corner.g, corner.b);
  if (!category) return null;
  const outside = brightMean(data, width, ix, iy, OUTSIDE);
  if (outside.n >= OUTSIDE.length / 2 && cornerCategoryByHue(outside.r, outside.g, outside.b) === category) return null;
  return category;
}

const tileColumnsX = (regionX: number) => [
  ...Array.from({ length: 6 }, (_, i) => SCOREBOARD_ALLY_TILE_X + i * SCOREBOARD_PLAYER_PITCH - regionX),
  ...Array.from({ length: 6 }, (_, i) => SCOREBOARD_ENEMY_TILE_X + i * SCOREBOARD_PLAYER_PITCH - regionX),
];

/** First row of icons: where the icons' top edge (brighter than the panel above) is the strongest. */
function findFirstRowY(data: Uint8ClampedArray, width: number, columnsX: number[], regionY: number): number {
  const rowLum = (y: number, x0: number) => {
    let s = 0;
    for (let x = x0 + 3; x < x0 + 23; x++) {
      const i = (y * width + x) * 4;
      s += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    return s / 20;
  };
  let bestY = SCOREBOARD_FIRST_ROW_MIN_Y;
  let bestEdge = -1;
  for (let y = SCOREBOARD_FIRST_ROW_MIN_Y; y <= SCOREBOARD_FIRST_ROW_MAX_Y; y++) {
    let edge = 0;
    for (const x of columnsX) {
      for (let c = 0; c < 2; c++) {
        const x0 = Math.round(x + c * SCOREBOARD_TILE_PITCH_X);
        edge += Math.max(0, rowLum(y - regionY, x0) - rowLum(y - 1 - regionY, x0));
      }
    }
    if (edge > bestEdge) {
      bestEdge = edge;
      bestY = y;
    }
  }
  return bestY;
}

// A column can sit a few pixels lower than the others (Deadman Danny's in a 2560x1440 game: 4-5 px at 1080p, every
// icon of his read as unknown): each column looks for its own top edge this close to the board's
const COLUMN_ROW_SHIFT_MAX = 8;

/** The first row of one player's column: the board's, unless this column's own icon top edge is clearly elsewhere. */
function columnFirstRowY(data: Uint8ClampedArray, width: number, x0: number, regionY: number, boardY: number): number {
  const edgeAt = (y: number) => {
    let edge = 0;
    for (let c = 0; c < 2; c++) {
      const x = Math.round(x0 + c * SCOREBOARD_TILE_PITCH_X);
      let rise = 0;
      for (let dx = 3; dx < 23; dx++) {
        const i = ((y - regionY) * width + x + dx) * 4;
        const j = i - width * 4;
        rise +=
          0.299 * (data[i] - data[j]) + 0.587 * (data[i + 1] - data[j + 1]) + 0.114 * (data[i + 2] - data[j + 2]);
      }
      edge += Math.max(0, rise / 20);
    }
    return edge;
  };
  const minY = Math.max(SCOREBOARD_ITEMS_REGION.y + 1, boardY - COLUMN_ROW_SHIFT_MAX);
  // The 6th row must stay inside the region
  const lastRowSpan = (SCOREBOARD_ROWS - 1) * SCOREBOARD_ROW_PITCH + SCOREBOARD_TILE_SIZE + 2;
  const maxY = Math.min(
    Math.floor(SCOREBOARD_ITEMS_REGION.y + SCOREBOARD_ITEMS_REGION.h - lastRowSpan),
    boardY + COLUMN_ROW_SHIFT_MAX
  );
  let bestY = boardY;
  let bestEdge = edgeAt(boardY);
  for (let y = minY; y <= maxY; y++) {
    const edge = edgeAt(y);
    if (edge > bestEdge) {
      bestEdge = edge;
      bestY = y;
    }
  }
  // The board's row wins unless this column's edge is much stronger elsewhere (a column without items has none)
  return bestEdge > 1.5 * edgeAt(boardY) + 4 ? bestY : boardY;
}

/**
 * Reads every player's items in `data`, the RGBA pixels of SCOREBOARD_ITEMS_REGION on the 1080p frame (only when
 * the scoreboard is open: readScoreboardCorners).
 */
export function readScoreboardItems(data: Uint8ClampedArray, templates: ScoreboardTemplate[]): ScoreboardItemsReading {
  const region = SCOREBOARD_ITEMS_REGION;
  const width = region.w;
  const columnsX = tileColumnsX(region.x);
  const firstRowY = findFirstRowY(data, width, columnsX, region.y);
  const players = columnsX.map((x0) => {
    const tiles: ScoreboardItemTile[] = [];
    const columnY = columnFirstRowY(data, width, x0, region.y, firstRowY);
    for (let t = 0; t < SCOREBOARD_ROWS * 2; t++) {
      const x = x0 + (t % 2) * SCOREBOARD_TILE_PITCH_X;
      const y = columnY - region.y + Math.floor(t / 2) * SCOREBOARD_ROW_PITCH;
      const category = tileCategory(data, width, x, y);
      if (!category) break; // items are packed: the first empty tile ends the list
      const tile = areaSampleRgb(data, width, x, y, SCOREBOARD_TILE_SIZE, N);
      let best: { id: string; error: number } | null = null;
      let second: { id: string; error: number } | null = null;
      for (const tpl of templates) {
        if (tpl.category !== category) continue;
        const error = fittedError(tile, tpl.rgb, tpl.active ? ROUND_MASK : SQUARE_MASK);
        if (!best || error < best.error) {
          second = best;
          best = { id: tpl.itemId, error };
        } else if (!second || error < second.error) {
          second = { id: tpl.itemId, error };
        }
      }
      const accepted =
        best !== null &&
        best.error <= SCOREBOARD_MATCH_MAX_ERROR &&
        (second === null || second.error - best.error >= SCOREBOARD_MATCH_MIN_MARGIN);
      tiles.push({
        category,
        itemId: accepted && best ? best.id : null,
        bestId: best?.id,
        error: best?.error ?? 999,
        secondId: second?.id,
        secondError: second?.error,
      });
    }
    return tiles;
  });
  return { firstRowY, players };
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
