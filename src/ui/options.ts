/**
 * Options — the Options sheet (after clucky-egg): Sound, Graphics quality and, on touch screens,
 * which side the joystick is on.
 *
 * Purpose
 *   Settings that aren't part of starting a world, out of the main menu so it stays short enough
 *   for a portrait phone. Opened from the main menu and the pause dialog.
 *
 * Operations
 *   - options(then, tier): opens the sheet; every press redraws it with the new state, and Back
 *     (or Esc) runs `then`. `tier` is the tier this boot is running, shown beside Auto.
 *   - applyLefty(): mirrors the touch controls from save.lefty (boot and on change).
 *
 * Highlights
 *   - Graphics is read once at boot (render/tier.ts detectTier), so a change offers Reload now.
 *   - Options live in tl-save (store/local_scores.ts); Sound keeps its own tl-muted key (fx/audio.ts).
 *
 * See also: main.ts (menu, pause), store/local_scores.ts, render/tier.ts; CONTRIBUTING.md "11. Input and UI".
 */
import { isMuted, toggleMute } from "../fx/audio";
import { isTouch } from "../player/device";
import { QUALITIES, type Quality, type Tier } from "../render/tier";
import { save, setOption } from "../store/local_scores";
import { closeSheet, showSheet } from "./menu";

const QUALITY_NAME: Record<Quality, string> = {
    auto: "Auto",
    high: "High",
    mid: "Medium",
    low: "Low",
    "very-low": "Very low",
};
const TIER_NAME: Record<Tier, string> = {
    high: "high",
    "mobile-high": "high",
    mid: "medium",
    low: "low",
    "very-low": "very low",
};
/** The quality this page booted with: a different choice needs a reload. */
const BOOT_QUALITY = save.quality;

export function applyLefty() {
    document.body.classList.toggle("lefty", isTouch && save.lefty);
}

export function options(then: () => void, tier: Tier) {
    const done = () => (closeSheet(), then());
    const draw = () => {
        // A redraw keeps focus on the button just pressed (keyboard and gamepad users).
        const buttons = () => [...document.querySelectorAll<HTMLElement>("#sheet .sheet-actions button")];
        const at = buttons().indexOf(document.activeElement as HTMLElement);
        const changed = save.quality !== BOOT_QUALITY;
        const graphics = save.quality === "auto" && !changed ? `Auto (${TIER_NAME[tier]})` : QUALITY_NAME[save.quality];
        showSheet({
            title: "Options",
            body: `<p class="cr-note">Graphics picks a level for this device on Auto, and steps down by itself if play stutters; choose a lower one to start there.</p>`,
            actions: [
                { label: `Sound: ${isMuted() ? "off" : "on"}`, kbd: "M", action: () => (toggleMute(), draw()) },
                {
                    label: `Graphics: ${graphics}${changed ? " (reload to apply)" : ""}`,
                    action: () => (
                        setOption("quality", QUALITIES[(QUALITIES.indexOf(save.quality) + 1) % QUALITIES.length]),
                        draw()
                    ),
                },
                ...(isTouch
                    ? [
                          {
                              label: `Joystick: ${save.lefty ? "right · powers left" : "left · powers right"}`,
                              action: () => (setOption("lefty", !save.lefty), applyLefty(), draw()),
                          },
                      ]
                    : []),
                ...(changed ? [{ label: "Reload now", action: () => location.reload() }] : []),
                { label: "Back", primary: true, kbd: "Esc", action: done },
            ],
            onBack: done,
        });
        if (at >= 0) buttons()[Math.min(at, buttons().length - 1)]?.focus({ preventScroll: true });
    };
    draw();
}
