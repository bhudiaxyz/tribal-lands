/**
 * Main — composition root: boot, menus and run flow, casting, the frame loop, event routing.
 *
 * Purpose
 *   Wires the pure Game to the View, HUD, menus, input and audio. Owns the flow:
 *   boot → main menu (over a live attract world, two AI gods at war) → run → pause / won / lost → menu.
 *
 * Operations
 *   - drawEmblem (ui/emblem.ts): the splash's animated voxel-island emblem, first thing at load.
 *   - startup(): the boot sequence behind the splash, one STEPS stage at a time (mana gauge):
 *     detect the tier (or explain a missing WebGL2), build the View, the attract world, compile
 *     shaders, wait for fonts (capped at 1.5 s), then the main menu. After mayhem-miner.
 *   - showMenu() / startRun(n, { daily, ease, tutorial }): Continue (furthest world), New game,
 *     Tutorial (world 1 with a calm rival and the step-by-step coach, ui/tutorial.ts), Advanced
 *     tutorial (ADVANCED_N, calm, the coach's second course), Daily world
 *     (today's seed; best time and par), Book of Worlds (stars), How to play, Difficulty
 *     (Pilgrim / Chieftain / God-king: a band down or up), High scores, Hall of fame, Options (ui/options.ts).
 *   - highScores() / hallOfFame() / offerScore(g) (ui/scores.ts): two top-ten tables of world scores: High scores
 *     on this device (store/local_scores.ts) and the online Hall of Fame (store/remote_scores.ts, schema
 *     tribal_lands). A won world whose score makes either asks for a name once and signs each
 *     it made. Without the Supabase settings the Hall of Fame says so and nothing is sent.
 *   - End of a world: a win records stars (or the day's best time) and shows what earned each
 *     star; a loss counts towards the adaptive ease, offered as "Try again, one band easier"
 *     after two losses in a row (that attempt only, never forced).
 *   - castAt(cell, alt): the selected power at a cell (alt: raise ↔ lower, anything else lowers),
 *     with the game's refusal reason shown as a message; the god's hand strikes on success. With
 *     Flatten selected a drag sculpts: castAt on every new cell the drag crosses.
 *   - Planning overlay (O / the overlay button): off → flat land → reach → territory, coloured
 *     by ui/hud.ts overlayColors and refreshed every OVERLAY_S; the hover line is hud.ts cellInfo.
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
    ERAS,
    HERO,
    POWERS,
    SITE_MANA,
    WEATHER,
    WEATHER_NOTE,
    powerInfo,
    type Behaviour,
    type GameEvent,
    type Power,
    PLAYER,
} from "./core/rules";
import { Game } from "./core/game";
import { TRIBES } from "./core/palette";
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
import { markHelpSeen, recordDaily, recordLoss, recordWin, save, setMode, totalStars } from "./store/local_scores";
import { N } from "./core/world";
import { resumeAudio, setWar, sfx, suspendAudio, toggleMute, unlock } from "./fx/audio";
import { enterFullscreen, isTouch, keepAwake, REDUCED_MOTION } from "./player/device";
import { clearInput, HELP, pollPads, readCamera, setPadHandler, setupInput } from "./player/input";
import { animatePreviews } from "./render/preview";
import {
    detectTier,
    frameStep,
    Governor,
    QUALITY_KEY,
    type Tier,
    TIER_SETTINGS,
    type TierSettings,
} from "./render/tier";
import { applyLefty, options } from "./ui/options";
import type { FxKind } from "./render/fx";
import { View } from "./render/view";
import { setTerrainDetail, setVoxelDetail } from "./render/voxel";
import {
    BEHAVIOURS,
    buildToolbar,
    castRadius,
    cellInfo,
    mapAlert,
    drawChart,
    drawHud,
    drawMap,
    message,
    OVERLAY_REACH,
    overlayColors,
    OVERLAYS,
    setupMap,
} from "./ui/hud";
import { drawEmblem } from "./ui/emblem";
import { hallOfFame, highScores, offerScore } from "./ui/scores";
import { ADVANCED_N, noteTutorial, startTutorial, stopTutorial, tutorialFrame } from "./ui/tutorial";
import {
    clock,
    closeSheet,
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
/** The tier this boot runs (Options shows it beside Auto). */
let tier: Tier = "low";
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
let clashes = 0;
/** Planning overlay: 0 off, then OVERLAYS[1..3]; refreshed every OVERLAY_S while shown. */
let overlayMode = 0;
/** Game speeds the speed button cycles; game time (par, the daily best) is unaffected. */
const SPEEDS = [1, 2, 3];
let speed = 1;
let overlayT = 0;
/** The last cell a sculpting drag cast on (-1 when not dragging). */
let lastDrag = -1;
const OVERLAY_S = 0.5;

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const body = document.body;

const STEPS = ["Kindling the sun", "Raising the island", "Calling the tribes", "Carving the totems", "Inking the maps"];

async function step(i: number) {
    $(".ls-gauge span").style.width = `${(i / STEPS.length) * 100}%`;
    $(".ls-tip").textContent = i < STEPS.length ? `${STEPS[i]}…` : "Ready";
    // Two frames, so the gauge paints before the next heavy step; a hidden tab gets no frames.
    await new Promise((r) => (document.hidden ? setTimeout(r) : requestAnimationFrame(() => requestAnimationFrame(r))));
}

function bootError(sub: string, tip: string) {
    $(".ls-sub").textContent = sub;
    $(".ls-sub").classList.add("error");
    $(".ls-tip").textContent = tip;
}

async function startup() {
    await step(0);
    const detected = detectTier(save.quality);
    if (detected === "none")
        return bootError(
            "This game needs WebGL2, which this browser doesn't provide.",
            "Try a current Chrome, Edge, Firefox or Safari."
        );
    tier = detected;
    document.documentElement.dataset.tier = tier;
    await step(1);
    settings = TIER_SETTINGS[tier];
    // Voxel detail for this device, before any model or terrain is meshed (their geometry is cached).
    setVoxelDetail(settings.sub);
    setTerrainDetail(settings.micro);
    view = new View($("#app"), settings);
    // Start where the Governor left this device last time, one step short so it can recover.
    const key = QUALITY_KEY + tier;
    let shed = Math.max(0, (Number(localStorage.getItem(key)) || 0) - 1);
    for (let i = 0; i < shed && view.degrade(); i++);
    governor = new Governor(() => {
        if (!view.degrade()) return false;
        localStorage.setItem(key, String(++shed));
        return true;
    }, settings.maxFps);
    view.daylight.onThunder = () => sfx.thunder();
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
    void keepAwake(false);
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
        { label: "Options", action: () => options(showMenu, tier) },
    ]);
}

function worldSelect() {
    showSheet({
        title: "Book of Worlds",
        body: worldSelectBody(
            save.reached,
            save.stars,
            totalStars(),
            modeInfo().shift,
            (n) => (closeSheet(), startRun(n))
        ),
        actions: [{ label: "Back", kbd: "Esc", action: closeSheet }],
    });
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
                focus: (c) => view.cam.glideTo(c % N, (c / N) | 0),
                showReach(on) {
                    overlayMode = on ? OVERLAY_REACH : 0;
                    refreshOverlay();
                },
            },
            run.advanced
        );
    enterFullscreen();
    // Touch play is intermittent: keep the phone from dimming and locking mid-world.
    void keepAwake(true);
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
    pan: (dx: number, dy: number) => view.cam.pan(dx, dy),
    turn: (da: number) => view.cam.rotate(da),
    tilt: (da: number) => view.cam.tilt(da),
    zoom: (k: number) => view.cam.zoom(k),
    resetView: () => view.cam.resetView(),
    follow() {
        if (!game) return;
        const hero = (k: { kind: number }) => (k.kind === HERO ? 1 : 0);
        const mine = game.walkers.filter((k) => k.tribe === PLAYER).sort((a, b) => hero(b) - hero(a) || b.str - a.str);
        const next = mine[(mine.findIndex((k) => k.id === view.cam.followed) + 1) % Math.max(1, mine.length)];
        if (!next || !view.cam.follow(next.id)) return message("No walkers to follow yet", 1200);
        sfx.uiMove();
        message(
            next.kind === HERO ? "Following your champion" : `Following a walker · strength ${Math.round(next.str)}`,
            1400
        );
        noteTutorial("follow");
    },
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
        if (e.power === "quake") view.quakeAt(e.x, e.y);
        if (e.power === "volcano") view.hotAt(e.x, e.y);
        // Miracles show the area they hit; the rival's also ring the map.
        if (!terraform && e.power !== "hero" && e.power !== "wonder") {
            view.impact(e.x, e.y, castRadius(e.power!), TRIBES[e.tribe].primary);
            if (!mine && castRadius(e.power!) > 0)
                mapAlert(e.x + 0.5, e.y + 0.5, `Dusk ${powerInfo(e.power!).name.toLowerCase()}`);
        }
        if (e.power === "hero") {
            // The rival casts it anywhere: the column rises from the new champion.
            const k = g.walkers.filter((w) => w.tribe === e.tribe && w.kind === HERO).sort((a, b) => b.str - a.str)[0];
            if (k) view.fx.play("hero", k.x, k.y);
        }
        if (e.power === "quake") view.cam.shake(0.8);
        if (e.power === "volcano") view.cam.shake(1.2);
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
        if (e.type === "grow") (view.scaffold(e.x, e.y), mine && view.impact(e.x, e.y, 1, GLOW_GOLD));
        view.fx.play("build", e.x, e.y);
    }
    // Farming: people leaving a settlement fed by food patches carry the harvest out.
    if (e.type === "spawn" && g.at[Math.floor(e.x) + Math.floor(e.y) * N]?.food) view.fx.play("harvest", e.x, e.y);
    if (e.type === "clash") (view.burst(e.x, e.y, WHITE, 8, 2), clashes++, mapAlert(e.x, e.y, "Battle"));
    if (e.type === "die" || e.type === "drown" || e.type === "sink") {
        view.burst(e.x, e.y, col, 12, 2);
        if (e.type !== "die") view.fx.play(e.type, e.x, e.y);
        view.fall(e.id!);
    }
    if (e.type === "conquer") {
        view.burst(e.x, e.y, col, 30, 3);
        view.fx.play("rubble", e.x, e.y, col);
        message(mine ? "A settlement taken!" : "The Dusk tribe takes a settlement!");
        if (!mine) mapAlert(e.x, e.y, "Settlement lost");
    }
    // The rival's intent: a warning (and a ring on the map) when it gathers or marches.
    if (e.type === "behave" && !mine && g.tribes[e.tribe].behaviour !== "settle") {
        const fight = g.tribes[e.tribe].behaviour === "fight";
        message(
            fight ? `${g.persona.name} sends the Dusk tribe to war!` : `${g.persona.name} gathers the Dusk warriors…`,
            2600
        );
        mapAlert(e.x, e.y, fight ? "The Dusk tribe marches" : "The Dusk tribe gathers");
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
            offerScore(
                g,
                () => game === g,
                () => showPause("won")
            );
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
        { label: "Options", action: () => options(() => showPause(kind), tier) },
        { label: "Main menu", kbd: "Q", action: showMenu },
    ]);
    $("#pause .bindings").innerHTML = bindings();
    if (kind !== "pause") drawChart(document.querySelector<SVGSVGElement>("#pause .p-chart")!, g.history);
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

// ---- Frame loop and idle (after thrust-force) -----------------------------------------------------

/** Seconds of frames after activity stops (dialogs finish animating), before the loop sleeps. */
const SETTLE = 1.5;
/** Touch devices: the attract world behind the menu sleeps after this long without input (s). */
const MENU_SLEEP = 90;
/** Touch devices: in play, rendering drops to CALM_FPS after this long without input (s). */
const CALM_AFTER = 15,
    CALM_FPS = 30;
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
    const touring = !game && !sheetOpen() && !REDUCED_MOTION && !(isTouch && quiet > MENU_SLEEP);
    // A world just ended: run on until its last particles land.
    const active = (!!game && !paused) || touring || (!!game && game.phase !== "play" && view.settling);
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
    const dt = frameStep(now - last);
    if (game && !paused) governor.frame(now - last);
    last = now;
    if (game && !paused) {
        const c = readCamera();
        view.cam.pan(c.pan[0] * dt * PAN_SPEED * 0.6, c.pan[1] * dt * PAN_SPEED * 0.6);
        view.cam.rotate(c.turn * dt * TURN_SPEED);
        view.cam.tilt(c.tilt * dt * TILT_SPEED);
        view.cam.zoom(Math.exp(c.zoom * dt * ZOOM_SPEED));
        game.update(dt * speed);
        if (useCentre || isTouch) {
            if (useCentre) cursor = centreCell();
            else if (now > cursorUntil) cursor = -1;
        } else cursor = hoverX >= 0 ? view.pick(hoverX, hoverY) : -1;
        const ok = cursor >= 0 && !game.castBlock(PLAYER, POWERS[selected].id, cursor % N, (cursor / N) | 0);
        drawHud(game, selected, cellInfo(game, cursor));
        tutorialFrame(game, (i, out) => view.screenOf(i, out));
        overlayT -= dt;
        if (overlayMode && overlayT <= 0) refreshOverlay();
        mapT -= dt;
        if (mapT <= 0) {
            mapT = 0.25;
            const [cx, cy] = view.cam.centre();
            drawMap(game, cx, cy);
        }
        setWar(Math.min(1, clashes / 6) + (game.tribes[PLAYER].behaviour === "fight" ? 0.3 : 0));
        clashes *= Math.exp(-dt * 0.5);
        view.castArea(castRadius(POWERS[selected].id));
        view.sync(game, dt, cursor, ok, false);
    } else if (game) {
        pollPads();
        view.sync(game, game.phase === "play" ? 0 : dt, cursor, false, false);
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
    setupMap((x, y) => view.cam.focus(x, y));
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
    // Audio starts on the first press (a user gesture), its own task rather than part of a world build.
    for (const ev of ["pointerup", "keydown"] as const) addEventListener(ev, unlock, { once: true, passive: true });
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
        // Browsers drop the wake lock with the tab: take it back for the world in hand.
        if (!document.hidden && game) void keepAwake(true);
    });
    $(".ls-controls").textContent = isTouch
        ? "Tap a menu item to begin"
        : HELP.slice(0, 4)
              .map(([k, a]) => `${k}: ${a}`)
              .join("   ·   ");
    Object.defineProperty(window, "__game", { get: () => game });
    Object.defineProperty(window, "__view", { get: () => view });
}

drawEmblem($(".ls-emblem"));
applyLefty();
wireEvents();
startup().catch((err) => {
    console.error(err);
    bootError(`Couldn't start: ${err?.message ?? err}`, "Try ?tier=low in the address bar.");
});
