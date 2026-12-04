/**
 * Main — composition root: boot, menus and run flow, casting, the frame loop, event routing.
 *
 * Purpose
 *   Wires the pure Game to the View, HUD, menus, input and audio. Owns the flow:
 *   boot → main menu (over a live attract world, two AI gods at war) → run → pause / won / lost → menu.
 *
 * Operations
 *   - drawEmblem(): the splash's animated voxel-island emblem, first thing at load.
 *   - startup(): the boot sequence behind the splash, one STEPS stage at a time (mana gauge):
 *     detect the tier (or explain a missing WebGL2), build the View, the attract world, compile
 *     shaders, wait for fonts (capped at 1.5 s), then the main menu. After mayhem-miner.
 *   - showMenu() / startRun(n, { daily, ease, tutorial }): Continue (furthest world), New game,
 *     Tutorial (world 1 with a calm rival and the step-by-step coach, ui/tutorial.ts), Advanced
 *     tutorial (ADVANCED_N, calm, the coach's second course), Daily world
 *     (today's seed; best time and par), Book of Worlds (stars), How to play, Difficulty
 *     (Pilgrim / Chieftain / God-king: a band down or up), High scores, Hall of fame, Sound.
 *   - highScores() / hallOfFame() / offerScore(g): two top-ten tables of world scores: High scores
 *     on this device (core/save.ts) and the online Hall of Fame (db/scores.ts, schema
 *     tribal_lands). A win that adds stars and makes either asks for a name once and signs each
 *     it made. Without the Supabase settings the Hall of Fame says so and nothing is sent.
 *   - End of a world: a win records stars (or the day's best time) and shows what earned each
 *     star; a loss counts towards the adaptive ease, offered as "Try again, one band easier"
 *     after two losses in a row (that attempt only, never forced).
 *   - castAt(cell, alt): the selected power at a cell (alt: raise ↔ lower, anything else lowers),
 *     with the game's refusal reason shown as a message; the god's hand strikes on success. With
 *     Flatten selected a drag sculpts: castAt on every new cell the drag crosses.
 *   - Planning overlay (O / the overlay button): off → flat land → reach → territory, coloured
 *     from Game.flatMap / influenceMap / territoryMap and refreshed every OVERLAY_S.
 *   - onEvent(e): Game events → sfx, chips, camera shake, messages (eras, wonders, defections,
 *     blessings, banners), war music, win / loss (by conquest or by Wonder).
 *   - Idle (after thrust-force): when nothing animates (paused, game over, a sheet over the menu,
 *     reduced motion, or on touch devices 90 s without input behind the menu) the loop runs SETTLE
 *     seconds more, then stops and suspends audio; wake() (any input, resize, gamepad poll, flow
 *     change) restarts it. On touch devices quiet play (15 s without input) renders at 30 fps.
 *   - frame(): rAF loop — camera motion (pan, turn, tilt, zoom) from held inputs and the view buttons, the hover cursor, the game update, the
 *     HUD, the overview map (4 Hz), view.sync().
 *
 * Highlights
 *   - A hidden tab or lost focus pauses a run and releases held keys.
 *   - window.__game and window.__view expose the live Game and View read-only for browser smoke tests.
 *
 * See also: core/game.ts, render/view.ts, ui/menu.ts, ui/hud.ts, player/input.ts, fx/audio.ts.
 */
import "./styles.css";
import {
    ADJ,
    TEMPLE_HOMES,
    capOf,
    ERAS,
    HERO,
    LEVELS,
    levelFor,
    POWERS,
    WONDER_GOAL,
    SITE_MANA,
    WEATHER,
    WEATHER_NOTE,
    ROLES,
    roleOf,
    type Building,
    powerInfo,
    type Behaviour,
    type GameEvent,
    type Power,
    PLAYER,
} from "./core/rules";
import { Game } from "./core/game";
import { shadeHex, TRIBES } from "./core/palette";
import {
    BOONS,
    boonsFor,
    CHALLENGES,
    GOAL_HOLD,
    GOALS,
    dailyN,
    difficulty,
    MODES,
    STAR_LOSSES,
    todaySeed,
} from "./core/difficulty";
import {
    addLocalScore,
    localQualifies,
    markHelpSeen,
    recordDaily,
    recordLoss,
    recordWin,
    save,
    setMode,
    setName,
    totalStars,
} from "./core/save";
import { NAME_MAX, scoreboard, type ScoreRow } from "./db/scores";
import { DECO_FLORA, DECO_FOOD, DECO_ROCK, DECO_SWAMP, DECO_TREE, N } from "./core/world";
import { isMuted, resumeAudio, setWar, sfx, suspendAudio, toggleMute, unlock } from "./fx/audio";
import { clearInput, HELP, isTouch, pollPads, readCamera, setPadHandler, setupInput } from "./player/input";
import { KINDS } from "./render/characters";
import { animatePreviews } from "./render/preview";
import { detectTier, Governor, TIER_SETTINGS, type TierSettings } from "./render/tier";
import type { FxKind } from "./render/fx";
import { View } from "./render/view";
import { setTerrainDetail, setVoxelDetail, voxelHash } from "./render/voxel";
import { BEHAVIOURS, buildToolbar, drawHud, drawMap, message, setupMap } from "./ui/hud";
import { ADVANCED_N, noteTutorial, startTutorial, stopTutorial, tutorialFrame } from "./ui/tutorial";
import {
    closeSheet,
    esc,
    hideIntro,
    howToBody,
    menuBack,
    menuNav,
    menuSelect,
    renderButtons,
    renderMainMenu,
    sheetOpen,
    showIntro,
    showSheet,
    wireHowTo,
    worldFacts,
    worldSelectBody,
} from "./ui/menu";
import { CLAY, GLOW_AMBER, GLOW_GOLD, GLOW_PALE, WHITE } from "./core/colors";

const PAD_DIRS: Record<string, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const ARROWS: Record<string, [number, number]> = {
    ArrowUp: PAD_DIRS.up,
    ArrowDown: PAD_DIRS.down,
    ArrowLeft: PAD_DIRS.left,
    ArrowRight: PAD_DIRS.right,
};
const PAN_SPEED = 16,
    TURN_SPEED = 1.6,
    TILT_SPEED = 0.9,
    ZOOM_SPEED = 1.4;

let view: View;
let settings: TierSettings;
let governor: Governor;
let owed = 0;
let lastRender = 0;
let attract: Game;
let game: Game | null = null;
let paused = false;
let selected = 0;
let last = performance.now();
let hoverX = -1,
    hoverY = -1;
/** Cell to outline: hovered (mouse), last touched (touch, for a moment), or the centre (keys / pad). */
let cursor = -1;
let cursorUntil = 0;
let useCentre = false;
let mapT = 0;
/** The run being played: daily world or campaign, eased or not; the day's best and losses after it ends. */
let run: { daily: boolean; ease: boolean; tutorial?: boolean; advanced?: boolean; record?: boolean; losses?: number } =
    {
        daily: false,
        ease: false,
    };
/** Today's daily world: one island and name for everyone on a date (core/difficulty.ts). */
const DAILY_SEED = todaySeed();
const DAILY_N = dailyN(DAILY_SEED);
const DAILY_KEY = String(DAILY_SEED);
const DAILY_PAR = difficulty(DAILY_N).par;
const modeInfo = () => MODES.find((m) => m.id === save.mode) ?? MODES[1];
/** Seconds as m:ss. */
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
let clashes = 0;
/** Planning overlay: 0 off, then OVERLAYS[1..3]; refreshed every OVERLAY_S while shown. */
let overlayMode = 0;
/** Game speeds the speed button cycles; game time (par, the daily best) is unaffected. */
const SPEEDS = [1, 2, 3];
let speed = 1;
let overlayT = 0;
/** The last cell a sculpting drag cast on (-1 when not dragging). */
let lastDrag = -1;
const OVERLAYS = ["", "Flat land: greener grows bigger", "Your reach", "Territory"];
/** OVERLAYS index of the reach map (the tutorial shows it to point out your people). */
const OVERLAY_REACH = 2;
const OVERLAY_S = 0.5;

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const body = document.body;

const STEPS = ["Kindling the sun", "Raising the island", "Calling the tribes", "Carving the totems", "Inking the maps"];

/**
 * The splash emblem: an isometric voxel island built cube by cube (styles.css animates each one
 * dropping into place, then the island floats under a turning sun). Drawn first thing, so it
 * plays while the boot steps build the world.
 */
function drawEmblem() {
    // Heights of the 5 × 5 island (0 = sea), and each tier's top / left / right face colours.
    const H = [
        [0, 1, 1, 1, 0],
        [1, 2, 2, 1, 1],
        [1, 2, 3, 2, 1],
        [1, 1, 2, 2, 1],
        [0, 1, 1, 1, 0],
    ];
    const TOP = [0x3a8ad8, 0xe8d590, 0x62b440, 0x8c8478],
        LEFT = [0x2a6ab0, 0xb8a060, 0x3f8a32, 0x6a625c],
        RIGHT = [0x1f5590, 0x9a8450, 0x2f6a28, 0x554e48];
    /** Micro voxels per cube edge: each face is TILES × TILES micro tiles, each its own shade, as in the game. */
    const TILES = 3;
    const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
    // One face: its base colour, then the micro tiles over it, spanned by edges e1, e2 from corner o.
    const face = (c: number, o: [number, number], e1: [number, number], e2: [number, number], seed: number) => {
        const [ax, ay] = [e1[0] / TILES, e1[1] / TILES],
            [bx, by] = [e2[0] / TILES, e2[1] / TILES];
        let f = `<path fill="${hex(c)}" d="M${o[0]} ${o[1]}l${e1[0]} ${e1[1]}l${e2[0]} ${e2[1]}l${-e1[0]} ${-e1[1]}z"/>`;
        for (let i = 0; i < TILES; i++)
            for (let j = 0; j < TILES; j++) {
                const k = 0.9 + 0.18 * voxelHash(seed, i, j);
                const x = +(o[0] + i * ax + j * bx).toFixed(2),
                    y = +(o[1] + i * ay + j * by).toFixed(2);
                f += `<path fill="${hex(shadeHex(c, k))}" d="M${x} ${y}l${+ax.toFixed(2)} ${+ay.toFixed(2)}l${+bx.toFixed(2)} ${+by.toFixed(2)}l${+(-ax).toFixed(2)} ${+(-ay).toFixed(2)}z"/>`;
            }
        return f;
    };
    // Cube half-width, half-height of a top face, and side depth (SVG units); the island's origin.
    const W = 14,
        S = W / 2,
        D = 12,
        OX = 90,
        OY = 104;
    const cubes: [number, number, number, number][] = [];
    for (let gy = 0; gy < 5; gy++)
        for (let gx = 0; gx < 5; gx++) for (let gz = 0; gz <= H[gy][gx]; gz++) cubes.push([gx, gy, gz, H[gy][gx]]);
    // Back to front, bottom to top, so nearer cubes paint over farther ones.
    cubes.sort((a, b) => a[0] + a[1] - (b[0] + b[1]) || a[2] - b[2]);
    let out = "";
    for (const [gx, gy, gz, h] of cubes) {
        const x = OX + (gx - gy) * W,
            y = OY + (gx + gy) * S - gz * D;
        // Sea at the bottom; the summit stone; sand on the shore tier; grass between.
        const k = gz === 0 ? 0 : gz === h ? (h >= 3 ? 3 : h === 1 ? 1 : 2) : gz >= 2 ? 3 : 1;
        const delay = (gx + gy) * 0.07 + gz * 0.22;
        out +=
            `<g class="${gz === 0 ? "w" : "c"}" style="animation-delay:${delay.toFixed(2)}s">` +
            face(TOP[k], [x, y - S], [W, S], [-W, S], gx * 97 + gy * 31 + gz * 7) +
            face(LEFT[k], [x - W, y], [W, S], [0, D], gx * 89 + gy * 37 + gz * 11 + 1) +
            face(RIGHT[k], [x + W, y], [-W, S], [0, D], gx * 83 + gy * 41 + gz * 13 + 2) +
            "</g>";
    }
    // Summit: the totem pole and the tribe's banner, then the beam of light from the sun.
    const tx = OX,
        ty = OY + 4 * S - 3 * D - S;
    out +=
        `<g class="flag" style="animation-delay:1.5s"><rect x="${tx - 1.5}" y="${ty - 26}" width="3" height="26" fill="#7a4e2a"/>` +
        `<rect class="cloth" x="${tx + 1.5}" y="${ty - 26}" width="13" height="8" fill="#2a66d8"/>` +
        `<rect x="${tx + 1.5}" y="${ty - 22}" width="13" height="2" fill="#f4c430"/></g>`;
    const rays = Array.from(
        { length: 12 },
        (_, i) => `<rect x="88" y="-2" width="4" height="12" fill="#ffd25a" transform="rotate(${i * 30} 90 22)"/>`
    ).join("");
    const sun =
        `<g class="sun"><g class="rays">${rays}</g>` +
        `<rect x="78" y="10" width="24" height="24" fill="#ffd25a"/><rect x="82" y="6" width="16" height="32" fill="#ffd25a"/>` +
        `<rect x="74" y="14" width="32" height="16" fill="#ffd25a"/><rect x="82" y="14" width="8" height="8" fill="#fff2b0"/></g>` +
        `<path class="beam" d="M84 34h12l8 ${ty - 60}h-28z" fill="#fff2b0"/>`;
    $(".ls-emblem").innerHTML =
        `<svg viewBox="0 0 180 190" shape-rendering="crispEdges">${sun}<g class="isle">${out}</g></svg>`;
}

async function step(i: number) {
    $(".ls-gauge span").style.width = `${(i / STEPS.length) * 100}%`;
    $(".ls-tip").textContent = i < STEPS.length ? `${STEPS[i]}…` : "Ready";
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}

function bootError(sub: string, tip: string) {
    $(".ls-sub").textContent = sub;
    $(".ls-sub").classList.add("error");
    $(".ls-tip").textContent = tip;
}

async function startup() {
    await step(0);
    const tier = detectTier();
    if (tier === "none")
        return bootError(
            "This game needs WebGL2, which this browser doesn't provide.",
            "Try a current Chrome, Edge, Firefox or Safari."
        );
    document.documentElement.dataset.tier = tier;
    await step(1);
    settings = TIER_SETTINGS[tier];
    // Voxel detail for this device, before any model or terrain is meshed (their geometry is cached).
    setVoxelDetail(settings.sub);
    setTerrainDetail(settings.micro);
    view = new View($("#app"), settings);
    governor = new Governor(() => view.degrade(), settings.maxFps);
    view.onContextLost = () => {
        if (game && !paused && game.phase === "play") showPause("pause");
    };
    setupInput(view.renderer.domElement, handlers);
    await step(2);
    attract = attractGame();
    view.sync(attract, 0, -1, false, true);
    await step(3);
    await view.warmup();
    await step(4);
    await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))]);
    await step(STEPS.length);
    showMenu();
    wake();
}

/** The world behind the menu: two AI gods at war on a random early world. */
function attractGame() {
    const g = new Game(1 + Math.floor(Math.random() * 7), { demo: true });
    g.onEvent = (e) => {
        if (e.id) view.fall(e.id);
    };
    return g;
}

function showMenu() {
    wake();
    game = null;
    paused = false;
    stopTutorial();
    body.classList.remove("playing", "paused");
    $("#pause").classList.remove("open");
    $("#hud").hidden = true;
    hideIntro();
    $("#boot").classList.add("ready");
    $(".ls-best").textContent = save.won ? `Worlds won: ${save.won}` : "";
    renderMainMenu([
        ...(save.reached > 0
            ? [{ label: "Continue", hint: `World ${save.reached + 1}`, action: () => startRun(save.reached) }]
            : []),
        { label: "New game", action: () => (save.seenHelp ? startRun(0) : howTo(() => startRun(0))) },
        {
            label: "Tutorial",
            hint: save.won ? "Step by step" : "New? Start here",
            action: () => startRun(0, { tutorial: true }),
        },
        {
            label: "Advanced tutorial",
            hint: "Weather, stones, boons",
            action: () => startRun(ADVANCED_N, { tutorial: true, advanced: true }),
        },
        {
            label: "Daily world",
            hint:
                save.daily[DAILY_KEY] !== undefined
                    ? `Best ${clock(save.daily[DAILY_KEY])}`
                    : `Par ${clock(DAILY_PAR)}`,
            action: () => startRun(DAILY_N, { daily: true }),
        },
        { label: "Book of Worlds", disabled: save.reached === 0, action: worldSelect },
        {
            label: "High scores",
            hint: save.scores[0] ? `Best ${save.scores[0].score}` : undefined,
            action: () => highScores(),
        },
        { label: "Hall of fame", action: () => hallOfFame() },
        { label: "How to play", action: () => howTo() },
        {
            label: "Difficulty",
            hint: modeInfo().name,
            title: `${modeInfo().name}: ${modeInfo().blurb}`,
            action: () => (setMode(MODES[(MODES.indexOf(modeInfo()) + 1) % MODES.length].id), showMenu()),
        },
        { label: isMuted() ? "Sound: off" : "Sound: on", action: () => (toggleMute(), showMenu()) },
    ]);
}

function worldSelect() {
    const body = document.createElement("div");
    const stars = totalStars();
    // Boons: earned ones plain, the next few dimmed with the stars they need.
    const boons = document.createElement("ul");
    boons.className = "boons";
    for (const b of BOONS) {
        const li = document.createElement("li");
        li.classList.toggle("locked", stars < b.stars);
        li.textContent = `${b.stars} ★ · ${b.name}: ${b.blurb}`;
        boons.append(li);
    }
    const note = document.createElement("p");
    note.className = "cr-note";
    note.textContent = `${stars} ★ earned. Stars unlock boons for every world (not the daily world):`;
    body.append(
        note,
        boons,
        worldSelectBody(save.reached, save.stars, modeInfo().shift, (n) => (closeSheet(), startRun(n)))
    );
    showSheet({
        title: "Book of Worlds",
        body,
        actions: [{ label: "Back", kbd: "Esc", action: closeSheet }],
    });
}

/** The online Hall of Fame. */
const board = scoreboard("tribal_lands");

function scoresBody(rows: ScoreRow[], mine?: ScoreRow, empty = "No gods on the board yet. Be the first.") {
    if (!rows.length) return `<p class="cr-note">${empty}</p>`;
    const li = (r: ScoreRow) =>
        `<li${r === mine ? ` class="mine"` : ""}><span>${esc(r.username)}</span><em>${esc(r.level_reached ?? "")}</em><b>${r.score}</b></li>`;
    return `<ol class="scores">${rows.map(li).join("")}</ol>`;
}

/** A scores sheet; `then` runs on Back (the end-of-world panel gets its focus back). */
function scoresSheet(title: string, body: string, then?: () => void) {
    const back = () => (closeSheet(), then?.());
    showSheet({ title, body, actions: [{ label: "Back", primary: true, kbd: "Esc", action: back }], onBack: back });
}

/** This device's High scores (save.scores); `mine` is highlighted. */
function highScores(then?: () => void, mine?: ScoreRow) {
    const note = `<p class="cr-note">On this device: your best worlds.</p>`;
    scoresSheet("High scores", note + scoresBody(save.scores, mine, "No scores yet. Win a world to set one."), then);
}

/** The online Hall of Fame (board); the row matching `mine` is highlighted. */
async function hallOfFame(then?: () => void, mine?: { username: string; score: number }) {
    const open = (body: string) => scoresSheet("Hall of fame", body, then);
    if (!board.enabled) return open(`<p class="cr-note">The Hall of Fame isn't available in this version.</p>`);
    open(`<p class="cr-note">Loading&hellip;</p>`);
    try {
        const rows = await board.top();
        const hit = mine && rows.find((r) => r.username === mine.username && r.score === mine.score);
        if (sheetOpen()) open(scoresBody(rows, hit));
    } catch (err) {
        console.warn(err);
        if (sheetOpen()) open(`<p class="cr-note">The Hall of Fame can't be reached right now.</p>`);
    }
}

/**
 * After a world won: if its score (Game.score) makes this device's High scores or the online Hall
 * of Fame, one name prompt signs each it qualifies for, then shows the best table it made.
 * Skipping still keeps the row on this device (under the last name used).
 */
async function offerScore(g: Game) {
    const score = g.score();
    const local = localQualifies(score);
    let fame = false;
    if (board.enabled)
        try {
            fame = board.qualifies(score, await board.top());
        } catch (err) {
            console.warn(err);
        }
    if (game !== g || (!local && !fame) || sheetOpen()) return;
    const level = `World ${g.n + 1} · ${g.world.name}`;
    const refocus = () => showPause("won");
    const form = document.createElement("form");
    form.className = "name-form";
    const made =
        fame && local ? "your High scores and the Hall of Fame" : fame ? "the Hall of Fame" : "your High scores";
    form.innerHTML = `<p class="cr-note">A score of ${score} makes ${made}. Sign it, god.</p>
<label for="hs-name">Name</label>
<input id="hs-name" name="name" maxlength="${NAME_MAX}" autocomplete="nickname" spellcheck="false" required />`;
    const input = form.querySelector("input")!;
    input.value = save.name;
    const send = async () => {
        const name = input.value.trim().slice(0, NAME_MAX);
        if (!name) return input.focus();
        setName(name);
        const row = local ? addLocalScore(name, score, level) : undefined;
        if (fame)
            try {
                await board.submit(name, score, level);
            } catch (err) {
                console.warn(err);
            }
        if (!sheetOpen()) return;
        if (fame) hallOfFame(refocus, { username: name, score });
        else highScores(refocus, row);
    };
    const skip = () => {
        if (local) addLocalScore(save.name || "God", score, level);
        closeSheet();
        refocus();
    };
    form.addEventListener("submit", (e) => (e.preventDefault(), send()));
    showSheet({
        title: "New high score",
        body: form,
        actions: [
            { label: "Submit", kbd: "Enter", primary: true, action: send },
            { label: "Skip", kbd: "Esc", action: skip },
        ],
        onBack: skip,
    });
    input.focus({ preventScroll: true });
    input.select();
}

function howTo(then?: () => void) {
    wake();
    let stop = () => {};
    const done = () => {
        stop();
        closeSheet();
        markHelpSeen();
        then?.();
    };
    showSheet({
        title: "How to play",
        body: howToBody(bindings()),
        actions: [{ label: then ? "Begin" : "Back", primary: true, action: done }],
        onBack: done,
    });
    wireHowTo($("#sheet .sheet-body"));
    stop = animatePreviews($("#sheet .sheet-body"));
}

function bindings() {
    return `<dl class="bindings">${HELP.map(([k, a]) => `<dt>${k}</dt><dd>${a}</dd>`).join("")}</dl>`;
}

/**
 * Start world n. daily: the daily world (today's seed, a band 3-6 difficulty). ease: the adaptive
 * one-band ease, offered after two losses in a row (this attempt only).
 */
function startRun(n: number, opts: { daily?: boolean; ease?: boolean; tutorial?: boolean; advanced?: boolean } = {}) {
    wake();
    unlock();
    stopTutorial();
    run = { daily: !!opts.daily, ease: !!opts.ease, tutorial: !!opts.tutorial, advanced: !!opts.advanced };
    // The tutorial: the first world at its gentlest, with a calm rival (no god acting for it).
    const shift = run.tutorial ? MODES[0].shift : modeInfo().shift - (opts.ease ? 1 : 0);
    // Boons from total stars help on campaign worlds only: the daily world and the tutorial stay even.
    const boons = run.daily || run.tutorial ? undefined : boonsFor(totalStars());
    game = new Game(n, { seed: opts.daily ? DAILY_SEED : undefined, shift, calm: run.tutorial, boons });
    game.onEvent = onEvent;
    paused = false;
    selected = 0;
    clashes = 0;
    clearInput();
    $("#boot").classList.remove("ready");
    $("#pause").classList.remove("open");
    $("#hud").hidden = false;
    body.classList.add("playing");
    body.classList.remove("paused");
    view.sync(game, 0, -1, false, false);
    const ch = game.challenge;
    // The tutorial's coach card introduces the world itself.
    if (!run.tutorial)
        showIntro(
            run.tutorial ? "Tutorial" : run.daily ? "Daily world" : `World ${n + 1}`,
            game.world.name,
            [
                worldFacts(n, shift, game.world.biome),
                `${game.persona.name}, who ${game.persona.blurb}`,
                game.goal !== "conquest" && `Goal · ${GOALS[game.goal].name}: ${GOALS[game.goal].blurb}`,
                ch && `Band challenge · ${CHALLENGES[ch].name}: ${CHALLENGES[ch].blurb}`,
                run.daily && `Par ${clock(DAILY_PAR)}`,
                run.ease && "Eased one band",
            ]
                .filter(Boolean)
                .join(" · ")
        );
    if (run.tutorial)
        startTutorial(
            game,
            {
                onFinish: markHelpSeen,
                focus: (c) => view.glideTo(c % N, (c / N) | 0),
                showReach(on) {
                    overlayMode = on ? OVERLAY_REACH : 0;
                    refreshOverlay();
                },
            },
            run.advanced
        );
    if (isTouch) document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {});
}

// ---- Casting -------------------------------------------------------------------------------------

function castAt(cell: number, alt: boolean) {
    const g = game;
    if (!g || paused || g.phase !== "play" || cell < 0) return;
    let p: Power = POWERS[selected].id;
    if (alt) p = p === "lower" ? "raise" : "lower";
    const x = cell % N,
        y = (cell / N) | 0;
    const why = g.castBlock(PLAYER, p, x, y);
    if (why) {
        sfx.deny();
        message(why === "Not enough mana" ? `${powerInfo(p).name} needs ${powerInfo(p).cost} mana` : why, 1400);
        return;
    }
    if (g.cast(PLAYER, p, x, y)) view.strike();
}

/** Overlay tile colours per cell from the game's planning maps (negative red = no tile). */
function overlayColors(g: Game, mode: number) {
    const out = new Float32Array(N * N * 3).fill(-1);
    const set = (i: number, hex: number) => {
        out[i * 3] = ((hex >> 16) & 255) / 255;
        out[i * 3 + 1] = ((hex >> 8) & 255) / 255;
        out[i * 3 + 2] = (hex & 255) / 255;
    };
    if (mode === 1) {
        // Flat land: red (a tent at best) through yellow to green (room for a castle).
        const flat = g.flatMap();
        const ramp = [0xe02a1a, 0xf06a1a, 0xf0b81a, 0x9ad02a, 0x3ac83a, 0x0ab85a];
        flat.forEach((f, i) => f >= 0 && set(i, ramp[levelFor(f)]));
    } else if (mode === OVERLAY_REACH) {
        g.influenceMap(PLAYER).forEach((v, i) => v && set(i, 0xffb81a));
    } else if (mode === 3) {
        g.territoryMap().forEach((t, i) => t >= 0 && set(i, TRIBES[t].primary));
    }
    return out;
}

function refreshOverlay() {
    view.setOverlay(game && overlayMode ? overlayColors(game, overlayMode) : null);
    overlayT = OVERLAY_S;
}

const handlers = {
    cast(x: number, y: number, alt: boolean) {
        useCentre = false;
        const c = view.pick(x, y);
        cursor = c;
        cursorUntil = performance.now() + 900;
        castAt(c, alt);
    },
    castCentre(alt: boolean) {
        useCentre = true;
        castAt(centreCell(), alt);
    },
    hover(x: number, y: number) {
        useCentre = false;
        hoverX = x;
        hoverY = y;
    },
    pan: (dx: number, dy: number) => view.pan(dx, dy),
    turn: (da: number) => view.rotate(da),
    tilt: (da: number) => view.tilt(da),
    zoom: (k: number) => view.zoom(k),
    resetView: () => view.resetView(),
    speed() {
        speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
        const b = document.querySelector<HTMLElement>('#view-ctl [data-view="speed"]')!;
        b.classList.toggle("on", speed > 1);
        b.setAttribute("aria-label", `Game speed: ${speed}×`);
        sfx.uiMove();
        message(`Speed ${speed}×`, 1000);
        noteTutorial("speed");
    },
    overlay() {
        overlayMode = (overlayMode + 1) % OVERLAYS.length;
        refreshOverlay();
        noteTutorial("overlay");
        sfx.uiMove();
        message(overlayMode ? `Overlay · ${OVERLAYS[overlayMode]}` : "Overlay off", 1400);
    },
    dragCasts: () => !!game && !paused && POWERS[selected].id === "flatten",
    drag(x: number, y: number) {
        const c = view.pick(x, y);
        cursor = c;
        cursorUntil = performance.now() + 900;
        view.setFist(true);
        if (c >= 0 && c !== lastDrag) ((lastDrag = c), castAt(c, false));
    },
    dragEnd() {
        lastDrag = -1;
        view.setFist(false);
    },
    power(i: number | "next" | "prev") {
        selected =
            i === "next"
                ? (selected + 1) % POWERS.length
                : i === "prev"
                  ? (selected + POWERS.length - 1) % POWERS.length
                  : i;
        sfx.uiMove();
        if (game)
            message(`${POWERS[selected].name}${POWERS[selected].cost ? ` · ${POWERS[selected].cost} mana` : ""}`, 1000);
    },
    behaviour(b: Behaviour | "next") {
        if (!game) return;
        const order: Behaviour[] = ["settle", "gather", "fight"];
        const next = b === "next" ? order[(order.indexOf(game.tribes[PLAYER].behaviour) + 1) % 3] : b;
        game.setBehaviour(PLAYER, next);
        sfx.uiSelect();
        const m = BEHAVIOURS.find((m) => m.id === next)!;
        message(`${m.name}: ${m.blurb}`, 1600);
    },
};

function centreCell() {
    const r = view.renderer.domElement.getBoundingClientRect();
    return view.pick(r.left + r.width / 2, r.top + r.height / 2);
}

// ---- Events --------------------------------------------------------------------------------------

/** Glowing sparks for casts without a particle preset (terrain casts' clods come from the view itself). */
const POWER_FX: Partial<Record<Power, [number, number, number]>> = {
    totem: [GLOW_GOLD, 24, 2],
    banner: [GLOW_GOLD, 16, 2],
    wonder: [GLOW_AMBER, 60, 4],
    flatten: [CLAY, 6, 1.5],
};
/** Casts with a particle preset (render/fx.ts): eruption, quake dust, spray, bubbles, motes. */
const POWER_PRESET: Partial<Record<Power, FxKind>> = {
    quake: "quake",
    volcano: "volcano",
    flood: "flood",
    swamp: "swamp",
    blessing: "blessing",
};

function onEvent(e: GameEvent) {
    const g = game!;
    const mine = e.tribe === PLAYER;
    if (e.type === "cast") {
        if (mine) noteTutorial(e.power!);
        // The rival terraforms constantly: only its miracles are heard.
        const terraform = ["raise", "lower", "flatten", "totem", "banner"].includes(e.power!);
        if (mine || !terraform) sfx[e.power!]?.();
        const fx = POWER_FX[e.power!],
            preset = POWER_PRESET[e.power!];
        if (preset) view.fx.play(preset, e.x + 0.5, e.y + 0.5);
        else if (fx) view.burst(e.x + 0.5, e.y + 0.5, fx[0], fx[1], fx[2]);
        else if (e.power !== "hero") view.burst(e.x + 0.5, e.y + 0.5, GLOW_PALE, 6, 1.5);
        if (e.power === "hero") {
            // The rival casts it anywhere: the column rises from the new champion.
            const k = g.walkers.filter((w) => w.tribe === e.tribe && w.kind === HERO).sort((a, b) => b.str - a.str)[0];
            if (k) view.fx.play("hero", k.x, k.y);
        }
        if (e.power === "quake") view.shake(0.8);
        if (e.power === "volcano") view.shake(1.2);
        if (!mine && !terraform)
            message(
                `The Dusk god sends ${e.power === "hero" ? "forth a champion" : `a ${powerInfo(e.power!).name.toLowerCase()}`}!`
            );
        if (mine && e.power === "hero") message("A champion rises!");
        if (e.power === "wonder")
            message(mine ? "A Wonder is founded! Gather your people to build it." : "The Dusk tribe begins a Wonder!");
        if (mine && e.power === "blessing") message("A blessing falls on your people.");
        if (e.power === "banner" && mine)
            message(
                g.tribes[PLAYER].banner >= 0 ? "The war banner is planted: fighters rally to it." : "Banner lowered."
            );
        if (overlayMode) refreshOverlay();
        return;
    }
    if (e.type !== "spawn") sfx[e.type]?.();
    const col = TRIBES[e.tribe].primary;
    if (e.type === "build" || e.type === "grow") {
        view.burst(e.x, e.y, mine ? GLOW_GOLD : col, e.type === "grow" ? 18 : 10, 2);
        view.fx.play("build", e.x, e.y);
    }
    // Farming: people leaving a settlement fed by food patches carry the harvest out.
    if (e.type === "spawn" && g.at[Math.floor(e.x) + Math.floor(e.y) * N]?.food) view.fx.play("harvest", e.x, e.y);
    if (e.type === "clash") (view.burst(e.x, e.y, WHITE, 8, 2), clashes++);
    if (e.type === "die" || e.type === "drown" || e.type === "sink") {
        view.burst(e.x, e.y, col, 12, 2);
        if (e.type !== "die") view.fx.play(e.type, e.x, e.y);
        view.fall(e.id!);
    }
    if (e.type === "conquer") {
        view.burst(e.x, e.y, col, 30, 3);
        view.fx.play("rubble", e.x, e.y, col);
        message(mine ? "A settlement taken!" : "The Dusk tribe takes a settlement!");
    }
    if (e.type === "ruin") view.fx.play("rubble", e.x, e.y, col);
    if (e.type === "weather") message(WEATHER_NOTE[WEATHER[g.world.biome].kind], 3200);
    if (e.type === "site") {
        view.burst(e.x, e.y, mine ? GLOW_GOLD : col, 24, 3);
        message(
            mine
                ? `Your people hold a standing stone: +${SITE_MANA} mana a second, and your reach spreads round it`
                : `The ${TRIBES[e.tribe].name} holds a standing stone`,
            2600
        );
    }
    if (e.type === "hold")
        message(
            mine
                ? `You hold every standing stone: keep them ${GOAL_HOLD} s to win`
                : `The ${TRIBES[e.tribe].name} holds every standing stone: take one back within ${GOAL_HOLD} s!`,
            3200
        );
    if (e.type === "taunt") message(`${g.persona.name}: “${e.text}”`, 3200);
    if (e.type === "thaw") message("The ice melts: anyone still on it drowns", 2600);
    if (e.type === "era") {
        view.burst(e.x, e.y, GLOW_GOLD, 50, 4);
        message(`The ${TRIBES[e.tribe].name} enters the ${ERAS[g.tribes[e.tribe].era].name}!`, 2600);
    }
    if (e.type === "donate") view.burst(e.x, e.y, mine ? GLOW_AMBER : col, 8, 2);
    if (e.type === "defect") {
        view.burst(e.x, e.y, GLOW_PALE, 30, 3);
        message(mine ? "A Dusk settlement turns to you, won by your kindness!" : "One of your settlements defects!");
    }
    if (e.type === "wonder") view.fx.play("wonder", e.x, e.y, col);
    if (e.type === "won") {
        sfx.won();
        // A tutorial win (against a calm rival) unlocks nothing; it does count as having learnt.
        if (run.tutorial) (stopTutorial(), markHelpSeen());
        else if (run.daily) run.record = recordDaily(DAILY_KEY, g.time);
        else {
            const before = totalStars();
            recordWin(g.n, g.stars());
            const boon = BOONS.find((b) => before < b.stars && totalStars() >= b.stars);
            if (boon) message(`New boon · ${boon.name}: ${boon.blurb}`, 3600);
            offerScore(g);
        }
        showPause("won");
    }
    if (e.type === "lost") {
        sfx.lost();
        stopTutorial();
        run.losses = run.daily || run.tutorial ? 0 : recordLoss(g.n);
        showPause("lost");
    }
}

// ---- Pause / end ---------------------------------------------------------------------------------

function showPause(kind: "pause" | "won" | "lost") {
    wake();
    const g = game!;
    paused = true;
    body.classList.add("paused");
    clearInput();
    const el = $("#pause");
    el.dataset.kind = kind === "pause" ? "pause" : "over";
    const TITLES: Record<string, [string, string]> = {
        wonder: ["Your Wonder stands", "The Dusk Wonder is complete"],
        stones: ["The stones are yours", "The Dusk tribe holds the stones"],
        raid: ["Your raiders carry the day", "The Dusk raiders carry the day"],
        conquest: ["The land is yours", "Your tribe is no more"],
    };
    const [winTitle, loseTitle] = TITLES[g.victory || "conquest"];
    $("#pause-title").textContent = kind === "won" ? winTitle : kind === "lost" ? loseTitle : "Paused";
    const s = g.tribes[PLAYER].stats;
    const where = run.tutorial
        ? `Tutorial · ${g.world.name}`
        : run.daily
          ? `Daily world · ${g.world.name}`
          : `World ${g.n + 1} · ${g.world.name}`;
    const tally = `${s.built} built · ${s.conquered} taken · ${s.slain} foes fallen · ${s.miracles} miracles · ${ERAS[g.tribes[PLAYER].era].name} · ${clock(g.time)}`;
    let result = "";
    if (kind === "won" && run.tutorial) result = "Tutorial complete: you know the ways of a god";
    else if (kind === "won" && run.daily)
        result = `Won in ${clock(g.time)} · par ${clock(g.diff.par)}${run.record ? " · today's best!" : ` · today's best ${clock(save.daily[DAILY_KEY])}`}`;
    else if (kind === "won") {
        // Stars, and what earned (or missed) each one.
        const st = g.stars();
        const fast = g.time <= g.diff.par,
            clean = g.victory === "wonder" || s.lost < STAR_LOSSES;
        result = `${"★".repeat(st)}${"☆".repeat(3 - st)} · score ${g.score()} · won${fast ? " · within par" : ` · par ${clock(g.diff.par)}`}${clean ? (g.victory === "wonder" ? " · by Wonder" : " · few losses") : ` · ${s.lost} settlements lost`}`;
    }
    $("#pause .p-score").textContent =
        kind === "pause"
            ? `${where} · ${Math.round(g.tribes[PLAYER].pop)} people`
            : [result, tally].filter(Boolean).join(" — ");
    // Adaptive help: after two losses in a row on a world, offer it one band easier (this attempt only).
    const canEase =
        kind === "lost" && !run.daily && (run.losses ?? 0) >= 2 && difficulty(g.n, g.shift - 1).band < g.diff.band;
    const again = () => startRun(g.n, { daily: run.daily, tutorial: run.tutorial, advanced: run.advanced });
    renderButtons($("#pause nav"), [
        ...(kind === "won"
            ? run.tutorial
                ? [
                      run.advanced
                          ? { label: "Play on", kbd: "Enter", primary: true, action: () => startRun(save.reached) }
                          : { label: "Begin world 1", kbd: "Enter", primary: true, action: () => startRun(0) },
                  ]
                : run.daily
                  ? [{ label: "Play it again", kbd: "Enter", primary: true, action: again }]
                  : [{ label: `On to world ${g.n + 2}`, kbd: "Enter", primary: true, action: () => startRun(g.n + 1) }]
            : kind === "lost"
              ? [
                    { label: "Try again", kbd: "Enter", primary: true, action: again },
                    ...(canEase
                        ? [
                              {
                                  label: "Try again, one band easier",
                                  kbd: "E",
                                  action: () => startRun(g.n, { ease: true }),
                              },
                          ]
                        : []),
                ]
              : [
                    { label: "Resume", kbd: "Esc", primary: true, action: resume },
                    { label: "Restart world", kbd: "R", action: () => startRun(g.n, run) },
                ]),
        { label: isMuted() ? "Sound: off" : "Sound: on", kbd: "M", action: () => (toggleMute(), showPause(kind)) },
        { label: "Main menu", kbd: "Q", action: showMenu },
    ]);
    $("#pause .bindings").innerHTML = bindings();
    el.dataset.state = kind;
    el.classList.add("open");
    el.querySelector<HTMLElement>("nav button")?.focus({ preventScroll: true });
}

function resume() {
    wake();
    if (!game || game.phase !== "play") return;
    paused = false;
    body.classList.remove("paused");
    $("#pause").classList.remove("open");
    unlock();
}

function togglePause() {
    if (!game || game.phase !== "play") return;
    if (paused) resume();
    else showPause("pause");
}

// ---- Frame ---------------------------------------------------------------------------------------

/** "Cottage", or for a specialist "Temple (keep)". */
function buildingName(b: Building) {
    const r = roleOf(b);
    const level = LEVELS[b.level].name;
    return r === "home" ? level : `${ROLES.find((x) => x.id === r)!.name} (${level.toLowerCase()})`;
}

function info(g: Game, cell: number) {
    if (cell < 0) return "";
    const w = g.world;
    const b = g.at[cell];
    if (b) {
        // Adjacency, as the rules apply it (core/game.ts neighbours).
        const role = roleOf(b);
        const bonus =
            role === "temple" && b.adj
                ? ` · ${Math.min(TEMPLE_HOMES, b.adj)} homes pray with it`
                : role !== "home" && b.rival
                  ? role === "armoury"
                      ? " · quarrels with a nearby armoury"
                      : ""
                  : role === "home" && b.healed
                    ? " · tended by healers"
                    : b.blessed
                      ? " · blessed"
                      : "";
        return `${TRIBES[b.tribe].name} ${buildingName(b).toLowerCase()} · ${Math.floor(b.pop)} / ${Math.floor(capOf(b))} people${bonus}`;
    }
    const wt = g.wonderAt(cell);
    if (wt >= 0)
        return `${TRIBES[wt].name} Wonder · ${Math.floor((g.tribes[wt].wonder!.progress / WONDER_GOAL) * 100)}% built`;
    const k = g.walkers.find((k) => Math.floor(k.x) + Math.floor(k.y) * N === cell);
    if (k)
        return `${TRIBES[k.tribe].name} ${KINDS[k.kind].name.toLowerCase()} · strength ${Math.ceil(k.str)}${k.kind === HERO ? " · champion" : ""}`;
    if (w.h[cell] <= w.sea) return "Water";
    const d = w.deco[cell];
    const what =
        d === DECO_TREE
            ? "Trees"
            : d === DECO_ROCK
              ? "Boulders"
              : d === DECO_SWAMP
                ? "Swamp"
                : d === DECO_FLORA
                  ? `Undergrowth · level ${w.h[cell]}`
                  : d === DECO_FOOD
                    ? `Food: settlements within ${ADJ} grow faster`
                    : `Land · level ${w.h[cell]}`;
    return g.canBuild(cell) ? `${what} · room to build (${g.flatAround(cell)} flat)` : what;
}

// ---- Frame loop and idle (after thrust-force) -----------------------------------------------------

/** Seconds of frames after activity stops (dialogs finish animating), before the loop sleeps. */
const SETTLE = 1.5;
/** Touch devices: the attract world behind the menu sleeps after this long without input (s). */
const MENU_SLEEP = 90;
/** Touch devices: in play, rendering drops to CALM_FPS after this long without input (s). */
const CALM_AFTER = 15,
    CALM_FPS = 30;
const STILL = matchMedia("(prefers-reduced-motion: reduce)").matches;
let running = false;
let idleFor = 0;
let inputAt = performance.now();

/** Restart the loop if it is asleep, and note input (main.ts calls it on every input and flow change). */
function wake() {
    idleFor = 0;
    inputAt = performance.now();
    if (running || !view) return;
    running = true;
    last = lastRender = performance.now();
    owed = 0;
    governor?.reset();
    if (game && !paused) resumeAudio();
    requestAnimationFrame(frame);
}

function frame(now: number) {
    // Anything to animate? A run in play; else the attract world behind the menu, unless a sheet
    // covers it, motion is reduced, or (touch devices) nobody has touched the screen for a while.
    const quiet = (now - inputAt) / 1000;
    const touring = !game && !sheetOpen() && !STILL && !(isTouch && quiet > MENU_SLEEP);
    const active = (!!game && !paused) || touring;
    idleFor = active ? 0 : idleFor + Math.min(0.1, (now - last) / 1000);
    if (idleFor > SETTLE) {
        running = false;
        suspendAudio();
        return;
    }
    requestAnimationFrame(frame);
    // Frame-rate cap: the tier's, and on touch devices a calmer 30 fps once play has gone quiet
    // (the game ticks at 20 Hz, so nothing is lost; the next touch restores the full rate).
    const cap =
        isTouch && game && !paused && quiet > CALM_AFTER ? Math.min(settings.maxFps || 60, CALM_FPS) : settings.maxFps;
    if (cap) {
        owed += now - lastRender;
        lastRender = now;
        const min = 1000 / cap;
        if (owed < min - 1) return;
        owed = Math.min(owed - min, min);
    }
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    if (game && !paused) governor.frame(now - last);
    last = now;
    if (game && !paused) {
        const c = readCamera();
        view.pan(c.pan[0] * dt * PAN_SPEED * 0.6, c.pan[1] * dt * PAN_SPEED * 0.6);
        view.rotate(c.turn * dt * TURN_SPEED);
        view.tilt(c.tilt * dt * TILT_SPEED);
        view.zoom(Math.exp(c.zoom * dt * ZOOM_SPEED));
        game.update(dt * speed);
        if (useCentre || isTouch) {
            if (useCentre) cursor = centreCell();
            else if (now > cursorUntil) cursor = -1;
        } else cursor = hoverX >= 0 ? view.pick(hoverX, hoverY) : -1;
        const ok = cursor >= 0 && !game.castBlock(PLAYER, POWERS[selected].id, cursor % N, (cursor / N) | 0);
        drawHud(game, selected, info(game, cursor));
        tutorialFrame(game, (i, out) => view.screenOf(i, out));
        overlayT -= dt;
        if (overlayMode && overlayT <= 0) refreshOverlay();
        mapT -= dt;
        if (mapT <= 0) {
            mapT = 0.25;
            const [cx, cy] = view.centre();
            drawMap(game, cx, cy);
        }
        setWar(Math.min(1, clashes / 6) + (game.tribes[PLAYER].behaviour === "fight" ? 0.3 : 0));
        clashes *= Math.exp(-dt * 0.5);
        view.sync(game, dt, cursor, ok, false);
    } else if (game) {
        pollPads();
        view.sync(game, 0, cursor, false, false);
    } else {
        pollPads();
        attract.update(dt * 2);
        if (attract.phase !== "play" || attract.time > 600) attract = attractGame();
        view.sync(attract, dt, -1, false, true);
    }
}

function inMenu() {
    return !game || paused || sheetOpen();
}

function wireEvents() {
    buildToolbar(
        (i) => handlers.power(i),
        (b) => handlers.behaviour(b)
    );
    setupMap((x, y) => view.focus(x, y));
    addEventListener("keydown", (e) => {
        // Typing a name for the high-score board: only Esc is a shortcut.
        if (e.repeat || (e.target instanceof HTMLInputElement && e.code !== "Escape")) return;
        if (e.code === "Escape") {
            if (menuBack()) return;
            if (game && game.phase === "play") togglePause();
            return;
        }
        if (e.code === "KeyM") {
            toggleMute();
            if (game && paused) showPause(($("#pause").dataset.state ?? "pause") as "pause" | "won" | "lost");
            else if (!game) showMenu();
        }
        if (game && paused && e.code === "KeyR" && game.phase === "play") startRun(game.n, run);
        if (game && paused && e.code === "KeyQ") showMenu();
        const arrow = ARROWS[e.code];
        if (inMenu() && arrow) {
            e.preventDefault();
            menuNav(...arrow);
        }
    });
    // Gamepads can't wake a sleeping loop by events, so poll their buttons slowly while idle.
    setInterval(() => !running && pollPads(), 120);
    // Any input or resize wakes the loop (and resets the quiet timers).
    for (const ev of ["keydown", "pointerdown", "pointermove", "wheel", "resize"] as const)
        addEventListener(ev, wake, { passive: true });
    setPadHandler((b) => {
        wake();
        if (b === "pause") return togglePause();
        if (!inMenu()) return;
        if (b in PAD_DIRS) menuNav(...PAD_DIRS[b]);
        else if (b === "select") menuSelect();
        else if (b === "back" && !menuBack() && game && paused) resume();
    });
    $("#t-pause").addEventListener("click", togglePause);
    addEventListener("blur", clearInput);
    document.addEventListener("visibilitychange", () => {
        governor?.reset();
        if (document.hidden && game && !paused && game.phase === "play") showPause("pause");
    });
    $(".ls-controls").textContent = isTouch
        ? "Tap a menu item to begin"
        : HELP.slice(0, 4)
              .map(([k, a]) => `${k}: ${a}`)
              .join("   ·   ");
    Object.defineProperty(window, "__game", { get: () => game });
    Object.defineProperty(window, "__view", { get: () => view });
}

drawEmblem();
wireEvents();
startup().catch((err) => {
    console.error(err);
    bootError(`Couldn't start: ${err?.message ?? err}`, "Try ?tier=low in the address bar.");
});
