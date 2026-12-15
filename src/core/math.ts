/**
 * Math — the small numeric helpers every layer shares (core, render, fx).
 *
 * Purpose
 *   One copy, so the simulation and the view agree (after trench-run's core/math.ts). Pure: no DOM,
 *   no three.js, no imports, so any module and the headless checks can use it without cycles.
 *
 * See also: core/noise.ts (hash and value noise).
 */
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Linearly interpolates from `a` to `b` by `t`. */
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Returns the shortest signed angular difference from `b` to `a`. */
export const angleDiff = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/** Smoothly interpolates between `a` and `b` using a clamped smoothstep weight. */
export const smooth = (a: number, b: number, x: number) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};

/** Creates a deterministic random-number generator for `seed`. */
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
