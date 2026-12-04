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
 *     player's extra reach on the first band, and the island's size (WORLD_SIZE).
 *   - worldSize(n): the island's width in cells, from WORLD_SIZE[0] up to WORLD_SIZE[1]: it
 *     grows SIZE_BAND_STEP cells at the start of every band and SIZE_MID_STEP halfway through,
 *     then holds at full size. Not shifted by the mode, so a world is the same island in every
 *     mode and on a retry.
 *   - The rival's tools arrive a band at a time (RIVAL_UNLOCKS), so each is met on its own:
 *     volcano from band 2, champion from 3, flood from 4, Wonder from 5.
 *   - BAND_NAMES / bandName(n, shift): the label for world n's band.
 *   - MODES: the player's chosen difficulty (Pilgrim / Chieftain / God-king) shifts every world a
 *     band down or up; the adaptive ease after two losses shifts one more (both via `shift`).
 *   - challengeFor(n) / CHALLENGES: the last world of each band has a twist (flood-prone, the
 *     rival's head-start Wonder, scarce land, a rival champion, barren land, a rival war chest).
 *   - goalFor(n) / GOALS: a second way to win on some worlds (the 4th of each band: hold every
 *     holy site for GOAL_HOLD seconds; the 7th: take GOAL_RAID enemy settlements), beside conquest
 *     and a Wonder.
 *     Either tribe can win by it.
 *   - BOONS / boonsFor(stars): lasting help for the player, unlocked by total stars (campaign
 *     worlds only: the daily world and the tutorial stay even): a walker, mana, a cheaper
 *     Blessing, reach.
 *   - todaySeed() / dailyN(seed): the daily world: a fixed seed per date, a band 3-6 difficulty.
 *   - starsFor(result): 0-3 stars for a world (win, within par, by Wonder or with few losses).
 *   - scoreFor(result): points for a won world (the High scores and Hall of Fame tables): the
 *     win, speed against par, few losses, a Wonder and the era reached, times the band.
 *
 * Usage
 *   core/game.ts (starting conditions, the rival), core/world.ts (sea share, size), core/rival.ts
 *   (unlocks), ui/menu.ts (Book of Worlds, intro card).
 *
 * See also: scripts/check.ts (the curve never eases); CONTRIBUTING.md "13. Difficulty".
 */
export const BAND = 10;
/** World number (1-based) where the curve reaches full difficulty and holds. */
export const MAX_DIFFICULTY_AT = 100;
const WITHIN = 0.2;
/** The island's width in cells: the first world's, and the largest (world MAX_DIFFICULTY_AT on). */
export const WORLD_SIZE = [36, 48] as const;
/** Cells the island grows at the start of every band, and again halfway through one. */
const SIZE_BAND_STEP = 2,
    SIZE_MID_STEP = 1;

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

/** The player's chosen difficulty: shifts every world's band down or up one (main menu). */
export type Mode = "pilgrim" | "chieftain" | "godking";
export const MODES: { id: Mode; name: string; shift: number; blurb: string }[] = [
    { id: "pilgrim", name: "Pilgrim", shift: -1, blurb: "Every world one band gentler." },
    { id: "chieftain", name: "Chieftain", shift: 0, blurb: "Worlds as they come." },
    { id: "godking", name: "God-king", shift: 1, blurb: "Every world one band fiercer." },
];

/**
 * Band challenges: the last world of every band (10, 20, …) has a twist, so each band ends on a
 * test of what it taught. They cycle in this order.
 */
export type Challenge = "flood" | "wonder" | "scarce" | "champion" | "barren" | "warchest";
export const CHALLENGES: Record<Challenge, { name: string; blurb: string }> = {
    flood: { name: "The drowning isle", blurb: "The sea starts a level high, and the rival will raise it again." },
    wonder: { name: "The race", blurb: "The rival has already founded a Wonder. Stop it, or beat it." },
    scarce: { name: "Scarce land", blurb: "Far more of the island lies under the sea." },
    champion: { name: "The champion", blurb: "The rival's strongest walker is a champion from the start." },
    barren: { name: "Barren land", blurb: "No food grows here: settlements must make do." },
    warchest: { name: "The war chest", blurb: "The rival starts with a hoard of mana." },
};
const CHALLENGE_ORDER: Challenge[] = ["flood", "wonder", "scarce", "champion", "barren", "warchest"];
/** The challenge on world n (0-based), or null: the tenth world of each band. */
export const challengeFor = (n: number): Challenge | null =>
    n % BAND === BAND - 1 ? CHALLENGE_ORDER[Math.floor(n / BAND) % CHALLENGE_ORDER.length] : null;

/** A world's extra way to win: "conquest" means none beyond conquest and a Wonder. */
export type Goal = "conquest" | "stones" | "raid";
/** Seconds a tribe must hold every holy site to win a "stones" world; enemy settlements to take on a "raid" world. */
export const GOAL_HOLD = 60,
    GOAL_RAID = 12;
export const GOALS: Record<Goal, { name: string; blurb: string }> = {
    conquest: { name: "Conquest", blurb: "Wipe out the rival tribe, or complete a Wonder." },
    stones: {
        name: "The standing stones",
        blurb: `Hold every standing stone for ${GOAL_HOLD} s to win, or conquer.`,
    },
    raid: { name: "The raid", blurb: `The first tribe to take ${GOAL_RAID} enemy settlements wins, or conquer.` },
};
/** The extra goal on world n (0-based): the 4th world of each band holds the stones, the 7th is a raid. */
export const goalFor = (n: number): Goal => (n % BAND === 3 ? "stones" : n % BAND === 6 ? "raid" : "conquest");

/** Boons: what the player's total stars unlock, for good, on every campaign world. */
export interface Boons {
    walkers: number;
    mana: number;
    /** Multiplier on the Blessing's cost. */
    bless: number;
    reach: number;
}
export const BOONS: { stars: number; name: string; blurb: string; boon: Partial<Boons> }[] = [
    { stars: 10, name: "A willing follower", blurb: "One more walker at the start", boon: { walkers: 1 } },
    { stars: 25, name: "Offerings", blurb: "40 more mana at the start", boon: { mana: 40 } },
    { stars: 45, name: "Gentle hands", blurb: "The Blessing costs a fifth less", boon: { bless: 0.8 } },
    { stars: 70, name: "Long sight", blurb: "Your reach is a cell wider", boon: { reach: 1 } },
];
export const NO_BOONS: Boons = { walkers: 0, mana: 0, bless: 1, reach: 0 };
/** Every boon earned with this many stars, combined. */
export const boonsFor = (stars: number): Boons =>
    BOONS.filter((b) => stars >= b.stars).reduce((a, b) => ({ ...a, ...b.boon }), NO_BOONS);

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
    /** The island's width and depth in cells (worldSize). */
    size: number;
    /** Extra cells of reach for the player's shaping powers (a first-band cushion). */
    reach: number;
    /** Fog of war: the player sees only the land their people have explored (from band 2). */
    fog: boolean;
    /** The band challenge on this world, if any. */
    challenge: Challenge | null;
    /** Par time (s) to win in, for a star (and the daily world's race). */
    par: number;
}

/**
 * The knobs for world n. shift moves it whole bands down or up (the player's Mode, and the
 * adaptive one-band ease after two losses); the curve's ends hold.
 */
export function difficulty(n: number, shift = 0): Difficulty {
    const bands = MAX_DIFFICULTY_AT / BAND;
    const k0 = Math.min(Math.max(n, 0), MAX_DIFFICULTY_AT - 1);
    const k = Math.min(Math.max(k0 + shift * BAND, k0 % BAND), MAX_DIFFICULTY_AT - BAND + (k0 % BAND));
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
        size: worldSize(n),
        fog: band > 0,
        challenge: challengeFor(n),
        // Bigger rivals take longer to beat: 8 minutes rising to 16.
        par: R(480, 960),
    };
}

export function worldSize(n: number) {
    const k = Math.max(n, 0);
    const mid = k % BAND >= BAND / 2 ? SIZE_MID_STEP : 0;
    return Math.min(WORLD_SIZE[1], WORLD_SIZE[0] + Math.floor(k / BAND) * (SIZE_BAND_STEP + SIZE_MID_STEP) + mid);
}

export const bandName = (n: number, shift = 0) => BAND_NAMES[difficulty(n, shift).band - 1];

/** Does the rival use this tool in world n's band (shifted by the player's mode)? */
export const rivalUses = (n: number, tool: keyof typeof RIVAL_UNLOCKS, shift = 0) =>
    difficulty(n, shift).band >= RIVAL_UNLOCKS[tool];

// ---- The daily world -----------------------------------------------------------------------------

/** yyyymmdd as a number: the daily world's seed (thrust-force's todaySeed). */
export function todaySeed(d = new Date()) {
    return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}
/** The daily world's difficulty: a world from bands 3-6, fixed by the date. */
export const dailyN = (seed: number) => 20 + (seed % 40);

// ---- Stars ---------------------------------------------------------------------------------------

export interface StarResult {
    won: boolean;
    /** Seconds to win. */
    time: number;
    par: number;
    byWonder: boolean;
    /** Own settlements lost (ruined or taken). */
    lost: number;
}
/** Settlements a tribe may lose and still earn the third star. */
export const STAR_LOSSES = 10;
/**
 * Stars for a world: one for winning, one for winning within par, one for winning by Wonder or
 * losing fewer than STAR_LOSSES settlements. 0 for a loss.
 */
export function starsFor(r: StarResult) {
    if (!r.won) return 0;
    return 1 + (r.time <= r.par ? 1 : 0) + (r.byWonder || r.lost < STAR_LOSSES ? 1 : 0);
}

export interface ScoreResult extends StarResult {
    /** 1-based difficulty band, after the player's mode. */
    band: number;
    /** Era reached (0 Stone, 1 Bronze, 2 Iron). */
    era: number;
}
/**
 * Points for a won world: SCORE_WIN, up to SCORE_FAST for speed (all of it for an instant win,
 * half at par, none at twice par), up to SCORE_CARE for few losses (none at twice STAR_LOSSES),
 * SCORE_WONDER for a Wonder and SCORE_ERA per era reached; all of it SCORE_BAND more per band
 * above the first. 0 for a loss.
 */
export const SCORE_WIN = 1000,
    SCORE_FAST = 1000,
    SCORE_CARE = 500,
    SCORE_WONDER = 500,
    SCORE_ERA = 250,
    SCORE_BAND = 0.5;
export function scoreFor(r: ScoreResult) {
    if (!r.won) return 0;
    const fast = SCORE_FAST * Math.max(0, 1 - r.time / (2 * r.par));
    const care = SCORE_CARE * Math.max(0, 1 - r.lost / (2 * STAR_LOSSES));
    const base = SCORE_WIN + fast + care + (r.byWonder ? SCORE_WONDER : 0) + SCORE_ERA * r.era;
    return Math.round(base * (1 + SCORE_BAND * (r.band - 1)));
}
