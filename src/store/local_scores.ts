/**
 * Local store — localStorage progress: worlds reached and won, stars, the daily world, the player's
 * difficulty mode and recent losses.
 *
 * Operations
 *   - save: the loaded state, merged over defaults so new fields never break an old save:
 *     { reached, won, seenHelp, stars (best per world), daily (fastest win, s, per date key),
 *       mode (Pilgrim / Chieftain / God-king), losses (losses in a row per world),
 *       name (the last name signed on a high-score table), scores (this device's High scores),
 *       quality (Options' Graphics, read at boot), lefty (Options' joystick side) }.
 *   - recordWin(n, stars): unlocks world n + 1, keeps the best stars, clears that world's losses.
 *   - recordLoss(n): one more loss in a row on world n; returns the count (the adaptive ease
 *     offers itself from the second, ui flow in main.ts).
 *   - recordDaily(key, seconds): keeps the day's fastest win; returns whether it was a new best.
 *   - localQualifies(score) / addLocalScore(name, score, level): the local High scores table
 *     (top LOCAL_MAX; the online Hall of Fame is store/remote_scores.ts).
 *   - totalStars(): the stars of every world won (boons).
 *   - setMode(mode), markHelpSeen(), setName(name), setOption(key, value) (ui/options.ts).
 *
 * Highlights
 *   - Every read and write is try / caught (private mode, quota): progress never crashes play.
 *   - Keep the 'tl-save' format backward-compatible: add fields with defaults, never rename.
 *
 * See also: main.ts (menu, world select, end of a world), core/difficulty.ts (modes, stars).
 */
import type { ScoreRow } from "./remote_scores";
import type { Mode } from "../core/difficulty";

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
    /** The last name signed on a high-score table. */
    name: string;
    /** This device's High scores, best first: the same rows as the online Hall of Fame's. */
    scores: ScoreRow[];
    /** Options: Graphics quality (read once at boot, so a change applies on reload). */
    quality: Quality;
    /** Options: left-handed touch controls (joystick on the right, toolbar on the left). */
    lefty: boolean;
}

/** Options' Graphics choice: auto (render/tier.ts detects it) or a forced tier ("high" is mobile-high on touch screens). */
export type Quality = "auto" | "high" | "mid" | "low" | "very-low";
export const QUALITIES: Quality[] = ["auto", "high", "mid", "low", "very-low"];

/** How many rows the local High scores table keeps. */
export const LOCAL_MAX = 10;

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
        scores: [],
        quality: "auto",
        lefty: false,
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

/** The stars of every world won (they unlock boons, core/difficulty.ts BOONS). */
export const totalStars = () => Object.values(save.stars).reduce((a, b) => a + b, 0);

export function setName(name: string) {
    save.name = name;
    write();
}

/** Whether a score makes this device's High scores table. */
export const localQualifies = (score: number) =>
    score > 0 && (save.scores.length < LOCAL_MAX || score > save.scores[save.scores.length - 1].score);

/**
 * Adds a row to the local table: best first, ties to whoever got there first (like the Hall of
 * Fame), the top LOCAL_MAX kept. Returns the row (the table highlights it), or undefined if it
 * didn't make it.
 */
export function addLocalScore(username: string, score: number, level: string, at = new Date().toISOString()) {
    if (!localQualifies(score)) return undefined;
    const row: ScoreRow = { username, score, level_reached: level, played_at: at };
    save.scores = [...save.scores, row]
        .sort((a, b) => b.score - a.score || a.played_at.localeCompare(b.played_at))
        .slice(0, LOCAL_MAX);
    write();
    return row;
}

/** Sets one of the Options fields and writes the save. */
export function setOption<K extends "quality" | "lefty">(key: K, value: Save[K]) {
    save[key] = value;
    write();
}

export function markHelpSeen() {
    save.seenHelp = true;
    write();
}
