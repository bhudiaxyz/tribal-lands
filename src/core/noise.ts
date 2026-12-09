/**
 * Noise — the value noise every procedural system shares (the seeded generator is core/math.ts rng).
 *
 * Purpose
 *   Deterministic noise: the same seed always gives the same values, so worlds and weather are
 *   stable across runs and machines.
 *
 * Operations
 *   - hash2(x, y, seed): an integer-lattice hash in [0, 1).
 *   - noise2(seed): 2D value noise in [-1, 1] with a quintic fade (from voxel-planet's rng.ts).
 *   - fbm(noise, x, y, octaves): fractal layers of any 2D noise.
 *
 * Highlights
 *   - Pure (only core/math.ts): imported by core, render and the Node checks alike.
 *
 * See also: core/math.ts (rng, lerp), core/world.ts, core/game.ts; CONTRIBUTING.md "4. Worlds".
 */
import { lerp } from "./math";

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Integer-lattice hash in [0, 1). */
export function hash2(x: number, y: number, seed: number) {
    let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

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
