/**
 * Session — the run being played: the current Game, how it was started, and the player's live
 * choices (pause, selected power, speed, overlay), with no DOM.
 *
 * Purpose
 *   One owner for the state the screens and the frame loop share, kept apart from the composition
 *   root (app/app.ts) so the HUD, pause dialog and tutorial read the same values it does.
 *
 * Usage
 *   app/app.ts holds one Session: start(n, opts, shift, boons) begins a world (the app works out
 *   the band shift and boons from the save), end() returns to the menu; the toolbar and keys go
 *   through selectPower / nextSpeed / nextBehaviour.
 *
 * Highlights
 *   - Pure state over sim/: no storage, timers or page APIs, so it can be checked headless.
 *   - The daily world (DAILY) is today's seed for everyone; its par comes from sim/difficulty.ts.
 *
 * See also: app/app.ts, sim/game.ts, ui/pause.ts, ui/tutorial.ts.
 */
import { Game } from "../sim/game";
import { dailyN, difficulty, todaySeed, type Boons } from "../sim/difficulty";
import { PLAYER, POWERS, type Behaviour } from "../sim/rules";

/** The tutorial courses (ui/tutorial.ts COURSES holds their steps). */
export type Course = "basic" | "intermediate" | "advanced";

/** How a run was started, and what its end recorded (the day's best, losses in a row). */
export interface Run {
    daily: boolean;
    ease: boolean;
    /** The tutorial course, on a tutorial run. */
    tutorial?: Course;
    record?: boolean;
    losses?: number;
}

/** How to start a world: the daily world, eased one band, or a tutorial course. */
export interface RunOptions {
    daily?: boolean;
    ease?: boolean;
    tutorial?: Course;
}

/** Today's daily world: one island and name for everyone on a date (sim/difficulty.ts). */
export const DAILY = (() => {
    const seed = todaySeed(),
        n = dailyN(seed);
    return { seed, n, key: String(seed), par: difficulty(n).par };
})();

/** Game speeds the speed button cycles; game time (par, the daily best) is unaffected. */
export const SPEEDS = [1, 2, 3];
/** Behaviours in the order "next" (a key or pad button) cycles them. */
const BEHAVIOURS: Behaviour[] = ["settle", "gather", "fight"];
/** Recent battles for a full war level, and the share they fade by a second. */
const WAR_CLASHES = 6,
    WAR_FADE = 0.5;
/** The war level the player's own Fight behaviour adds. */
const WAR_FIGHT = 0.3;

/** The run being played and the player's live choices. */
export class Session {
    game: Game | null = null;
    run: Run = { daily: false, ease: false };
    paused = false;
    /** The toolbar's selected power (POWERS index). */
    selected = 0;
    speed = SPEEDS[0];
    /** Planning overlay: 0 off, then ui/hud.ts OVERLAYS[1 ..]. */
    overlayMode = 0;
    /** Recent battles, fading: the music's war level. */
    clashes = 0;

    /** Start world n: `shift` is the difficulty band offset, `boons` the player's from total stars. */
    start(n: number, opts: RunOptions, shift: number, boons?: Boons) {
        this.run = { daily: !!opts.daily, ease: !!opts.ease, tutorial: opts.tutorial };
        // The tutorial's rival is calm: no god acts for it.
        this.game = new Game(n, { seed: opts.daily ? DAILY.seed : undefined, shift, calm: !!opts.tutorial, boons });
        this.paused = false;
        this.selected = 0;
        this.clashes = 0;
        return this.game;
    }

    /** Back to the menu: no world in hand. */
    end() {
        this.game = null;
        this.paused = false;
    }

    /** A world is in play and not paused. */
    get live() {
        return !!this.game && !this.paused && this.game.phase === "play";
    }

    /** Select power i, or step to the next or previous one; returns the power selected. */
    selectPower(i: number | "next" | "prev") {
        const n = POWERS.length;
        this.selected = i === "next" ? (this.selected + 1) % n : i === "prev" ? (this.selected + n - 1) % n : i;
        return POWERS[this.selected];
    }

    /** Step to the next game speed; returns it. */
    nextSpeed() {
        this.speed = SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length];
        return this.speed;
    }

    /** Set the player's behaviour (or step to the next); returns the one set, or null without a world. */
    nextBehaviour(b: Behaviour | "next") {
        const g = this.game;
        if (!g) return null;
        const now = g.tribes[PLAYER].behaviour;
        const next = b === "next" ? BEHAVIOURS[(BEHAVIOURS.indexOf(now) + 1) % BEHAVIOURS.length] : b;
        g.setBehaviour(PLAYER, next);
        return next;
    }

    /** The music's war level, 0..1, from recent battles and the player's Fight; fades the battles by dt. */
    war(dt: number) {
        const g = this.game;
        const level =
            Math.min(1, this.clashes / WAR_CLASHES) + (g?.tribes[PLAYER].behaviour === "fight" ? WAR_FIGHT : 0);
        this.clashes *= Math.exp(-dt * WAR_FADE);
        return level;
    }
}
