/**
 * Random — the seeded PRNG and value noise every procedural system shares.
 *
 * Purpose
 *   Deterministic randomness: the same seed always yields the same world, names and AI choices,
 *   so worlds are stable across runs and machines and scripts/check.ts can replay games.
 *
 * Operations
 *   - rng(seed): mulberry32, () => number in [0, 1) (from mayhem-miner).
 *   - noise2(seed): 2D value noise in [-1, 1] with a quintic fade (from voxel-planet's rng.ts).
 *   - fbm(noise, x, y, octaves): fractal layers of any 2D noise.
 *
 * Highlights
 *   - Pure, no dependencies: imported by core, render and the Node checks alike.
 *   - Gameplay-time cosmetic randomness (sparks) uses Math.random() on purpose; only content
 *     generation and the simulation need to be reproducible.
 *
 * See also: core/world.ts, core/game.ts; CONTRIBUTING.md "4. Worlds".
 */
export function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Integer-lattice hash in [0, 1). */
export function hash2(x: number, y: number, seed: number) {
    let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function noise2(seed: number) {
    return (x: number, y: number) => {
        const xi = Math.floor(x),
            yi = Math.floor(y);
        const u = fade(x - xi),
            v = fade(y - yi);
        const a = hash2(xi, yi, seed),
            b = hash2(xi + 1, yi, seed),
            c = hash2(xi, yi + 1, seed),
            d = hash2(xi + 1, yi + 1, seed);
        return lerp(lerp(a, b, u), lerp(c, d, u), v) * 2 - 1;
    };
}

export function fbm(n: (x: number, y: number) => number, x: number, y: number, octaves = 4) {
    let amp = 1,
        f = 1,
        sum = 0,
        norm = 0;
    for (let i = 0; i < octaves; i++) {
        sum += n(x * f, y * f) * amp;
        norm += amp;
        amp *= 0.5;
        f *= 2;
    }
    return sum / norm;
}
