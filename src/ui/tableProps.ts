// Where the things painted on the tavern table are, for animating them. All in
// the original art's 1344×756 pixels. FLAMES and FOAMS also have to match
// tools/table-patches.py, which cuts their pictures out of the painting.

export type Pt = readonly [x: number, y: number];

export interface FlameSpot {
  /** The top of the wick. */
  x: number;
  y: number;
  /** Height of the painted flame above it, half its width, and how far it hangs below. */
  h: number;
  hw: number;
  below: number;
  /** The seat (column, row) whose player's life this candle follows. */
  seat: Pt;
}

export const FLAMES: FlameSpot[] = [
  { x: 629.1, y: 215.7, h: 21.5, hw: 5.6, below: 4, seat: [0, 0] },
  { x: 486.6, y: 324, h: 22.5, hw: 6.2, below: 3.2, seat: [0, 0] },
  { x: 448.3, y: 370.5, h: 18, hw: 4.9, below: 1.6, seat: [0, 1] },
  { x: 354.8, y: 391.4, h: 26.5, hw: 6.8, below: 1.6, seat: [0, 1] },
  { x: 942.9, y: 332.2, h: 26, hw: 6.6, below: 4, seat: [1, 0] },
  { x: 983.6, y: 378.4, h: 21, hw: 6, below: 3.2, seat: [1, 1] },
  { x: 712, y: 501.1, h: 22.6, hw: 6.2, below: 3.2, seat: [1, 1] },
];
/** Room the patches leave around a flame. */
export const FLAME_PAD = 3;

/**
 * Whole candles cut out of the painting, for the side tables in the room. Which
 * flame they had, and how far the picture reaches from the top of the wick.
 * Matches tools/table-patches.py.
 */
export const PILLARS = [
  { flame: 0, left: 31, top: 21, right: 33, bottom: 54 },
  { flame: 6, left: 35, top: 23, right: 35, bottom: 56 },
] as const;

export interface PotionSpot {
  /** The glass: an ellipse (centre and radii) or an outline. */
  body: readonly [cx: number, cy: number, rx: number, ry: number] | Pt[];
  /** A paper tag hanging in front of it. */
  tag?: Pt[];
  /** Bubbles start between x0 and x1 at the bottom and pop around the top. */
  x0: number;
  x1: number;
  bottom: number;
  top: number;
  rgb: string;
  /** The mana colour that sets it off. */
  mana: 'W' | 'U' | 'B' | 'R' | 'G';
}

export const POTIONS: PotionSpot[] = [
  { body: [180.7, 400.3, 27.8, 24], tag: [[188.5, 369.9], [195.1, 369.9], [214.4, 390.2], [202.6, 402.2], [186.3, 382.1]], x0: 162, x1: 184, bottom: 417, top: 393, rgb: '255,96,64', mana: 'R' },
  { body: [251.4, 370.3, 27.8, 24], tag: [[255.7, 353.4], [262.6, 341.2], [269.2, 342.2], [281.9, 361.5], [269.2, 372.8]], x0: 232, x1: 253, bottom: 389, top: 362, rgb: '90,205,255', mana: 'U' },
  { body: [641.7, 152.1, 22.9, 22.1], tag: [[645.9, 136.7], [650.2, 129.2], [655.2, 130.1], [662.7, 144.2], [654.5, 152.6]], x0: 628, x1: 645, bottom: 167, top: 145, rgb: '255,96,130', mana: 'R' },
  { body: [707.6, 126, 25.9, 24.4], x0: 694, x1: 722, bottom: 144, top: 118, rgb: '165,255,95', mana: 'G' },
  { body: [1057, 376.8, 13.1, 15], x0: 1050, x1: 1064, bottom: 388, top: 372, rgb: '110,230,250', mana: 'U' },
  { body: [1095.7, 353.7, 13.5, 20.6], x0: 1087, x1: 1094, bottom: 369, top: 343, rgb: '160,235,90', mana: 'G' },
  { body: [1106, 396.7, 16.5, 16.5], x0: 1096, x1: 1116, bottom: 408, top: 390, rgb: '255,165,70', mana: 'R' },
  { body: [1069.6, 420, 9.4, 8.4], x0: 1064, x1: 1075, bottom: 426, top: 416, rgb: '200,130,255', mana: 'B' },
  {
    body: [[1122.2, 361.3], [1134.4, 340.7], [1162.5, 335.1], [1183.1, 379.2], [1141, 390.4]],
    tag: [[1162.5, 337.9], [1165.7, 329.5], [1172.8, 330.4], [1186.9, 353.8], [1172.8, 362.7]],
    x0: 1137, x1: 1161, bottom: 381, top: 355, rgb: '255,226,110', mana: 'W',
  },
];

export interface FoamSpot {
  /** Middle and radii of the foam. */
  x: number;
  y: number;
  rx: number;
  ry: number;
  /** Index of its cut-out picture; the pewter jug has none and only gets bubbles. */
  picture?: number;
  /** Where the foam has run over the rim: from, to. */
  drip?: readonly [Pt, Pt];
}

export const FOAMS: FoamSpot[] = [
  { x: 80.4, y: 183.9, rx: 24, ry: 18, picture: 0, drip: [[96.2, 203.8], [99, 220]] },
  { x: 1256.7, y: 82.2, rx: 24, ry: 18, picture: 1, drip: [[1244, 102], [1241.4, 109.5]] },
  { x: 1267.6, y: 517.9, rx: 23, ry: 18, picture: 2, drip: [[1249.2, 535.9], [1245.6, 547]] },
  { x: 645.6, y: 619.1, rx: 17, ry: 13 },
];
/** Half the size of a foam picture. */
export const FOAM_HALF: Pt = [27.5, 24];

/** Ale without a head on it: rings spread across it when the table is knocked. */
export const ALES = [
  { x: 115.8, y: 309, rx: 16, ry: 9.5 },
  { x: 1246.1, y: 433, rx: 15.5, ry: 10 },
] as const;

/** Food that isn't in the painting but drawn over it (foodArt.tsx), clear of the mats and of what's painted. */
export interface Food {
  kind: 'chowder' | 'mash';
  /** The middle of the dish, and how far it reaches. */
  x: number;
  y: number;
  r: number;
  /** Where it bubbles, like the drink in the jug. */
  bubbles?: FoamSpot;
  /** What's floating in it lies the other way round, so two bowls don't look like copies. */
  flip?: boolean;
}
const chowder = (x: number, y: number, r: number, flip = false): Food => {
  const k = r / 43;
  return { kind: 'chowder', x, y, r, flip, bubbles: { x, y: y - 4.5 * k, rx: 29 * k, ry: 15 * k } };
};
export const FOODS: Food[] = [
  { kind: 'mash', x: 409, y: 328, r: 31 },
  chowder(719, 680, 43),
  chowder(631, 539, 38, true),
  chowder(733, 221, 28, true),
  chowder(1303, 319, 32),
  chowder(35, 313, 29, true),
];
/** Half the size of a dish's picture, in its own units: room for a shadow and a spoon. */
export const FOOD_HALF = 60;

/** Coins and dice that catch the light. */
export const GLINTS: Pt[] = [
  [319, 356], [739, 394], [769, 407], [803, 391], [745, 440], [786, 448], [830, 437], [671, 483], [783, 380],
  [613, 354], [705, 326], [687, 382], [635, 417], [893, 433], [1160, 446], [117, 138], [99, 102],
];

/** The runes carved in the wood, as line strokes. */
export const RUNES: Pt[][] = [
  [[1001.5, 306.5], [1006.5, 333.9], [1019.5, 301.8], [1026.5, 331.6], [1001.5, 306.5]],
  [[1224.5, 339.4], [1241.3, 309.2], [1226.6, 298.7], [1218.6, 313.6], [1246.4, 332.3]],
];
