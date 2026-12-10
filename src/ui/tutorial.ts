/**
 * Tutorial — a guided first world, step by step: a coach card says what to do, the button to
 * press glows, and a marker bobs over the place in the world to do it.
 *
 * Purpose
 *   Shows a newcomer the whole loop by doing it: look around, shape land, flatten for bigger
 *   homes, read the overlay, grow, bless, gather, fight, win. The intermediate course practises
 *   the bigger miracles; the advanced one explains what later worlds add. Each step ends when the
 *   player has done it (or on Next for the ones that just explain), so nobody reads ahead of the game.
 *
 * Operations
 *   - COURSES: the three tutorials (the main menu's Tutorials sub-menu), each on its own world with
 *     a calm rival (core/game.ts opts.calm). Basic: world 1, the whole loop. Intermediate: found
 *     and build a Wonder, strike with wrath, a Champion, ages, weather. Advanced (a standing-stones
 *     world): game speed, holy sites, fog, world goals, the rival's character and its miracles by
 *     band, the score and boons.
 *   - startTutorial(game, hooks, course): opens the card at step 1. hooks: onFinish, focus(cell)
 *     (the camera glides to each step's place), showReach(on) (step 1 paints your people's land).
 *   - noteTutorial(what): main.ts reports the player's casts (by power id) and "overlay".
 *   - tutorialFrame(game, screenOf): once a frame in play: advances when the step is done,
 *     moves the marker over the step's cell (screenOf: render/view.ts), refreshes the highlight.
 *   - stopTutorial(): closes it (menu, a new run, the end of the world).
 *
 * Highlights
 *   - Device-aware wording (tap / click, swipe / drag) from player/device.ts isTouch; the card sits
 *     clear of each layout's toolbar, view buttons and joystick (styles.css #coach).
 *   - The step's control (when it has one) glows with a bobbing arrow on it until the step is
 *     done; steps that only explain highlight nothing.
 *   - Targets are the live toolbar buttons (hud.ts data-power / data-behave, #view-ctl
 *     data-view), scrolled into view if the toolbar overflows. Numbers in the text come from
 *     the rules (powerInfo, BLESS_GROW), never retyped.
 *   - Step checks run every CHECK_EVERY frames; the marker moves every frame (one transform write).
 *
 * See also: main.ts (tutorial runs), ui/hud.ts (toolbar), index.html (#coach), styles.css.
 */
import { BAND_NAMES, BOONS, GOALS, RIVAL_UNLOCKS } from "../core/difficulty";
import type { Game } from "../core/game";
import {
    BLESS_GROW,
    ERAS,
    FOG_R,
    PLAYER,
    POWERS,
    powerInfo,
    RIVAL,
    SITE_MANA,
    SITE_R,
    SITE_REACH,
    WEATHER_NOTE,
    type PowerInfo,
} from "../core/rules";
import { N, xOf, yOf } from "../core/world";
import { isTouch } from "../player/device";

type Tally = Record<string, number>;

interface Step {
    title: string;
    text: string | ((g: Game) => string);
    /** Selector of the controls to highlight. */
    target?: string;
    /** The cell to point at, or -1; the camera glides there when the step opens. */
    mark?: (g: Game) => number;
    /** What the marker points at. */
    label?: string;
    /** Show the planning overlay's reach (where your people are) during this step. */
    reach?: boolean;
    /** Done (advance)? Steps without it wait for Next. */
    done?: (g: Game, t: Tally) => boolean;
}

const tap = isTouch ? "tap" : "click";
const mine = (g: Game) => g.buildings.filter((b) => b.tribe === PLAYER);
/** The player's people: a settlement, else a walker, else the totem. */
function home(g: Game) {
    const b = mine(g)[0];
    if (b) return b.i;
    const w = g.walkers.find((w) => w.tribe === PLAYER);
    return w ? Math.floor(w.x) + Math.floor(w.y) * N : g.tribes[PLAYER].totem;
}
/** The player's smallest settlement: the one flattening helps most. */
function smallest(g: Game) {
    const bs = mine(g);
    return bs.length ? bs.reduce((a, b) => (b.level < a.level ? b : a)).i : home(g);
}
/** The Dusk settlement nearest the player's people; before they have one, a walker, or their start. */
function enemy(g: Game) {
    const h = home(g);
    const hx = xOf(h),
        hy = yOf(h);
    let best = -1,
        bd = Infinity;
    const near = (x: number, y: number) => {
        const d = Math.hypot(x - hx, y - hy);
        if (d < bd) ((bd = d), (best = Math.floor(x) + Math.floor(y) * N));
    };
    for (const b of g.buildings) if (b.tribe === RIVAL) near(b.x, b.y);
    if (best < 0) for (const w of g.walkers) if (w.tribe === RIVAL) near(w.x, w.y);
    return best >= 0 ? best : g.world.starts[RIVAL];
}

/** The holy site nearest the player's people. */
function site(g: Game) {
    const h = home(g);
    const d = (s: number) => Math.hypot(xOf(s) - xOf(h), yOf(s) - yOf(h));
    return g.world.sites.length ? g.world.sites.reduce((a, b) => (d(b) < d(a) ? b : a)) : -1;
}

// ---- Basic --------------------------------------------------------------------------------------

/** Settlements the "Grow" step asks for; shaping casts the first steps ask for. */
const GROW_TO = 4,
    SHAPES = 3,
    FLATTENS = 2;

const BASIC: Step[] = [
    {
        title: "Your people",
        text: `These are your people, the Dawn tribe, in blue: the gold patch is the land around them. They wander the island and build wherever the land is flat. You don't command them: you are their god, and you shape the world for them.`,
        mark: home,
        label: "Your people",
        reach: true,
    },
    {
        title: "Look around",
        text: isTouch
            ? "Drag to move over the land, pinch to zoom and twist two fingers to turn. Slide two fingers up or down to tilt. The view buttons do the same; ⌂ puts the view back."
            : "Drag, or use WASD or the arrows, to move over the land. The wheel zooms; Q and E (or right-drag) turn the view, and R and V (or right-drag up and down) tilt it. The view buttons do the same; ⌂ puts the view back.",
        target: "#view-ctl",
    },
    {
        title: "Shape the land",
        text: `Pick Raise land, then ${tap} the ground near your people: each ${tap} lifts it one step and the slopes follow. (${isTouch ? "Long-press" : "Right-click"} to lower instead.) Shape it ${SHAPES} times.`,
        target: '[data-power="raise"]',
        mark: home,
        label: "Here",
        done: (_, t) => (t.raise ?? 0) + (t.lower ?? 0) >= SHAPES,
    },
    {
        title: "Flat land, bigger homes",
        text: `A settlement grows with the flat, free land around it, from tent to castle. Pick Flatten and ${tap} (or ${isTouch ? "swipe" : "drag"}) beside your settlement to level the ground.`,
        target: '[data-power="flatten"]',
        mark: smallest,
        label: "Flatten beside it",
        done: (_, t) => (t.flatten ?? 0) >= FLATTENS,
    },
    {
        title: "See where to build",
        text: `The overlay shows the land as your people see it: green has room for a big settlement, red only for a tent. Press it again for your reach and your territory, and once more to turn it off.`,
        target: '[data-view="overlay"]',
        done: (_, t) => (t.overlay ?? 0) >= 1,
    },
    {
        title: "Grow your tribe",
        text: `More people make more mana (the blue bar), and mana pays for miracles. Keep making flat land until you have ${GROW_TO} settlements.`,
        target: ".h-mana",
        mark: smallest,
        done: (g) => mine(g).length >= GROW_TO,
    },
    {
        title: "Bless them",
        text: `When you have ${powerInfo("blessing").cost} mana, pick Blessing and ${tap} among your settlements: they grow ${BLESS_GROW}× as fast for a while.`,
        target: '[data-power="blessing"]',
        mark: home,
        label: "Bless here",
        done: (_, t) => (t.blessing ?? 0) >= 1,
    },
    {
        title: "Gather",
        text: `Plant your Totem near your people, then choose Gather: your walkers march to it and join into stronger ones.`,
        target: '[data-power="totem"], [data-behave="gather"]',
        mark: home,
        done: (g) => g.tribes[PLAYER].behaviour === "gather",
    },
    {
        title: "To war",
        text: `There lives the Dusk tribe. Plant a War banner near them if you like, then choose Fight: your walkers march out to take their settlements.`,
        target: '[data-power="banner"], [data-behave="fight"]',
        mark: enemy,
        label: "The Dusk tribe",
        done: (g) => g.tribes[PLAYER].behaviour === "fight",
    },
    {
        title: "Win the world",
        text: `Take every Dusk settlement to win (a Wonder wins too: the intermediate tutorial shows how). Switch back to Settle now and then so new fighters keep coming. That's all you need: the land is yours to shape.`,
        target: '[data-behave="settle"]',
        mark: enemy,
    },
];

// ---- Intermediate -------------------------------------------------------------------------------

/** The destructive miracles (the Champion has a step of its own). */
const STRIKES = POWERS.filter((p) => p.wrath && p.id !== "hero");
/** Casts of any of these powers so far. */
const casts = (t: Tally, ps: readonly PowerInfo[]) => ps.reduce((n, p) => n + (t[p.id] ?? 0), 0);

const INTERMEDIATE: Step[] = [
    {
        title: "Found a Wonder",
        text: `A finished Wonder wins the world. When you have ${powerInfo("wonder").cost} mana, Flatten a patch near your people, clear of their homes, then pick Wonder and ${tap} its middle: it needs level, empty 3 × 3 ground.`,
        target: '[data-power="wonder"]',
        mark: home,
        label: "Near here",
        done: (g) => !!g.tribes[PLAYER].wonder,
    },
    {
        title: "Build it",
        text: `Choose Gather: your walkers carry their strength to the Wonder and build it. The tribe panel shows how far it has come. Enemy walkers storm it, and shaping the land under it ruins it.`,
        target: '[data-behave="gather"]',
        mark: (g) => g.tribes[PLAYER].wonder?.i ?? -1,
        label: "Your Wonder",
        done: (g) => g.tribes[PLAYER].behaviour === "gather",
    },
    {
        title: "Miracles of wrath",
        text: `${STRIKES.map((p) => `${p.name} (${p.cost} mana)`).join(", ")}: costly miracles to strike the Dusk tribe. They hit whoever stands in their way, your own people too. Cast one on the Dusk tribe.`,
        target: STRIKES.map((p) => `[data-power="${p.id}"]`).join(", "),
        mark: enemy,
        label: "The Dusk tribe",
        done: (_, t) => casts(t, STRIKES) >= 1,
    },
    {
        title: "A champion",
        text: `For ${powerInfo("hero").cost} mana, Champion turns your strongest walker into a champion who seeks out battle. The ${isTouch ? "walker button" : "C key"} follows your walkers, champions first.`,
        target: '[data-power="hero"]',
        done: (_, t) => (t.hero ?? 0) >= 1,
    },
    {
        title: "Ages",
        text: `A tribe moves on an age when its people reach ${ERAS.slice(1)
            .map((e) => `${e.pop} (${e.name})`)
            .join(" and ")}: its homes change and its walkers leave stronger. The tribe panel shows your age.`,
        target: "#h-era",
    },
    {
        title: "Read the weather",
        text: `Every island has its own weather, and it matters. ${Object.values(WEATHER_NOTE).join(". ")}. A message tells you when it turns. Now finish your Wonder, or take the Dusk settlements.`,
    },
];

// ---- Advanced -----------------------------------------------------------------------------------

/** When the rival starts casting its bigger miracles, by band. */
const RIVAL_TOOLS = Object.entries(RIVAL_UNLOCKS)
    .map(
        ([p, band]) =>
            `${powerInfo(p as keyof typeof RIVAL_UNLOCKS).name.toLowerCase()} from ${BAND_NAMES[band - 1]} worlds`
    )
    .join(", ");

const ADVANCED: Step[] = [
    {
        title: "Take your time, or don't",
        text: `The » button${isTouch ? "" : " (or T)"} speeds the game up to 2× and 3×, and back. Your time against par still counts in game time. Try it.`,
        target: '[data-view="speed"]',
        done: (_, t) => (t.speed ?? 0) >= 1,
    },
    {
        title: "The standing stones",
        text: `Some islands have holy sites. A tribe holds one while it alone has a settlement within ${SITE_R} cells: it adds ${SITE_MANA} mana a second and reach ${SITE_REACH} round it. Flatten near this one and settle beside it.`,
        target: '[data-power="flatten"]',
        mark: site,
        label: "Standing stones",
        done: (g) => g.siteOwner.includes(PLAYER),
    },
    {
        title: "Into the fog",
        text: `From the second band of worlds, cloud covers the land your people haven't explored, and the rival with it. Settlements and walkers clear it for ${FOG_R} cells round them; send walkers out to find the Dusk tribe.`,
    },
    {
        title: "Other ways to win",
        text: (g) =>
            `Conquest and a Wonder always win. Some worlds add a goal of their own, shown on the world's card: ${GOALS.stones.blurb} ${GOALS.raid.blurb} This world: ${GOALS[g.goal].name}.`,
        mark: site,
    },
    {
        title: "Know your rival",
        text: (g) =>
            `Each rival god has a character, named on the world's card: this one is ${g.persona.name}, who ${g.persona.blurb}. They taunt you as they act; play to their weakness, and expect bigger miracles on harder worlds: ${RIVAL_TOOLS}. Their miracles and marches, battles and any settlement you lose are listed under the map: ${tap} one to look there.`,
        mark: enemy,
        label: "The Dusk tribe",
    },
    {
        title: "Score and stars",
        text: `A win scores points for the win itself, for speed against par, for few settlements lost, for a Wonder and for each age, more on harder bands. Stars are for the win, par, and few losses (or a Wonder). Good scores join the High scores and the Hall of fame.`,
    },
    {
        title: "Boons",
        text: `Stars add up across worlds and unlock boons for every world after (not the daily world): ${BOONS.map((b) => `${b.stars} ★ ${b.name.toLowerCase()}`).join(", ")}. The Book of Worlds lists them. Now win this world your way.`,
    },
];

// ---- Courses ------------------------------------------------------------------------------------

export type Course = "basic" | "intermediate" | "advanced";
/** The tutorials: menu label and hint, world (0-based) and steps. */
export const COURSES: Record<Course, { label: string; hint: string; n: number; steps: Step[] }> = {
    basic: { label: "Basic", hint: "The whole loop", n: 0, steps: BASIC },
    intermediate: { label: "Intermediate", hint: "Wonders and wrath", n: 1, steps: INTERMEDIATE },
    // The first world with standing stones to hold (core/difficulty.ts goalFor).
    advanced: { label: "Advanced", hint: "Later worlds", n: 3, steps: ADVANCED },
};

// ---- The coach ----------------------------------------------------------------------------------

const $ = (id: string) => document.getElementById(id)!;
let STEPS = BASIC;
let step = -1;
let tally: Tally = {};
/** What the tutorial asks of main.ts: the end, the camera, the reach overlay. */
export interface TutorialHooks {
    onFinish(): void;
    focus(cell: number): void;
    showReach(on: boolean): void;
}
let hooks: TutorialHooks | null = null;
let game: Game | null = null;
let lit: HTMLElement[] = [];
let markShown = false;
const at = { x: 0, y: 0 };
/** Step checks and the marker's cell refresh every few frames (they filter the game's lists). */
const CHECK_EVERY = 8;
let frames = 0;
let cell = -1;

export const tutorialActive = () => step >= 0;

export function startTutorial(g: Game, h: TutorialHooks, course: Course) {
    STEPS = COURSES[course].steps;
    hooks = h;
    game = g;
    tally = {};
    $("coach-next").onclick = () => next();
    $("coach-end").onclick = () => end();
    show(0);
}

function end() {
    const h = hooks;
    stopTutorial();
    h?.onFinish();
}

export function noteTutorial(what: string) {
    if (step >= 0) tally[what] = (tally[what] ?? 0) + 1;
}

export function stopTutorial() {
    if (step >= 0 && STEPS[step].reach) hooks?.showReach(false);
    hooks = null;
    game = null;
    step = -1;
    light(null);
    $("coach").hidden = true;
    $("coach-mark").hidden = true;
    markShown = false;
}

function next() {
    if (step + 1 < STEPS.length) show(step + 1);
    else end();
}

function show(i: number) {
    if (step >= 0 && STEPS[step].reach && !STEPS[i].reach) hooks?.showReach(false);
    step = i;
    frames = 0;
    const s = STEPS[i];
    $("coach").hidden = false;
    $("coach-step").textContent = `Step ${i + 1} of ${STEPS.length}`;
    $("coach-title").textContent = s.title;
    $("coach-text").textContent = typeof s.text === "string" ? s.text : game ? s.text(game) : "";
    $("coach-dots").style.setProperty("--done", String((i + 1) / STEPS.length));
    // Explaining steps wait for Next; doing steps can be skipped.
    $("coach-next").textContent = i === STEPS.length - 1 ? "Finish" : s.done ? "Skip" : "Next";
    $("coach-next").classList.toggle("quiet", !!s.done);
    $("coach-mark").dataset.label = s.label ?? "";
    light(s.target ?? null);
    if (s.reach) hooks?.showReach(true);
    // Bring the place into view, so nobody has to hunt for it.
    const c = game && s.mark ? s.mark(game) : -1;
    if (c >= 0) hooks?.focus(c);
}

function light(sel: string | null) {
    for (const el of lit) el.classList.remove("coach-hl");
    lit = sel ? [...document.querySelectorAll<HTMLElement>(sel)] : [];
    for (const el of lit) el.classList.add("coach-hl");
    lit[0]?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function tutorialFrame(g: Game, screenOf: (i: number, out: { x: number; y: number }) => boolean) {
    if (step < 0) return;
    const s = STEPS[step];
    if (frames++ % CHECK_EVERY === 0) {
        if (s.done?.(g, tally)) return next();
        cell = s.mark ? s.mark(g) : -1;
    }
    const on = cell >= 0 && screenOf(cell, at);
    if (on !== markShown) (($("coach-mark").hidden = !on), (markShown = on));
    if (on) $("coach-mark").style.transform = `translate(${at.x.toFixed(0)}px, ${at.y.toFixed(0)}px)`;
}
