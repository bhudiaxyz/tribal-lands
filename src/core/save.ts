/**
 * Save — localStorage progress: the furthest world reached and whether How to play was seen.
 *
 * Operations
 *   - save: the loaded state { reached, won, seenHelp }, merged over defaults so new fields never
 *     break an old save.
 *   - record(n, won): raises reached (to n + 1 after a win) and the win count; writes only on change.
 *   - markHelpSeen(): first-run How to play is shown once.
 *
 * Highlights
 *   - Every read and write is try / caught (private mode, quota): progress never crashes play.
 *   - Keep the 'tl-save' format backward-compatible.
 *
 * See also: main.ts (menu, world select).
 */
const KEY = "tl-save";

export interface Save {
    /** Furthest world unlocked (0-based). */
    reached: number;
    won: number;
    seenHelp: boolean;
}

export const save: Save = load();

function load(): Save {
    const base: Save = { reached: 0, won: 0, seenHelp: false };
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

export function recordWin(n: number) {
    save.won++;
    save.reached = Math.max(save.reached, n + 1);
    write();
}

export function markHelpSeen() {
    save.seenHelp = true;
    write();
}
