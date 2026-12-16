/**
 * Device — what this device is and the phone niceties: touch, reduced motion, a phone or tablet
 * browser, keeping the screen awake during a world, and full screen.
 *
 * Purpose
 *   One home for device facts, read once at load, so input, the tutorial, Options, the view, the
 *   tiers and the frame loop agree on them; after trench-run's device.ts (the media queries) and
 *   thrust-force's (wake lock and full screen). No imports, so any layer can use it.
 *
 * Highlights
 *   - Media queries are guarded, so modules importing this still load headless (scripts/check.ts).
 *   - Wake lock and full screen are best-effort: unsupported browsers (iPhone Safari has no element
 *     full screen) and refusals are ignored.
 *
 * See also: app/input.ts, render/tier.ts, main.ts; CONTRIBUTING.md "11. Input and UI".
 */
/** The device quality tiers (render/tier.ts holds each one's settings). */
export type Tier = "high" | "mobile-high" | "mid" | "low" | "very-low";
/** Options' Graphics choice (kept in tl-save): auto (render/tier.ts detectTier probes) or a forced tier. */
export type Quality = "auto" | "high" | "mid" | "low" | "very-low";
/** The Graphics choices in the order Options cycles them. */
export const QUALITIES: Quality[] = ["auto", "high", "mid", "low", "very-low"];

const query = (q: string) => typeof matchMedia === "function" && matchMedia(q).matches;

export const isTouch = query("(pointer: coarse)");
export const REDUCED_MOTION = query("(prefers-reduced-motion: reduce)");

/** Detects common phone and tablet browsers, including touch-capable iPads. */
export function isMobileBrowser() {
    const ua = navigator.userAgent;
    return /Mobi|Android|iPad|iPhone/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

let lock: WakeLockSentinel | null = null;

/** Requests or releases a screen wake lock when the browser supports it. */
export async function keepAwake(on: boolean) {
    try {
        if (on && !lock && "wakeLock" in navigator) {
            lock = await navigator.wakeLock.request("screen");
            lock.addEventListener("release", () => (lock = null));
        } else if (!on && lock) {
            await lock.release();
            lock = null;
        }
    } catch {
        /* refused (battery saver, permissions) or unsupported: play on */
    }
}

/** Requests fullscreen on touch devices when the browser exposes the API. */
export function enterFullscreen() {
    if (!isTouch || document.fullscreenElement || !document.documentElement.requestFullscreen) return;
    document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
}

/** Vibrates for `ms` when touch input is available and motion is not reduced. */
export function buzz(ms: number) {
    // Chrome ignores (and warns about) vibration before the page's first tap.
    if (isTouch && !REDUCED_MOTION && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(ms);
}
