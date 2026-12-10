/**
 * World — the land: a seeded voxel heightmap island, its biome, decor, and the terraforming
 * operations divine powers are built from.
 *
 * Purpose
 *   One world per number n, generated from a seed: an N × N grid of voxel columns (heights
 *   0..8) floating as an island in a sea. N grows with the world number (core/difficulty.ts
 *   worldSize), up to MAX_N. Every height difference between neighbours (all 8)
 *   is at most one level, so the land is always walkable terraces, and any edit keeps it so.
 *
 * Operations
 *   - makeWorld(n): fbm value noise shaped into an island, sea level chosen as a quantile so
 *     every world is 45-65% land, relaxed to the one-step rule, then trees, rocks and undergrowth
 *     (DECO_FLORA) and food (DECO_FOOD: mushrooms, berries, herbs), neither of which ever blocks
 *     building, two start
 *     points far apart (player west, rival east), a biome (meadow, dunes, frost, ember in turn)
 *     and a name (worldName: unique across the first 500 worlds).
 *   - raise / lower(w, x, y, changed): one level up / down, then spread outward so no
 *     neighbour differs by more than one. Every changed cell loses its decor and is pushed
 *     onto `changed` (the game destroys buildings standing on those cells).
 *   - quake / volcano / swamp / flood: the terrain side of the divine powers.
 *   - relax(h): the one-step rule as a fix-point (generation, and tests).
 *   - idx(x, y) / xOf(i) / yOf(i) / cellAt(x, y), inside, NEIGH8: the cell grid.
 *   - firstStep(from, walkable, goal): the first step of a shortest 8-way route (walkers).
 *
 * Highlights
 *   - Pure: no DOM, no three.js, so scripts/check.ts runs it headless.
 *   - N is the size of the world made last: makeWorld sets it, and every module reads it live
 *     (an ES module binding), so only one world is in play at a time. Buffers that outlive a world
 *     are sized MAX_N × MAX_N.
 *   - w.version increments on every edit; the view rebuilds the terrain mesh when it changes.
 *
 * See also: core/game.ts (buildings, walkers, powers), render/view.ts (terrain mesh);
 * CONTRIBUTING.md "4. Worlds" and "5. Terraforming".
 */
import { difficulty, WORLD_SIZE } from "./difficulty";
import { rng } from "./math";
import { fbm, noise2 } from "./noise";

/** The largest world's width in cells. */
export const MAX_N = WORLD_SIZE[1];
// ponytail: one world at a time (the last made sets N); give World its own size if two must coexist.
/** The current world's width in cells (set by makeWorld). */
export let N: number = MAX_N;
export const MAX_H = 8;
export const MAX_SEA = 3;

export const DECO_NONE = 0,
    DECO_TREE = 1,
    DECO_ROCK = 2,
    DECO_SWAMP = 3,
    /** Undergrowth: flowers, ferns, shrubs. Decoration only: it never blocks building. */
    DECO_FLORA = 4,
    /** Food: mushrooms, berries, herbs. Never blocks building; feeds settlements nearby (core/game.ts). */
    DECO_FOOD = 5;
/** Decor a settlement may stand on (or count as flat, free land). */
export const openDeco = (d: number) => d === DECO_NONE || d === DECO_FLORA || d === DECO_FOOD;

export type Biome = "meadow" | "dunes" | "frost" | "ember";
export const BIOMES: Biome[] = ["meadow", "dunes", "frost", "ember"];
export const BIOME_NAMES: Record<Biome, string> = {
    meadow: "Green meadows",
    dunes: "Sun-baked dunes",
    frost: "Frozen steppe",
    ember: "Ember wastes",
};

export interface World {
    n: number;
    seed: number;
    name: string;
    biome: Biome;
    /** Column height per cell, index y * N + x. Water where h <= sea. */
    h: Uint8Array;
    deco: Uint8Array;
    sea: number;
    /** Start cells (index) for tribe 0 (player) and 1 (rival). */
    starts: [number, number];
    /** Holy sites: standing-stone circles (cell index), held by a tribe with a settlement near (core/game.ts). */
    sites: number[];
    version: number;
}

export const idx = (x: number, y: number) => y * N + x;
/** A cell index's column and row (the inverse of idx). */
export const xOf = (i: number) => i % N;
export const yOf = (i: number) => (i / N) | 0;
/** The cell under a position (walkers, events: fractional cells). */
export const cellAt = (x: number, y: number) => idx(Math.floor(x), Math.floor(y));
export const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N;
export const isLand = (w: World, i: number) => w.h[i] > w.sea;
export const NEIGH8 = [
    [-1, -1],
    [0, -1],
    [1, -1],
    [-1, 0],
    [1, 0],
    [-1, 1],
    [0, 1],
    [1, 1],
];

// Route-finding scratch, allocated once at the largest size and shared: firstStep never runs
// inside itself (its walkable and goal tests don't search).
const seen = new Uint32Array(MAX_N * MAX_N),
    prev = new Int32Array(MAX_N * MAX_N),
    queue = new Int32Array(MAX_N * MAX_N);
let stamp = 0;

/**
 * Breadth-first search from cell `from` over 8-way steps through cells where `walkable` holds, to
 * the nearest cell (not `from`) where `goal` holds. Returns the first step of that route, or -1.
 * A diagonal step needs both side cells walkable too, or the straight-line walk between cell
 * centres would clip what's between them.
 */
export function firstStep(from: number, walkable: (i: number) => boolean, goal: (i: number) => boolean): number {
    const s = ++stamp;
    let head = 0,
        tail = 0;
    queue[tail++] = from;
    seen[from] = s;
    prev[from] = -1;
    while (head < tail) {
        const c = queue[head++];
        if (c !== from && goal(c)) {
            let step = c;
            while (prev[step] !== from) step = prev[step];
            return step;
        }
        const x = xOf(c),
            y = yOf(c);
        for (const [dx, dy] of NEIGH8) {
            if (!inside(x + dx, y + dy)) continue;
            const j = idx(x + dx, y + dy);
            if (seen[j] === s || !walkable(j)) continue;
            if (dx && dy && !(walkable(idx(x + dx, y)) && walkable(idx(x, y + dy)))) continue;
            seen[j] = s;
            prev[j] = c;
            queue[tail++] = j;
        }
    }
    return -1;
}

// ---- Names ---------------------------------------------------------------------------------------

const ONSET = ["Ash", "Bel", "Cor", "Dun", "Eld", "Fen", "Gal", "Hal", "Ith", "Kor", "Lor", "Mar", "Nor", "Oth"];
const MID = ["", "a", "e", "i", "o", "ar", "en", "il", "or", "um"];
const CODA = ["vale", "mere", "holm", "reach", "moor", "wick", "fell", "dor", "stead", "garth", "tor", "ney"];

/** A stable two- or three-part name for world n, e.g. "Belavale", "Korumgarth". */
function rawName(seed: number, attempt: number) {
    const r = rng(seed * 104729 + 17 + attempt * 7919);
    const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
    return pick(ONSET) + pick(MID) + pick(CODA);
}
/** Campaign names, worked out once: each retries until it differs from every earlier world's. */
const names: string[] = [];
const used = new Set<string>();
/**
 * World n's name, unique across the campaign (n < CAMPAIGN_NAMES); beyond that, and for the daily
 * world's large date seeds, a seeded name that may repeat.
 */
export function worldName(n: number) {
    if (n >= CAMPAIGN_NAMES) return rawName(n, 0);
    while (names.length <= n) {
        let name = "";
        for (let k = 0; k < 50 && (!name || used.has(name)); k++) name = rawName(names.length, k);
        used.add(name);
        names.push(name);
    }
    return names[n];
}
/** Worlds with guaranteed-unique names (14 × 10 × 12 syllable combinations leave plenty). */
const CAMPAIGN_NAMES = 500;

// ---- Generation ----------------------------------------------------------------------------------

/** Enforce |h(a) - h(b)| <= 1 between all 8-neighbours by lowering peaks (two chamfer sweeps until stable). */
export function relax(h: Uint8Array) {
    for (let changed = true; changed;) {
        changed = false;
        for (const dir of [1, -1]) {
            for (let k = 0; k < N * N; k++) {
                const i = dir > 0 ? k : N * N - 1 - k;
                const x = xOf(i),
                    y = yOf(i);
                let lo = 255;
                for (const [dx, dy] of NEIGH8) if (inside(x + dx, y + dy)) lo = Math.min(lo, h[idx(x + dx, y + dy)]);
                if (h[i] > lo + 1) ((h[i] = lo + 1), (changed = true));
            }
        }
    }
}

/**
 * opts.seed replaces the layout seed (the daily world uses the date) while difficulty still
 * follows n; opts.shift moves the difficulty band (the player's mode, the adaptive ease).
 */
export function makeWorld(n: number, opts: { seed?: number; shift?: number } = {}): World {
    const seed = opts.seed === undefined ? (n * 7919 + 1337) >>> 0 : (opts.seed * 2654435761) >>> 0;
    const diff = difficulty(n, opts.shift);
    const challenge = opts.seed === undefined ? diff.challenge : null;
    N = diff.size;
    const r = rng(seed);
    const nz = noise2(seed);
    const freq = 2.6 + r() * 2.2;
    const ox = r() * 100,
        oy = r() * 100;
    const e = new Float32Array(N * N);
    for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
            const nx = (x + 0.5) / N - 0.5,
                ny = (y + 0.5) / N - 0.5;
            // Mostly round island, a little squarer so the corners hold some land too.
            const d = Math.hypot(nx, ny) * 0.75 + Math.max(Math.abs(nx), Math.abs(ny)) * 0.55;
            e[idx(x, y)] = fbm(nz, ox + nx * freq, oy + ny * freq, 4) * 0.9 - d * d * 2.2;
        }
    // Sea level as a quantile: every world gets the same rough share of land.
    const sorted = Float32Array.from(e).sort();
    // The band sets how much of the island lies under the sea, ± a little per world.
    // Scarce land (a band challenge) puts a tenth more of the island under the sea.
    const seaShare = diff.sea + (challenge === "scarce" ? 0.1 : 0) + (r() - 0.5) * 0.06;
    const q = sorted[Math.floor(N * N * Math.min(0.66, seaShare))];
    const top = sorted[N * N - 1];
    const h = new Uint8Array(N * N);
    for (let i = 0; i < N * N; i++) {
        const x = xOf(i),
            y = yOf(i);
        if (x === 0 || y === 0 || x === N - 1 || y === N - 1 || e[i] <= q) continue;
        // A gentle curve: broad lowlands, few peaks reaching the snow line.
        h[i] = Math.min(MAX_H, 1 + Math.floor(((e[i] - q) / (top - q)) ** 1.25 * MAX_H));
    }
    relax(h);
    const biome = BIOMES[(opts.seed ?? n) % 4];
    const w: World = {
        n,
        seed,
        name: worldName(opts.seed === undefined ? n : opts.seed),
        biome,
        h,
        deco: new Uint8Array(N * N),
        sea: 0,
        starts: [0, 0],
        sites: [],
        version: 0,
    };
    const trees = { meadow: 0.55, dunes: 0.12, frost: 0.35, ember: 0.18 }[biome];
    const flora = { meadow: 0.3, dunes: 0.1, frost: 0.14, ember: 0.12 }[biome];
    // Barren land (a band challenge) grows no food.
    const food = challenge === "barren" ? 0 : { meadow: 0.07, dunes: 0.035, frost: 0.045, ember: 0.035 }[biome];
    const rocks = { meadow: 0.025, dunes: 0.05, frost: 0.04, ember: 0.08 }[biome];
    const tn = noise2(seed ^ 0x5eed);
    for (let i = 0; i < N * N; i++) {
        if (!isLand(w, i)) continue;
        const x = xOf(i),
            y = yOf(i);
        if (h[i] >= 2 && tn(x / 5, y / 5) > 0.15 && r() < trees) w.deco[i] = DECO_TREE;
        else if (r() < rocks * (h[i] >= 5 ? 2.5 : 1)) w.deco[i] = DECO_ROCK;
        else if (h[i] < MAX_H && r() < food) w.deco[i] = DECO_FOOD;
        else if (h[i] < MAX_H && r() < flora) w.deco[i] = DECO_FLORA;
    }
    // The drowning isle (a band challenge): the sea starts a level high.
    if (challenge === "flood") w.sea = 1;
    w.starts = [startNear(w, 0.27, 0.32, r), startNear(w, 0.73, 0.68, r)];
    for (const s of w.starts) clearAround(w, s);
    placeSites(w, r);
    return w;
}

/** Holy sites per world, and how far (cells) they keep from the start points and each other. */
export const SITES = 3;
const SITE_APART = 8;
/**
 * The holy sites: one near the middle, between the two starts, then the rest on land well away
 * from both starts and each other (fewer on a cramped island). Each clears the decor round it.
 */
function placeSites(w: World, r: () => number) {
    const far = (i: number, from: number[]) =>
        from.every((j) => Math.max(Math.abs(xOf(i) - xOf(j)), Math.abs(yOf(i) - yOf(j))) >= SITE_APART);
    const middle = startNear(w, 0.5, 0.5, r);
    if (middle >= 0 && far(middle, w.starts)) w.sites.push(middle);
    for (let k = 0; k < 400 && w.sites.length < SITES; k++) {
        const i = idx(2 + Math.floor(r() * (N - 4)), 2 + Math.floor(r() * (N - 4)));
        if (isLand(w, i) && w.h[i] >= 2 && far(i, [...w.starts, ...w.sites])) w.sites.push(i);
    }
    for (const s of w.sites) clearAround(w, s);
}

/** The land cell nearest (fx, fy) (fractions of the map), preferring low hills over the beach. */
function startNear(w: World, fx: number, fy: number, r: () => number) {
    const cx = fx * N + (r() - 0.5) * 6,
        cy = fy * N + (r() - 0.5) * 6;
    let best = -1,
        bestD = Infinity;
    for (let i = 0; i < N * N; i++) {
        if (w.h[i] < 2 || !isLand(w, i)) continue;
        const d = Math.hypot(xOf(i) - cx, yOf(i) - cy);
        if (d < bestD) ((bestD = d), (best = i));
    }
    // Fallback: any land at all (makeWorld's quantile guarantees some).
    if (best < 0) best = w.h.findIndex((v) => v > w.sea);
    return best;
}

function clearAround(w: World, i: number) {
    const x = xOf(i),
        y = yOf(i);
    for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
            if (inside(x + dx, y + dy) && !openDeco(w.deco[idx(x + dx, y + dy)]))
                w.deco[idx(x + dx, y + dy)] = DECO_NONE;
}

// ---- Terraforming --------------------------------------------------------------------------------

/** Spread a change at i outward until every neighbour is within one level. */
function spread(w: World, i: number, up: boolean, changed: number[]) {
    const q = [i];
    while (q.length) {
        const c = q.pop()!;
        const x = xOf(c),
            y = yOf(c);
        for (const [dx, dy] of NEIGH8) {
            if (!inside(x + dx, y + dy)) continue;
            const j = idx(x + dx, y + dy);
            if (up ? w.h[j] < w.h[c] - 1 : w.h[j] > w.h[c] + 1) {
                w.h[j] = up ? w.h[c] - 1 : w.h[c] + 1;
                w.deco[j] = DECO_NONE;
                changed.push(j);
                q.push(j);
            }
        }
    }
}

export function raise(w: World, x: number, y: number, changed: number[] = []) {
    if (!inside(x, y)) return false;
    const i = idx(x, y);
    if (w.h[i] >= MAX_H) return false;
    w.h[i]++;
    w.deco[i] = DECO_NONE;
    changed.push(i);
    spread(w, i, true, changed);
    w.version++;
    return true;
}

export function lower(w: World, x: number, y: number, changed: number[] = []) {
    if (!inside(x, y)) return false;
    const i = idx(x, y);
    if (w.h[i] === 0) return false;
    w.h[i]--;
    w.deco[i] = DECO_NONE;
    changed.push(i);
    spread(w, i, false, changed);
    w.version++;
    return true;
}

/** Radius (cells) of an earthquake's raises and lowers, and of a new swamp. */
export const QUAKE_R = 3,
    SWAMP_R = 3;

/** Random raises and lowers within QUAKE_R, then scattered boulders. */
export function quake(w: World, x: number, y: number, r: () => number, changed: number[]) {
    for (let k = 0; k < 16; k++) {
        const qx = x + Math.round((r() - 0.5) * 2 * QUAKE_R),
            qy = y + Math.round((r() - 0.5) * 2 * QUAKE_R);
        if (r() < 0.5) raise(w, qx, qy, changed);
        else lower(w, qx, qy, changed);
    }
    for (const i of changed) if (isLand(w, i) && r() < 0.12) w.deco[i] = DECO_ROCK;
}

/** A cone of rock thrown up at (x, y), strewn with boulders. */
/** A volcano raises its cell VOLCANO_RISE times (the slopes follow, out to as many cells). */
export const VOLCANO_RISE = 5;
export function volcano(w: World, x: number, y: number, r: () => number, changed: number[]) {
    for (let k = 0; k < VOLCANO_RISE; k++) raise(w, x, y, changed);
    for (const i of changed) if (r() < 0.35) w.deco[i] = DECO_ROCK;
}

/** Up to 8 flat, empty land cells within SWAMP_R become deadly swamp. */
export function swamp(w: World, x: number, y: number, r: () => number, blocked: (i: number) => boolean) {
    let made = 0;
    for (let k = 0; k < 40 && made < 8; k++) {
        const sx = x + Math.round((r() - 0.5) * 2 * SWAMP_R),
            sy = y + Math.round((r() - 0.5) * 2 * SWAMP_R);
        if (!inside(sx, sy)) continue;
        const i = idx(sx, sy);
        if (!isLand(w, i) || w.deco[i] === DECO_SWAMP || blocked(i)) continue;
        w.deco[i] = DECO_SWAMP;
        made++;
    }
    if (made) w.version++;
    return made;
}

/** The sea rises one level (to MAX_SEA). */
export function flood(w: World) {
    if (w.sea >= MAX_SEA) return false;
    w.sea++;
    w.version++;
    return true;
}
