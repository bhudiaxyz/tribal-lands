/**
 * Difficulty — one curve for every world: bands of ten, from Very easy to Godlike.
 *
 * Purpose
 *   Every per-world knob comes from difficulty(n), so the game starts very easy and grows harder
 *   steadily, one band of ten worlds at a time (the same curve as mayhem-miner's caverns and
 *   thrust-force's planets).
 *
 * Operations
 *   - difficulty(n): the knobs for world n (0-based). With band = ⌊n / 10⌋ and
 *     within = (n mod 10) / 9, progress is t = (band + 0.2 · within) / 9.2: inside a band the
 *     curve creeps up only 20% of a band step, each new band is a clear step up, and it
 *     saturates at world 100 (MAX_DIFFICULTY_AT).
 *   - Knobs: the rival's skill (how often it thinks, how much it does, how bold it is), both
 *     tribes' starting mana and walkers, the share of the island under the sea, and the
 *     player's extra reach on the first band.
 *   - The rival's tools arrive a band at a time (RIVAL_UNLOCKS), so each is met on its own:
 *     volcano from band 2, champion from 3, flood from 4, Wonder from 5.
 *   - BAND_NAMES / bandName(n): the label for world n's band.
 *
 * Usage
 *   core/game.ts (starting conditions, the rival), core/world.ts (sea share), core/rival.ts
 *   (unlocks), ui/menu.ts (Book of Worlds, intro card).
 *
 * See also: scripts/check.ts (the curve never eases); CONTRIBUTING.md "13. Difficulty".
 */
export const BAND = 10;
/** World number (1-based) where the curve reaches full difficulty and holds. */
export const MAX_DIFFICULTY_AT = 100;
const WITHIN = 0.2;

export const BAND_NAMES = [
    "Very easy",
    "Easy",
    "Gentle",
    "Steady",
    "Tricky",
    "Hard",
    "Harder",
    "Very hard",
    "Brutal",
    "Godlike",
];

/** First band (1-based) in which the rival god uses each tool. */
export const RIVAL_UNLOCKS = { volcano: 2, hero: 3, flood: 4, wonder: 5 } as const;

export interface Difficulty {
    /** 0..1 progress along the curve. */
    t: number;
    /** 1-based band (1 = worlds 1-10). */
    band: number;
    /** Rival skill 0..1. */
    skill: number;
    /** Starting mana for the player (tribe 0) and the rival (tribe 1). */
    mana: [number, number];
    /** Starting walkers per tribe. */
    walkers: [number, number];
    /** Share of the island under the sea at the start, 0..1. */
    sea: number;
    /** Extra cells of reach for the player's shaping powers (a first-band cushion). */
    reach: number;
}

export function difficulty(n: number): Difficulty {
    const bands = MAX_DIFFICULTY_AT / BAND;
    const k = Math.min(Math.max(n, 0), MAX_DIFFICULTY_AT - 1);
    const band = Math.floor(k / BAND),
        within = (k % BAND) / (BAND - 1);
    const t = (band + WITHIN * within) / (bands - 1 + WITHIN);
    const L = (a: number, b: number) => a + (b - a) * t;
    const R = (a: number, b: number) => Math.round(L(a, b));
    return {
        t,
        band: band + 1,
        skill: L(0.08, 1),
        mana: [R(90, 30), R(25, 80)],
        walkers: [R(4, 3), R(2, 5)],
        sea: L(0.38, 0.55),
        reach: band === 0 ? 2 : 0,
    };
}

export const bandName = (n: number) => BAND_NAMES[difficulty(n).band - 1];

/** Does the rival use this tool in world n's band? */
export const rivalUses = (n: number, tool: keyof typeof RIVAL_UNLOCKS) => difficulty(n).band >= RIVAL_UNLOCKS[tool];
