/**
 * Save — localStorage progress: worlds reached and won, stars, the daily world, the player's
 * difficulty mode and recent losses.
 *
 * Operations
 *   - save: the loaded state, merged over defaults so new fields never break an old save:
 *     { reached, won, seenHelp, stars (best per world), daily (fastest win, s, per date key),
 *       mode (Pilgrim / Chieftain / God-king), losses (losses in a row per world),
 *       name (the last name signed on the online board, db/scores.ts) }.
 *   - recordWin(n, stars): unlocks world n + 1, keeps the best stars, clears that world's losses.
 *   - recordLoss(n): one more loss in a row on world n; returns the count (the adaptive ease
 *     offers itself from the second, ui flow in main.ts).
 *   - recordDaily(key, seconds): keeps the day's fastest win; returns whether it was a new best.
 *   - totalStars(): the stars of every world won (the online board's score).
 *   - setMode(mode), markHelpSeen(), setName(name).
 *
 * Highlights
 *   - Every read and write is try / caught (private mode, quota): progress never crashes play.
 *   - Keep the 'tl-save' format backward-compatible: add fields with defaults, never rename.
 *
 * See also: main.ts (menu, world select, end of a world), core/difficulty.ts (modes, stars).
 */
import type { Mode } from "./difficulty";

const KEY = "tl-save";

export interface Save {
    /** Furthest world unlocked (0-based). */
    reached: number;
    won: number;
    seenHelp: boolean;
    /** Best stars (1-3) per world won. */
    stars: Record<number, number>;
    /** Fastest daily-world win in seconds, per date key (yyyymmdd). */
    daily: Record<string, number>;
    mode: Mode;
    /** Losses in a row per world (cleared by a win). */
    losses: Record<number, number>;
    /** The last name signed on the online high-score board. */
    name: string;
}

export const save: Save = load();

function load(): Save {
    const base: Save = {
        reached: 0,
        won: 0,
        seenHelp: false,
        stars: {},
        daily: {},
        mode: "chieftain",
        losses: {},
        name: "",
    };
    try {
        return { ...base, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
    } catch {
        return base;
    }
}

function write() {
    try {
        localStorage.setItem(KEY, JSON.stringify(save));
    } catch {
        /* private mode or quota: play on */
    }
}

export function recordWin(n: number, stars: number) {
    save.won++;
    save.reached = Math.max(save.reached, n + 1);
    save.stars[n] = Math.max(save.stars[n] ?? 0, stars);
    delete save.losses[n];
    write();
}

export function recordLoss(n: number) {
    save.losses[n] = (save.losses[n] ?? 0) + 1;
    write();
    return save.losses[n];
}

export function recordDaily(key: string, seconds: number) {
    const best = save.daily[key];
    if (best !== undefined && best <= seconds) return false;
    save.daily[key] = Math.round(seconds);
    write();
    return true;
}

export function setMode(mode: Mode) {
    save.mode = mode;
    write();
}

export const totalStars = () => Object.values(save.stars).reduce((a, b) => a + b, 0);

export function setName(name: string) {
    save.name = name;
    write();
}

export function markHelpSeen() {
    save.seenHelp = true;
    write();
}
