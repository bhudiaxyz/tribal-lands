/**
 * Tier — GPU classification into five quality tiers and the per-tier settings table.
 *
 * Purpose
 *   Scales visual cost to the device, from current desktops down to phones and laptops seven or
 *   eight years old, so every one stays smooth. Based on mayhem-miner's tier module, with
 *   voxel-planet's fifth "very-low" tier and its world-detail knobs.
 *     high         desktop discrete GPU / Apple Silicon: DPR 2, 4x MSAA, bloom, soft shadows,
 *                  finest terrain (models SUB 2 on every tier above very-low), uncapped frame rate
 *     mobile-high  flagship phone / tablet, any WebGL2 iPad / iPhone: DPR 2 (≤ 3.7 MP), 2x MSAA,
 *                  bloom, soft shadows, terrain 4 per cell, 60 fps cap
 *     mid          modern integrated GPU, 2019-21 phones: DPR 1.5 (≤ 2.1 MP), 2x MSAA, bloom, hard
 *                  shadows redrawn every other frame, terrain 4 per cell, 60 fps
 *     low          older Intel UHD/HD, 2018-19 budget phones, software GL on desktop: DPR 1, no
 *                  MSAA / bloom / shadows, coarser terrain (2 per cell), 60 fps
 *     very-low     2016-18 phones (Adreno 5xx, older Mali, PowerVR), ≤ 4 cores or ≤ 2 GB: DPR 1
 *                  (≤ 0.9 MP), macro voxels only on models, half the undergrowth, few clouds,
 *                  no birds, 30 fps
 *
 * Operations
 *   - TIER_SETTINGS: one row per tier. Add a field to TierSettings and all five rows together.
 *   - classifyGpu(probe): pure mapping from {renderer string, mobile, cores, memGB} to a tier.
 *     Desktop rules as mayhem-miner / thrust-force; mobile rules after voxel-planet (Apple first,
 *     because Safari under-reports cores). scripts/check.ts asserts reference devices.
 *   - detectTier(quality): probes a throwaway WebGL2 context for UNMASKED_RENDERER_WEBGL ('none'
 *     without WebGL2); then `?tier=high|mobile-high|mid|low|very-low`, then Options' Graphics
 *     choice (as clucky-egg), else classifies the renderer.
 *   - frameStep(ms): a frame's elapsed milliseconds as seconds, capped at MAX_FRAME_S, so a stall
 *     (a hidden tab, a GC pause, a world build) never makes the world jump (main.ts and
 *     render/preview.ts loops).
 *   - Governor: steps quality down at runtime if frames stay slow (resolution, then bloom,
 *     then shadows), so a wrong guess on an old phone or tablet still ends up smooth. main.ts
 *     remembers how far it stepped per tier (QUALITY_KEY) and starts the next visit one step short.
 *
 * Usage
 *   main.ts: const tier = detectTier(); setVoxelDetail / setTerrainDetail (before anything is
 *   meshed); new View(el, TIER_SETTINGS[tier]).
 *
 * See also: render/view.ts, render/voxel.ts, render/terrain.ts, main.ts; CONTRIBUTING.md "8. Rendering".
 */
import { clamp } from "../core/math";
import { isMobileBrowser } from "../player/device";

export type Tier = "high" | "mobile-high" | "mid" | "low" | "very-low";

export interface TierSettings {
    /** Max device pixel ratio for the drawing buffer. */
    dprCap: number;
    /** Drawing-buffer pixel budget: DPR drops further on big screens (iPad Pro, 4K) to stay under it. */
    maxPixels: number;
    /** Render-rate cap (0 = the display's rate). The game ticks at 20 Hz, so 60 fps is plenty on phones. */
    maxFps: number;
    /** Redraw the shadow map every n frames (2 halves its cost on phones; casters lag one frame at most). */
    shadowEvery: number;
    /** Soft (PCF) shadow edges. */
    softShadows: boolean;
    /** MSAA samples on the post-processing render target (0 = off). */
    msaa: number;
    bloom: boolean;
    /** Sun shadow map edge in px (0 = no shadows). */
    shadowMap: number;
    /** Spark (chip) budget. */
    particles: number;
    /** Micro voxels per macro voxel on models (render/voxel.ts SUB): 1 = macro voxels only. */
    sub: number;
    /** Micro-voxel tiles per cell edge on the terrain and water (render/voxel.ts MICRO, ≥ 2). */
    micro: number;
    /** Share of undergrowth drawn, 0..1 (trees and stones always are). */
    flora: number;
    /** Drifting voxel clouds, and birds per flock (0 = none). */
    clouds: number;
    birds: number;
    /** Rain, snow, ash or sand drops (fx/weather.ts; 0 = no weather), and waterfall drops per edge cell. */
    weather: number;
    falls: number;
    /** The miniature look: a tilt-shift blur away from the centre band and a colour grade per land. */
    diorama: boolean;
    /**
     * Quick-win extras: 1 = sun glints and the sky mirrored on the sea, worn paths, lightning,
     * night motes, stars, the rainbow after rain, footfall puffs;
     * 2 = rain rings on the sea too. 0 = none (older phones keep their frame time).
     */
    extras: number;
}

const MP = 1e6;
export const TIER_SETTINGS: Record<Tier, TierSettings> = {
    high: {
        dprCap: 2,
        maxPixels: 8.3 * MP,
        maxFps: 0,
        msaa: 4,
        bloom: true,
        shadowMap: 2048,
        shadowEvery: 1,
        softShadows: true,
        particles: 900,
        sub: 2,
        micro: 6,
        flora: 1,
        clouds: 30,
        birds: 9,
        weather: 7000,
        falls: 28,
        diorama: true,
        extras: 2,
    },
    "mobile-high": {
        dprCap: 2,
        maxPixels: 3.7 * MP,
        maxFps: 60,
        msaa: 2,
        bloom: true,
        shadowMap: 1024,
        shadowEvery: 2,
        softShadows: true,
        particles: 400,
        sub: 2,
        micro: 4,
        flora: 1,
        clouds: 20,
        birds: 7,
        weather: 3500,
        falls: 18,
        diorama: true,
        extras: 2,
    },
    mid: {
        dprCap: 1.5,
        maxPixels: 2.1 * MP,
        maxFps: 60,
        msaa: 2,
        bloom: true,
        shadowMap: 1024,
        shadowEvery: 2,
        softShadows: false,
        particles: 400,
        sub: 2,
        micro: 4,
        flora: 1,
        clouds: 16,
        birds: 6,
        weather: 3000,
        falls: 16,
        diorama: false,
        extras: 1,
    },
    low: {
        dprCap: 1,
        maxPixels: 1.3 * MP,
        maxFps: 60,
        msaa: 0,
        bloom: false,
        shadowMap: 0,
        shadowEvery: 1,
        softShadows: false,
        particles: 200,
        sub: 2,
        micro: 2,
        flora: 0.8,
        clouds: 10,
        birds: 5,
        weather: 1500,
        falls: 10,
        diorama: false,
        extras: 0,
    },
    "very-low": {
        dprCap: 1,
        maxPixels: 0.9 * MP,
        maxFps: 30,
        msaa: 0,
        bloom: false,
        shadowMap: 0,
        shadowEvery: 1,
        softShadows: false,
        particles: 120,
        sub: 1,
        micro: 2,
        flora: 0.5,
        clouds: 6,
        birds: 0,
        weather: 0,
        falls: 6,
        diorama: false,
        extras: 0,
    },
};

export interface GpuProbe {
    renderer: string;
    mobile: boolean;
    cores: number;
    memGB?: number;
}

export function classifyGpu(p: GpuProbe): Tier {
    const r = p.renderer.toLowerCase();
    const weakMem = p.memGB !== undefined && p.memGB <= 2;
    if (/swiftshader|llvmpipe|software|basic render/.test(r)) return p.mobile ? "very-low" : "low";
    if (p.mobile) {
        // Apple first: Safari under-reports cores, and every WebGL2 iPhone / iPad starts at
        // mobile-high (the pixel budget and the Governor catch the oldest); weak memory drops.
        if (/apple/.test(r)) return weakMem ? "mid" : "mobile-high";
        if (weakMem || p.cores <= 4) return "very-low";
        // PowerVR (MediaTek Helio and other budget SoCs).
        if (/powervr/.test(r)) return "very-low";
        const adreno = /adreno[^0-9]*(\d{3})/.exec(r);
        if (adreno) {
            const n = +adreno[1];
            // 7xx flagships; 630-690 (2018-20 flagships) mid; 610-620 budget low; 5xx (2016-18) very-low.
            return n >= 700 ? "mobile-high" : n >= 630 ? "mid" : n >= 610 ? "low" : "very-low";
        }
        if (/xclipse|immortalis/.test(r)) return "mobile-high";
        const mali = /mali-g(\d+)/.exec(r);
        if (mali) {
            const n = +mali[1];
            // Valhall G710+ flagships; G610+ and G76-G78 mid; G52 / G57 / G72 low; G71 and older very-low.
            if (n >= 710) return "mobile-high";
            if (n >= 610 || (n >= 76 && n <= 78)) return "mid";
            return n === 52 || n === 57 || n === 72 ? "low" : "very-low";
        }
        if (/mali-t/.test(r)) return "very-low";
        return p.cores >= 8 ? "mid" : "low";
    }
    if (weakMem || p.cores <= 2) return "low";
    // Entry-level / old discrete GPUs (GTX 7xx/9xx, 1030-1050, MX, GT): mid rather than high.
    if (/gtx ?(7\d\d|9\d\d|10[3-5]0)|\bmx ?\d{2,3}\b|\bgt ?\d{3,4}\b|rx ?5[56]0\b/.test(r)) return "mid";
    // Safari reports "Apple GPU" on every Mac, Intel ones included: Apple Silicon has 8+ cores.
    if (/apple gpu/.test(r)) return p.cores >= 8 ? "high" : "mid";
    if (/nvidia|geforce|rtx|radeon (rx|pro)|\brx ?\d{3,4}|apple m\d|arc\(tm\) a\d{3}/.test(r)) return "high";
    if (/arc|iris|radeon|vega/.test(r)) return "mid";
    if (/intel/.test(r)) return "low";
    return p.cores >= 8 ? "mid" : "low";
}

/** Options' Graphics choice (kept in tl-save): auto (detectTier probes) or a forced tier. */
export type Quality = "auto" | "high" | "mid" | "low" | "very-low";
export const QUALITIES: Quality[] = ["auto", "high", "mid", "low", "very-low"];

/** localStorage key prefix for how many Governor steps a tier needed on this device (main.ts). */
export const QUALITY_KEY = "tl-quality-";

/** `?tier=` wins, then Options' Graphics choice ("high" is mobile-high on touch screens), then the GPU probe. */
export function detectTier(quality: Quality = "auto"): Tier | "none" {
    let renderer = "";
    try {
        const gl = document.createElement("canvas").getContext("webgl2", { powerPreference: "high-performance" });
        if (!gl) return "none";
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        renderer = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || "");
        // Release the probe context: holding it occupies GPU memory until the tab closes.
        gl.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
        return "none";
    }
    // Overrides apply only once WebGL2 is known to work, so boot can still explain its absence.
    const forced = new URLSearchParams(location.search).get("tier");
    if (forced && forced in TIER_SETTINGS) return forced as Tier;
    const mobile = isMobileBrowser();
    if (quality !== "auto") return quality === "high" && mobile ? "mobile-high" : quality;
    return classifyGpu({
        renderer,
        mobile,
        cores: navigator.hardwareConcurrency || 4,
        memGB: (navigator as { deviceMemory?: number }).deviceMemory,
    });
}

/** The longest step a frame loop takes, in seconds. */
export const MAX_FRAME_S = 0.05;
export const frameStep = (ms: number) => clamp(ms / 1000, 0, MAX_FRAME_S);

/**
 * Governor: a safety net under the tier guess. Fed the time between rendered frames, it asks
 * for one step down (onStep) when the average stays slower than SLOW_MS for WINDOW_S, then
 * waits a fresh window before judging again. Steps never go back up, so quality can't
 * oscillate. SLOW_MS sits below iOS Low Power Mode's 30 fps cap, which must not count as slow;
 * on the very-low tier (capped at 30 fps itself) the bar is SLOW_MS_30.
 * Frames over 250 ms are clamped to 250, so one stall can't trigger a step on its own.
 * reset() after a pause, a hidden tab or a world build (shader and texture uploads hitch).
 */
export class Governor {
    static SLOW_MS = 38;
    static SLOW_MS_30 = 48;
    static WINDOW_S = 3;
    private sum = 0;
    private n = 0;
    private elapsed = 0;
    private slowMs: number;

    private onStep: () => boolean;

    constructor(onStep: () => boolean, maxFps = 60) {
        this.onStep = onStep;
        this.slowMs = maxFps && maxFps <= 30 ? Governor.SLOW_MS_30 : Governor.SLOW_MS;
    }

    frame(ms: number) {
        if (ms <= 0) return;
        // Clamp, don't drop, long frames: one stall (GC, a world build) barely moves the average,
        // but a device that is simply very slow (several hundred ms a frame) must still count.
        ms = Math.min(ms, 250);
        this.sum += ms;
        this.n++;
        this.elapsed += ms / 1000;
        if (this.elapsed < Governor.WINDOW_S) return;
        const slow = this.sum / this.n > this.slowMs;
        this.reset();
        if (slow && !this.onStep()) this.frame = () => {}; // nothing left to shed
    }

    reset() {
        this.sum = this.n = this.elapsed = 0;
    }
}
