/**
 * Pause — the pause dialog and the end of a world: its title, the score line, the population
 * chart and the buttons.
 *
 * Purpose
 *   Keeps the wording and choices of the pause and end screens out of main.ts, which owns the
 *   flow (pausing, starting runs) and hands it in as hooks.
 *
 * Operations
 *   - fillPause(kind, game, run, hooks): writes #pause for "pause", "won" or "lost": the title
 *     by how the world was won (Game.victory), where you are (pause) or the result and tally
 *     (won / lost: stars and what earned each, the daily world's time, the tutorial), the chart
 *     (ui/hud.ts drawChart), and the buttons: resume / restart, try again (and one band easier
 *     after two losses in a row, core/difficulty.ts), on to the next world, Options, Main menu.
 *   - Run: the run being played (main.ts keeps it).
 *
 * See also: main.ts (showPause, startRun), ui/menu.ts (renderButtons), ui/hud.ts (drawChart).
 */
import type { Game } from "../core/game";
import { difficulty, STAR_LOSSES } from "../core/difficulty";
import { ERAS, PLAYER } from "../core/rules";
import { drawChart } from "./hud";
import type { Course } from "./tutorial";
import { clock, renderButtons, type Action } from "./menu";

/** The run being played: daily world or campaign, eased or not; the day's best and losses after it ends. */
export interface Run {
    daily: boolean;
    ease: boolean;
    /** The tutorial course, on a tutorial run. */
    tutorial?: Course;
    record?: boolean;
    losses?: number;
}
export type PauseKind = "pause" | "won" | "lost";
export interface PauseHooks {
    start(n: number, opts?: { daily?: boolean; ease?: boolean; tutorial?: Course }): void;
    resume(): void;
    options(): void;
    menu(): void;
    /** The furthest world reached (the later tutorials' "Play on"). */
    reached: number;
    /** Today's best time on the daily world. */
    dailyBest: number;
}

/** Titles by how the world ended: [won, lost]. */
const TITLES: Record<Exclude<Game["victory"], "">, [string, string]> = {
    wonder: ["Your Wonder stands", "The Dusk Wonder is complete"],
    stones: ["The stones are yours", "The Dusk tribe holds the stones"],
    raid: ["Your raiders carry the day", "The Dusk raiders carry the day"],
    conquest: ["The land is yours", "Your tribe is no more"],
};

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;

export function fillPause(kind: PauseKind, g: Game, run: Run, hooks: PauseHooks) {
    const [winTitle, loseTitle] = TITLES[g.victory || "conquest"];
    $("#pause-title").textContent = kind === "won" ? winTitle : kind === "lost" ? loseTitle : "Paused";
    $("#pause .p-score").textContent = scoreLine(kind, g, run, hooks.dailyBest);
    renderButtons($("#pause nav"), [
        ...choices(kind, g, run, hooks),
        { label: "Options", action: hooks.options },
        { label: "Main menu", kbd: "Q", action: hooks.menu },
    ]);
    if (kind !== "pause") drawChart(document.querySelector<SVGSVGElement>("#pause .p-chart")!, g.history);
}

function scoreLine(kind: PauseKind, g: Game, run: Run, dailyBest: number) {
    const s = g.tribes[PLAYER].stats;
    if (kind === "pause") {
        const where = run.tutorial
            ? `Tutorial · ${g.world.name}`
            : run.daily
              ? `Daily world · ${g.world.name}`
              : `World ${g.n + 1} · ${g.world.name}`;
        return `${where} · ${Math.round(g.tribes[PLAYER].pop)} people`;
    }
    const tally = `${s.built} built · ${s.conquered} taken · ${s.slain} foes fallen · ${s.miracles} miracles · ${ERAS[g.tribes[PLAYER].era].name} · ${clock(g.time)}`;
    let result = "";
    if (kind === "won" && run.tutorial) result = "Tutorial complete: you know the ways of a god";
    else if (kind === "won" && run.daily)
        result = `Won in ${clock(g.time)} · par ${clock(g.diff.par)}${run.record ? " · today's best!" : ` · today's best ${clock(dailyBest)}`}`;
    else if (kind === "won") {
        // Stars, and what earned (or missed) each one.
        const st = g.stars();
        const fast = g.time <= g.diff.par,
            clean = g.victory === "wonder" || s.lost < STAR_LOSSES;
        result = `${"★".repeat(st)}${"☆".repeat(3 - st)} · score ${g.score()} · won${fast ? " · within par" : ` · par ${clock(g.diff.par)}`}${clean ? (g.victory === "wonder" ? " · by Wonder" : " · few losses") : ` · ${s.lost} settlements lost`}`;
    }
    return [result, tally].filter(Boolean).join(" — ");
}

function choices(kind: PauseKind, g: Game, run: Run, h: PauseHooks): Action[] {
    const again = () => h.start(g.n, { daily: run.daily, tutorial: run.tutorial });
    if (kind === "pause")
        return [
            { label: "Resume", kbd: "Esc", primary: true, action: h.resume },
            { label: "Restart world", kbd: "R", action: () => h.start(g.n, run) },
        ];
    if (kind === "lost") {
        // Adaptive help: after two losses in a row on a world, offer it one band easier (this attempt only).
        const canEase = !run.daily && (run.losses ?? 0) >= 2 && difficulty(g.n, g.shift - 1).band < g.diff.band;
        return [
            { label: "Try again", kbd: "Enter", primary: true, action: again },
            ...(canEase
                ? [{ label: "Try again, one band easier", kbd: "E", action: () => h.start(g.n, { ease: true }) }]
                : []),
        ];
    }
    if (run.tutorial)
        return [
            run.tutorial !== "basic"
                ? { label: "Play on", kbd: "Enter", primary: true, action: () => h.start(h.reached) }
                : { label: "Begin world 1", kbd: "Enter", primary: true, action: () => h.start(0) },
        ];
    if (run.daily) return [{ label: "Play it again", kbd: "Enter", primary: true, action: again }];
    return [{ label: `On to world ${g.n + 2}`, kbd: "Enter", primary: true, action: () => h.start(g.n + 1) }];
}
