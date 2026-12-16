/**
 * Noise — the value noise every procedural system shares (the seeded generator is lib/math.ts rng).
 *
 * Purpose
 *   Deterministic noise: the same seed always gives the same values, so worlds, weather and
 *   clouds are stable across runs and machines.
 *
 * Usage
 *   sim/world.ts shapes the island with noise2 and fbm; render/clouds.ts carves and shades the
 *   clouds with noise3 and fbm; cellHash gives the per-cell jitter of voxel shading
 *   (render/voxel.ts voxelHash). Covered by scripts/check.ts.
 *
 * Highlights
 *   - Pure (only lib/math.ts): usable by any layer and the Node checks.
 *   - Value noise in 2D (noise2) and 3D (noise3), in [-1, 1]; fbm sums octaves of either.
 *
 * See also: lib/math.ts (rng, lerp), sim/world.ts, render/clouds.ts; CONTRIBUTING.md "4. Worlds".
 */
import { lerp } from "./math";

/** Apply quintic interpolation easing to a unit-interval coordinate. */
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** The classic spatial hash of a lattice cell, a signed 32-bit integer (callers reduce it). */
export function cellHash(x: number, y: number, z: number) {
    return Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
}

/** Integer-lattice hash in [0, 1). */
export function hash2(x: number, y: number, seed: number) {
    let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Create a seeded two-dimensional value-noise sampler. */
export function noise2(seed: number) {
    return (x: number, y: number) => {
        const xi = Math.floor(x),
            yi = Math.floor(y);
        const u = fade(x - xi),
            v = fade(y - yi);
        return (
            lerp(
                lerp(hash2(xi, yi, seed), hash2(xi + 1, yi, seed), u),
                lerp(hash2(xi, yi + 1, seed), hash2(xi + 1, yi + 1, seed), u),
                v
            ) *
                2 -
            1
        );
    };
}

/** Integer-lattice hash of a 3D cell in [0, 1). */
export function hash3(x: number, y: number, z: number, seed: number) {
    return hash2(x, Math.imul(y, 0x2c1b3c6d) ^ Math.imul(z, 0x297a2d39), seed);
}

/** Create a seeded three-dimensional value-noise sampler. */
export function noise3(seed: number) {
    return (x: number, y: number, z: number) => {
        const xi = Math.floor(x),
            yi = Math.floor(y),
            zi = Math.floor(z);
        const u = fade(x - xi),
            v = fade(y - yi),
            w = fade(z - zi);
        /** The bilinear blend of one z layer of the cell's corners. */
        const layer = (k: number) =>
            lerp(
                lerp(hash3(xi, yi, k, seed), hash3(xi + 1, yi, k, seed), u),
                lerp(hash3(xi, yi + 1, k, seed), hash3(xi + 1, yi + 1, k, seed), u),
                v
            );
        return lerp(layer(zi), layer(zi + 1), w) * 2 - 1;
    };
}

/**
 * Fractal sum settings: how many octaves, each octave's frequency multiplier (lacunarity) and
 * amplitude multiplier (gain, or persistence). A non-integer lacunarity keeps the octaves' lattices
 * from lining up, which hides value noise's grid; a higher gain gives rougher, more detailed edges.
 */
export interface Fractal {
    octaves?: number;
    lacunarity?: number;
    gain?: number;
}

/**
 * Combine successively finer samples of a 2D or 3D sampler at point `p` into normalized fractal
 * Brownian motion, in [-1, 1].
 */
export function fbm(
    n: (...p: number[]) => number,
    p: readonly number[],
    { octaves = 4, lacunarity = 2, gain = 0.5 }: Fractal = {}
) {
    let amp = 1,
        f = 1,
        sum = 0,
        norm = 0;
    for (let i = 0; i < octaves; i++) {
        sum += n(...p.map((c) => c * f)) * amp;
        norm += amp;
        amp *= gain;
        f *= lacunarity;
    }
    return sum / norm;
}
