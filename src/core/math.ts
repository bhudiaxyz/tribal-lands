/**
 * Math — the small numeric helpers every layer shares (core, render, fx).
 *
 * Purpose
 *   One copy, so the simulation and the view agree (after trench-run's core/math.ts). Pure: no DOM,
 *   no three.js, no imports, so any module and the headless checks can use it without cycles.
 *
 * Operations
 *   - clamp(v, lo, hi): v limited to [lo, hi].
 *   - lerp(a, b, t): a .. b by t (not clamped).
 *   - angleDiff(a, b): the signed shortest turn from b to a (radians, -π .. π).
 *   - rng(seed): the seeded generator every procedural system and the simulation use: mulberry32
 *     (from mayhem-miner), () => number in [0, 1). The same seed always gives the same world,
 *     names and AI choices, so scripts/check.ts can replay games. Cosmetic randomness (sparks)
 *     uses Math.random() on purpose.
 *
 * See also: core/noise.ts (hash and value noise).
 */
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const angleDiff = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

export const smooth = (a: number, b: number, x: number) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};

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
