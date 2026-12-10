/**
 * Input — keyboard, mouse, touch gestures, the nipplejs joystick and gamepads, turned into
 * camera motion and a few commands.
 *
 * Purpose
 *   The game never sees devices. Held inputs (keys, joystick, sticks) become a camera velocity
 *   that main.ts reads each frame; discrete inputs (a tap, a click, a power key) call handlers.
 *
 * Operations
 *   - setupInput(canvas, handlers): listeners.
 *       Mouse: hover moves the cursor; left click casts the selected power, right click casts
 *       its alternative (lower for raise, and back); drag pans; right- (or middle-) drag turns
 *       sideways and tilts up / down; wheel zooms.
 *       Touch: tap casts, long-press casts the alternative; one-finger drag pans (with Flatten
 *       selected it sculpts instead, as does a left-button drag on desktop: dragCasts / drag); two fingers
 *       pinch to zoom, twist to turn, and slide up / down to tilt. The #t-stick joystick pans.
 *       Keys: WASD / arrows pan, Q E turn, R V (or PgUp PgDn) tilt, Z X (or + −) zoom, 0 / Home
 *       resets the view, 1-9 and J K L pick a power (POWERS[].key), O cycles the overlay, Space casts at the screen centre, Shift + Space the
 *       alternative, F G H settle / gather / fight.
 *       Gamepad: left stick pans, right stick turns and tilts, triggers zoom, R3 resets the view,
 *       A casts at the centre, B the alternative, LB / RB cycle powers, X / Y cycle behaviour,
 *       Start pauses.
 *       View buttons (#view-ctl, desktop and touch): hold to turn, tilt or zoom; ⌂ resets.
 *   - readCamera(): this frame's held motion { pan: [x, y], turn, tilt, zoom } (per second).
 *   - pollPads(): edge-detected pad buttons, also used for menus (setPadHandler).
 *   - clearInput(): releases everything (blur, pause).
 *   - HELP: [key, action] rows for this device type.
 *
 * Highlights
 *   - KeyboardEvent.code, so layouts don't matter; mapped keys preventDefault.
 *   - A drag only starts past DRAG_PX, so a slightly shaky tap still casts.
 *
 * See also: main.ts (commands, pause), render/view.ts (camera, pick), index.html (#touch).
 */
import nipplejs from "nipplejs";
import { POWERS } from "../core/rules";

import { isTouch } from "./device";

export interface Handlers {
    /** Cast at a screen point (alt = the selected power's alternative). */
    cast(x: number, y: number, alt: boolean): void;
    /** Cast at the screen centre (keyboard / pad). */
    castCentre(alt: boolean): void;
    hover(x: number, y: number): void;
    pan(dx: number, dy: number): void;
    turn(da: number): void;
    /** Tilt the view: + looks more from above, − more across the land. */
    tilt(da: number): void;
    zoom(k: number): void;
    resetView(): void;
    /** Follow the next of your walkers with the camera (champions first). */
    follow(): void;
    power(i: number | "next" | "prev"): void;
    /** Cycle the planning overlay. */
    overlay(): void;
    /** Cycle the game speed (main.ts SPEEDS). */
    speed(): void;
    /** Does a drag cast the selected power along its path (the Flatten brush) instead of panning? */
    dragCasts(): boolean;
    /** A sculpting drag passed over a screen point; dragEnd() when it lifts. */
    drag(x: number, y: number): void;
    dragEnd(): void;
    behaviour(b: "settle" | "gather" | "fight" | "next"): void;
}

const DRAG_PX = 10;
const LONG_PRESS_MS = 450;
const held = new Set<string>();
const stick = { x: 0, y: 0 };
const pad = { x: 0, y: 0, turn: 0, tilt: 0, zoom: 0 };
/** On-screen view buttons held down (#view-ctl [data-view]): left, right, up, down, in, out. */
const viewHeld = new Set<string>();

const KEY_HELP = [
    ["Click", "Use the selected power (right click: lower / raise)"],
    ["Drag · WASD · arrows", "Look around the land"],
    ["Right-drag · Q E", "Turn the view (right-drag up / down tilts)"],
    ["R V · PgUp PgDn", "Tilt the view"],
    ["0 · Home", "Reset the view"],
    ["C", "Follow your walkers in turn (champions first)"],
    ["Wheel · Z X", "Zoom"],
    ["1 - 9 · J K L", "Pick a power"],
    ["Drag (Flatten)", "Sculpt: flatten the land along the drag"],
    ["O", "Planning overlay: flat land · reach · territory"],
    ["T", "Game speed: 1× · 2× · 3×"],
    ["F G H", "Settle · Gather · Fight"],
    ["Space", "Use the power at the centre"],
    ["Esc · M", "Pause · Sound"],
];
const TOUCH_HELP = [
    ["Tap", "Use the selected power"],
    ["Swipe (Flatten)", "Sculpt: flatten the land along your finger"],
    ["Overlay button", "Flat land · reach · territory"],
    ["» button", "Game speed: 1× · 2× · 3×"],
    ["Long-press", "Lower (or raise) instead"],
    ["Drag · stick", "Look around the land"],
    ["Pinch · twist", "Zoom · turn the view"],
    ["Two-finger slide", "Tilt the view (up: from above)"],
    ["View buttons", "Turn, tilt, zoom · follow a walker · ⌂ resets"],
    ["Toolbar", "Powers and behaviours"],
    ["❚❚", "Pause"],
];
export const HELP = isTouch ? TOUCH_HELP : KEY_HELP;

export type PadButton = "pause" | "up" | "down" | "left" | "right" | "select" | "back";
const padPrev = new Map<number, boolean[]>();
let onPadButton: (b: PadButton) => void = () => {};
let h: Handlers;
export function setPadHandler(fn: typeof onPadButton) {
    onPadButton = fn;
}

const PAN_KEYS: Record<string, [number, number]> = {
    KeyW: [0, 1],
    ArrowUp: [0, 1],
    KeyS: [0, -1],
    ArrowDown: [0, -1],
    KeyA: [-1, 0],
    ArrowLeft: [-1, 0],
    KeyD: [1, 0],
    ArrowRight: [1, 0],
};
const OTHER_KEYS = new Set([
    "KeyQ",
    "KeyE",
    "KeyR",
    "KeyV",
    "PageUp",
    "PageDown",
    "KeyZ",
    "KeyX",
    "Equal",
    "Minus",
    "NumpadAdd",
    "NumpadSubtract",
]);

const playing = () => document.body.classList.contains("playing") && !document.body.classList.contains("paused");

export function setupInput(canvas: HTMLElement, handlers: Handlers) {
    h = handlers;
    addEventListener("keydown", (e) => {
        if (!playing()) return;
        if (PAN_KEYS[e.code] || OTHER_KEYS.has(e.code)) {
            held.add(e.code);
            e.preventDefault();
        }
        if (e.repeat) return;
        // Power keys: each power's key (core/rules.ts POWERS: 1-9, then J K L).
        const key = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1] ?? /^Key([A-Z])$/.exec(e.code)?.[1];
        const pi = key ? POWERS.findIndex((p) => p.key === key) : -1;
        if (pi >= 0) h.power(pi);
        if (e.code === "KeyO") h.overlay();
        if (e.code === "KeyT") h.speed();
        if (e.code === "KeyC") h.follow();
        if (e.code === "Space") (e.preventDefault(), h.castCentre(e.shiftKey));
        if (e.code === "KeyF") h.behaviour("settle");
        if (e.code === "KeyG") h.behaviour("gather");
        if (e.code === "KeyH") h.behaviour("fight");
        if (e.code === "Digit0" || e.code === "Numpad0" || e.code === "Home") h.resetView();
    });
    addEventListener("keyup", (e) => held.delete(e.code));

    // Pointers: one = tap / drag, two = pinch and twist.
    const pts = new Map<number, { x: number; y: number; sx: number; sy: number; button: number }>();
    let moved = false,
        sculpting = false,
        pinch = 0,
        angle = 0,
        longTimer = 0,
        longFired = false;
    const two = () => {
        const [a, b] = [...pts.values()];
        return {
            d: Math.hypot(a.x - b.x, a.y - b.y),
            a: Math.atan2(b.y - a.y, b.x - a.x),
            mx: (a.x + b.x) / 2,
            my: (a.y + b.y) / 2,
        };
    };
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("pointerdown", (e) => {
        canvas.setPointerCapture(e.pointerId);
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, button: e.button });
        clearTimeout(longTimer);
        if (pts.size === 1) {
            moved = longFired = false;
            if (e.pointerType === "touch")
                longTimer = window.setTimeout(() => {
                    if (moved || pts.size !== 1) return;
                    longFired = true;
                    navigator.vibrate?.(25);
                    h.cast(e.clientX, e.clientY, true);
                }, LONG_PRESS_MS);
        } else if (pts.size === 2) {
            moved = true;
            if (sculpting) ((sculpting = false), h.dragEnd());
            const t = two();
            pinch = t.d;
            angle = t.a;
        }
    });
    canvas.addEventListener("pointermove", (e) => {
        if (e.pointerType === "mouse") h.hover(e.clientX, e.clientY);
        const p = pts.get(e.pointerId);
        if (!p) return;
        const dx = e.clientX - p.x,
            dy = e.clientY - p.y;
        if (pts.size === 2) {
            const before = two();
            p.x = e.clientX;
            p.y = e.clientY;
            const t = two();
            if (pinch > 0) h.zoom(pinch / Math.max(20, t.d));
            h.turn(t.a - angle);
            // Both fingers sliding: sideways pans, up / down tilts (as in map apps).
            h.pan(-(t.mx - before.mx) * 0.05, 0);
            h.tilt((t.my - before.my) * 0.006);
            pinch = t.d;
            angle = t.a;
            return;
        }
        p.x = e.clientX;
        p.y = e.clientY;
        if (!moved && Math.hypot(p.x - p.sx, p.y - p.sy) > DRAG_PX)
            ((moved = true), (sculpting = p.button === 0 && h.dragCasts()));
        if (!moved) return;
        if (sculpting) return h.drag(e.clientX, e.clientY);
        if (p.button === 2 || p.button === 1) (h.turn(-dx * 0.008), h.tilt(dy * 0.006));
        else h.pan(-dx * 0.05, dy * 0.05);
    });
    const up = (e: PointerEvent) => {
        const p = pts.get(e.pointerId);
        if (!p) return;
        pts.delete(e.pointerId);
        clearTimeout(longTimer);
        if (sculpting) ((sculpting = false), h.dragEnd());
        if (!moved && !longFired && pts.size === 0 && e.type === "pointerup")
            h.cast(e.clientX, e.clientY, p.button === 2 || e.shiftKey);
        if (pts.size < 2) pinch = 0;
    };
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", (e) => (e.preventDefault(), h.zoom(Math.exp(e.deltaY * 0.0012))), {
        passive: false,
    });
    setupStick(document.querySelector<HTMLElement>("#t-stick")!);
    setupViewButtons();
}

/**
 * The on-screen view buttons: holding one turns, tilts or zooms continuously (readCamera); a
 * keyboard press (click with no pointer) takes one step; ⌂ resets the view.
 */
function setupViewButtons() {
    for (const b of document.querySelectorAll<HTMLButtonElement>("#view-ctl [data-view]")) {
        const v = b.dataset.view!;
        const release = () => (viewHeld.delete(v), b.classList.remove("on"));
        const toggle = v === "reset" || v === "overlay" || v === "speed" || v === "follow";
        b.addEventListener("pointerdown", (e) => {
            e.preventDefault();
            if (toggle) return;
            b.setPointerCapture(e.pointerId);
            viewHeld.add(v);
            b.classList.add("on");
        });
        b.addEventListener("pointerup", release);
        b.addEventListener("pointercancel", release);
        b.addEventListener("lostpointercapture", release);
        b.addEventListener("click", (e) => {
            if (v === "reset") return h.resetView();
            if (v === "overlay") return h.overlay();
            if (v === "speed") return h.speed();
            if (v === "follow") return h.follow();
            if (e.detail !== 0) return; // pointer clicks were handled as holds
            if (v === "left" || v === "right") h.turn(v === "left" ? 0.4 : -0.4);
            else if (v === "up" || v === "down") h.tilt(v === "up" ? 0.15 : -0.15);
            else h.zoom(v === "in" ? 0.85 : 1.18);
        });
    }
}

/** The joystick fills #t-stick; rebuilt whenever the zone resizes (shown, rotated). */
function setupStick(zone: HTMLElement) {
    let pad: ReturnType<typeof nipplejs.create> | undefined;
    new ResizeObserver(() => {
        pad?.destroy();
        pad = undefined;
        stick.x = stick.y = 0;
        if (!zone.clientHeight) return;
        pad = nipplejs.create({
            zone,
            mode: "static",
            position: { left: "50%", top: "50%" },
            size: zone.clientHeight,
            color: { front: "var(--gold)", back: "color-mix(in srgb, var(--ink) 35%, transparent)" },
        });
        pad.on("move", (e) => {
            const { x, y } = e.data.vector;
            const f = Math.min(1, e.data.force);
            stick.x = x * f;
            stick.y = y * f;
        });
        pad.on("end", () => (stick.x = stick.y = 0));
    }).observe(zone);
}

export function clearInput() {
    held.clear();
    viewHeld.clear();
    stick.x = stick.y = 0;
}

/** Edge-detected gamepad buttons, and the sticks into `pad`. */
export function pollPads() {
    pad.x = pad.y = pad.turn = pad.tilt = pad.zoom = 0;
    for (const gp of navigator.getGamepads?.() ?? []) {
        if (!gp) continue;
        const b = gp.buttons.map((x) => x.pressed || x.value > 0.5);
        const ax = (i: number) => (Math.abs(gp.axes[i] ?? 0) > 0.15 ? gp.axes[i] : 0);
        b[20] = ax(1) < -0.6;
        b[21] = ax(1) > 0.6;
        b[22] = ax(0) < -0.6;
        b[23] = ax(0) > 0.6;
        const prev = padPrev.get(gp.index) ?? [];
        const edge = (i: number) => b[i] && !prev[i];
        if (edge(9)) onPadButton("pause");
        if (edge(12) || edge(20)) onPadButton("up");
        if (edge(13) || edge(21)) onPadButton("down");
        if (edge(14) || edge(22)) onPadButton("left");
        if (edge(15) || edge(23)) onPadButton("right");
        if (edge(0)) onPadButton("select");
        if (edge(1)) onPadButton("back");
        padPrev.set(gp.index, b);
        if (!playing() || !h) continue;
        if (edge(0)) h.castCentre(false);
        if (edge(1)) h.castCentre(true);
        if (edge(4)) h.power("prev");
        if (edge(11)) h.resetView();
        if (edge(5)) h.power("next");
        if (edge(2) || edge(3)) h.behaviour("next");
        pad.x += ax(0);
        pad.y -= ax(1);
        pad.turn += ax(2);
        pad.tilt -= ax(3);
        // Triggers zoom: right in, left out.
        pad.zoom += (gp.buttons[6]?.value ?? 0) - (gp.buttons[7]?.value ?? 0);
    }
}

/** Held camera motion this frame, per second: pan in ground units, turn in radians, zoom as a log rate. */
export function readCamera() {
    pollPads();
    let px = stick.x + pad.x,
        py = stick.y + pad.y;
    for (const k of held) {
        const d = PAN_KEYS[k];
        if (d) ((px += d[0]), (py += d[1]));
    }
    const on = (...keys: string[]) => (keys.some((k) => held.has(k) || viewHeld.has(k)) ? 1 : 0);
    const turn = on("KeyQ", "left") - on("KeyE", "right") - pad.turn;
    const tilt = on("KeyR", "PageUp", "up") - on("KeyV", "PageDown", "down") + pad.tilt;
    const zoom = on("KeyX", "Minus", "NumpadSubtract", "out") - on("KeyZ", "Equal", "NumpadAdd", "in") + pad.zoom;
    const len = Math.hypot(px, py);
    if (len > 1) ((px /= len), (py /= len));
    return { pan: [px, py] as [number, number], turn, tilt, zoom };
}
