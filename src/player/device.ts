/**
 * Device — what this device is and the phone niceties: touch, reduced motion, a phone or tablet
 * browser, keeping the screen awake during a world, and full screen.
 *
 * Purpose
 *   One home for device facts, read once at load, so input, the tutorial, Options, the view, the
 *   tiers and the frame loop agree on them; after trench-run's device.ts (the media queries) and
 *   thrust-force's (wake lock and full screen). No imports, so any layer can use it.
 *
 * Operations
 *   - isTouch: a touch-first device (pointer: coarse; the touch layout in styles.css).
 *   - REDUCED_MOTION: the player asked for less motion (no shake, sway, pop-in or attract tour).
 *   - isMobileBrowser(): a phone or tablet browser, iPads included (they report a Mac; render/tier.ts).
 *   - keepAwake(on): takes (or releases) a Screen Wake Lock; browsers drop it when the tab is
 *     hidden, so main.ts takes it again when a world becomes visible.
 *   - enterFullscreen(): touch devices only, inside a user gesture (main.ts startRun).
 *   - buzz(ms): a short vibration on touch devices (Android; iOS has none), off under reduced
 *     motion; main.ts on quakes, volcanoes, a settlement lost and a refused cast.
 *
 * Highlights
 *   - Media queries are guarded, so modules importing this still load headless (scripts/check.ts).
 *   - Wake lock and full screen are best-effort: unsupported browsers (iPhone Safari has no element
 *     full screen) and refusals are ignored.
 *
 * See also: player/input.ts, render/tier.ts, main.ts; CONTRIBUTING.md "11. Input and UI".
 */
const query = (q: string) => typeof matchMedia === "function" && matchMedia(q).matches;

export const isTouch = query("(pointer: coarse)");
export const REDUCED_MOTION = query("(prefers-reduced-motion: reduce)");

export function isMobileBrowser() {
    const ua = navigator.userAgent;
    return /Mobi|Android|iPad|iPhone/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

let lock: WakeLockSentinel | null = null;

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

export function enterFullscreen() {
    if (!isTouch || document.fullscreenElement || !document.documentElement.requestFullscreen) return;
    document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
}

export function buzz(ms: number) {
    // Chrome ignores (and warns about) vibration before the page's first tap.
    if (isTouch && !REDUCED_MOTION && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(ms);
}
