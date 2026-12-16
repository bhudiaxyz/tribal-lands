/**
 * Main — composition root: boot, menus and run flow, casting, the frame loop, event routing.
 *
 * Purpose
 *   Wires the pure Game to the View, HUD, menus, input and audio. Owns the flow:
 *   boot → main menu (over a live attract world, two AI gods at war) → run → pause / won / lost → menu.
 *
 * Highlights
 *   - A hidden tab or lost focus pauses a run and releases held keys.
 *   - window.__game and window.__view expose the live Game and View read-only for browser smoke tests.
 *
 * See also: sim/game.ts, render/view.ts, ui/menu.ts, ui/hud.ts, app/input.ts, components/audio.ts.
 */
import { HERO, POWERS, powerInfo, type Behaviour, type GameEvent, type Power, PLAYER } from "../sim/rules";
import { Game } from "../sim/game";
import { DAILY, Session, type Course, type RunOptions } from "../state/session";
import { boonsFor, CHALLENGES, GOALS, MODES } from "../sim/difficulty";
import { markHelpSeen, save, setMode, totalStars } from "../store/local_scores";
import { xOf, yOf } from "../sim/world";
import { resumeAudio, setWar, sfx, suspendAudio, toggleMute, unlock } from "../components/audio";
import { buzz, enterFullscreen, isTouch, keepAwake, REDUCED_MOTION, type Tier } from "../components/device";
import { BUZZ, routeEvents } from "./events";
import { clearInput, HELP, pollPads, readCamera, setPadHandler, setupInput } from "./input";
import { animatePreviews } from "../render/preview";
import { detectTier, frameStep, Governor, QUALITY_KEY, TIER_SETTINGS, type TierSettings } from "../render/tier";
import { applyLefty, options } from "../ui/options";
import { View } from "../render/view";
import { setTerrainDetail, setVoxelDetail } from "../render/voxel";
import {
    BEHAVIOURS,
    buildToolbar,
    castRadius,
    cellInfo,
    drawHud,
    drawMap,
    message,
    OVERLAY_REACH,
    overlayColors,
    OVERLAYS,
    setupMap,
} from "../ui/hud";
import { drawEmblem } from "../ui/emblem";
import { fillPause, type PauseKind } from "../ui/pause";
import { hallOfFame, highScores } from "../ui/scores";
import { COURSES, noteTutorial, startTutorial, stopTutorial, tutorialFrame } from "../ui/tutorial";
import {
    closeSheet,
    hideIntro,
    menuBack,
    menuNav,
    menuSelect,
    renderMainMenu,
    sheetOpen,
    showIntro,
    showSheet,
} from "../components/menu";
import { $, clock } from "../components/dom";
import { howToBody, wireHowTo, worldFacts, worldSelectBody } from "../ui/pages";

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
/** The main menu shows the Tutorials sub-menu (Esc / back returns to the main menu). */
let inTutorials = false;
let last = performance.now();
let hoverX = -1,
    hoverY = -1;
/** Cell to outline: hovered (mouse), last touched (touch, for a moment), or the centre (keys / pad). */
let cursor = -1;
let cursorUntil = 0;
let useCentre = false;
let mapT = 0;
const modeInfo = () => MODES.find((m) => m.id === save.mode) ?? MODES[1];
/** The run being played and the player's live choices (state/session.ts). */
const session = new Session();
/** Routes the session's game events (app/events.ts), once the view exists. */
let onEvent: (e: GameEvent) => void = () => {};
let overlayT = 0;
/** The last cell a sculpting drag cast on (-1 when not dragging). */
let lastDrag = -1;
const OVERLAY_S = 0.5;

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
        if (session.game && !session.paused && session.game.phase === "play") showPause("pause");
    };
    onEvent = routeEvents(view, session, { refreshOverlay, showPause });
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
    inTutorials = false;
    void keepAwake(false);
    session.end();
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
        { label: "Tutorials", hint: save.won ? "Step by step" : "New? Start here", action: showTutorials },
        {
            label: "Daily world",
            hint:
                save.daily[DAILY.key] !== undefined
                    ? `Best ${clock(save.daily[DAILY.key])}`
                    : `Par ${clock(DAILY.par)}`,
            action: () => startRun(DAILY.n, { daily: true }),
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

/** The Tutorials sub-menu, in the main menu's place; Esc or Back returns. */
function showTutorials() {
    inTutorials = true;
    renderMainMenu([
        ...(Object.keys(COURSES) as Course[]).map((c) => ({
            label: COURSES[c].label,
            hint: COURSES[c].hint,
            action: () => startRun(COURSES[c].n, { tutorial: c }),
        })),
        { label: "Back", action: showMenu },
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
function startRun(n: number, opts: RunOptions = {}) {
    wake();
    unlock();
    stopTutorial();
    // The tutorial: the first world at its gentlest.
    const shift = opts.tutorial ? MODES[0].shift : modeInfo().shift - (opts.ease ? 1 : 0);
    // Boons from total stars help on campaign worlds only: the daily world and the tutorial stay even.
    const boons = opts.daily || opts.tutorial ? undefined : boonsFor(totalStars());
    const g = session.start(n, opts, shift, boons);
    g.onEvent = onEvent;
    clearInput();
    $("#boot").classList.remove("ready");
    $("#pause").classList.remove("open");
    $("#hud").hidden = false;
    body.classList.add("playing");
    body.classList.remove("paused");
    view.sync(g, 0, -1, false, false);
    const ch = g.challenge;
    // The tutorial's coach card introduces the world itself.
    if (!opts.tutorial)
        showIntro(
            opts.tutorial ? "Tutorial" : opts.daily ? "Daily world" : `World ${n + 1}`,
            g.world.name,
            [
                worldFacts(n, shift, g.world.biome),
                `${g.persona.name}, who ${g.persona.blurb}`,
                g.goal !== "conquest" && `Goal · ${GOALS[g.goal].name}: ${GOALS[g.goal].blurb}`,
                ch && `Band challenge · ${CHALLENGES[ch].name}: ${CHALLENGES[ch].blurb}`,
                opts.daily && `Par ${clock(DAILY.par)}`,
                opts.ease && "Eased one band",
            ]
                .filter(Boolean)
                .join(" · ")
        );
    if (opts.tutorial)
        startTutorial(
            g,
            {
                onFinish: markHelpSeen,
                focus: (c) => view.cam.glideTo(xOf(c), yOf(c)),
                showReach(on) {
                    session.overlayMode = on ? OVERLAY_REACH : 0;
                    refreshOverlay();
                },
            },
            opts.tutorial
        );
    enterFullscreen();
    // Touch play is intermittent: keep the phone from dimming and locking mid-world.
    void keepAwake(true);
}

// ---- Casting -------------------------------------------------------------------------------------

function castAt(cell: number, alt: boolean) {
    const g = session.game;
    if (!g || session.paused || g.phase !== "play" || cell < 0) return;
    let p: Power = POWERS[session.selected].id;
    if (alt) p = p === "lower" ? "raise" : "lower";
    const x = xOf(cell),
        y = yOf(cell);
    const why = g.castBlock(PLAYER, p, x, y);
    if (why) {
        sfx.deny();
        buzz(BUZZ.deny);
        message(why === "Not enough mana" ? `${powerInfo(p).name} needs ${powerInfo(p).cost} mana` : why, 1400);
        return;
    }
    if (g.cast(PLAYER, p, x, y)) view.strike();
}

function refreshOverlay() {
    view.setOverlay(session.game && session.overlayMode ? overlayColors(session.game, session.overlayMode) : null);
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
        if (!session.game) return;
        const hero = (k: { kind: number }) => (k.kind === HERO ? 1 : 0);
        const mine = session.game.walkers
            .filter((k) => k.tribe === PLAYER)
            .sort((a, b) => hero(b) - hero(a) || b.str - a.str);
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
        session.nextSpeed();
        const b = document.querySelector<HTMLElement>('#view-ctl [data-view="speed"]')!;
        b.classList.toggle("on", session.speed > 1);
        b.setAttribute("aria-label", `Game speed: ${session.speed}×`);
        sfx.uiMove();
        message(`Speed ${session.speed}×`, 1000);
        noteTutorial("speed");
    },
    overlay() {
        session.overlayMode = (session.overlayMode + 1) % OVERLAYS.length;
        refreshOverlay();
        noteTutorial("overlay");
        sfx.uiMove();
        message(session.overlayMode ? `Overlay · ${OVERLAYS[session.overlayMode]}` : "Overlay off", 1400);
    },
    dragCasts: () => !!session.game && !session.paused && POWERS[session.selected].id === "flatten",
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
        const p = session.selectPower(i);
        sfx.uiMove();
        if (session.game) message(`${p.name}${p.cost ? ` · ${p.cost} mana` : ""}`, 1000);
    },
    behaviour(b: Behaviour | "next") {
        const next = session.nextBehaviour(b);
        if (!next) return;
        sfx.uiSelect();
        const m = BEHAVIOURS.find((m) => m.id === next)!;
        message(`${m.name}: ${m.blurb}`, 1600);
    },
};

function centreCell() {
    const r = view.renderer.domElement.getBoundingClientRect();
    return view.pick(r.left + r.width / 2, r.top + r.height / 2);
}

// ---- Pause / end ---------------------------------------------------------------------------------

function showPause(kind: PauseKind) {
    wake();
    const g = session.game!;
    session.paused = true;
    body.classList.add("paused");
    clearInput();
    const el = $("#pause");
    el.dataset.kind = kind === "pause" ? "pause" : "over";
    fillPause(kind, g, session.run, {
        start: startRun,
        resume,
        options: () => options(() => showPause(kind), tier),
        menu: showMenu,
        reached: save.reached,
        dailyBest: save.daily[DAILY.key],
    });
    $("#pause .bindings").innerHTML = bindings();
    el.dataset.state = kind;
    el.classList.add("open");
    el.querySelector<HTMLElement>("nav button")?.focus({ preventScroll: true });
}

function resume() {
    wake();
    if (!session.game || session.game.phase !== "play") return;
    session.paused = false;
    body.classList.remove("paused");
    $("#pause").classList.remove("open");
    unlock();
}

function togglePause() {
    if (!session.game || session.game.phase !== "play") return;
    if (session.paused) resume();
    else showPause("pause");
}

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
    if (session.game && !session.paused) resumeAudio();
    requestAnimationFrame(frame);
}

function frame(now: number) {
    // Anything to animate? A run in play; else the attract world behind the menu, unless a sheet
    // covers it, motion is reduced, or (touch devices) nobody has touched the screen for a while.
    const quiet = (now - inputAt) / 1000;
    const touring = !session.game && !sheetOpen() && !REDUCED_MOTION && !(isTouch && quiet > MENU_SLEEP);
    // A world just ended: run on until its last particles land.
    const active =
        (!!session.game && !session.paused) ||
        touring ||
        (!!session.game && session.game.phase !== "play" && view.settling);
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
        isTouch && session.game && !session.paused && quiet > CALM_AFTER
            ? Math.min(settings.maxFps || 60, CALM_FPS)
            : settings.maxFps;
    if (cap) {
        owed += now - lastRender;
        lastRender = now;
        const min = 1000 / cap;
        if (owed < min - 1) return;
        owed = Math.min(owed - min, min);
    }
    const dt = frameStep(now - last);
    if (session.game && !session.paused) governor.frame(now - last);
    last = now;
    if (session.game && !session.paused) {
        const c = readCamera();
        view.cam.pan(c.pan[0] * dt * PAN_SPEED * 0.6, c.pan[1] * dt * PAN_SPEED * 0.6);
        view.cam.rotate(c.turn * dt * TURN_SPEED);
        view.cam.tilt(c.tilt * dt * TILT_SPEED);
        view.cam.zoom(Math.exp(c.zoom * dt * ZOOM_SPEED));
        session.game.update(dt * session.speed);
        if (useCentre || isTouch) {
            if (useCentre) cursor = centreCell();
            else if (now > cursorUntil) cursor = -1;
        } else cursor = hoverX >= 0 ? view.pick(hoverX, hoverY) : -1;
        const ok =
            cursor >= 0 && !session.game.castBlock(PLAYER, POWERS[session.selected].id, xOf(cursor), yOf(cursor));
        drawHud(session.game, session.selected, cellInfo(session.game, cursor));
        tutorialFrame(session.game, (i, out) => view.screenOf(i, out));
        overlayT -= dt;
        if (session.overlayMode && overlayT <= 0) refreshOverlay();
        mapT -= dt;
        if (mapT <= 0) {
            mapT = 0.25;
            const [cx, cy] = view.cam.centre();
            drawMap(session.game, cx, cy);
        }
        setWar(session.war(dt));
        view.castArea(castRadius(POWERS[session.selected].id));
        view.sync(session.game, dt, cursor, ok, false);
    } else if (session.game) {
        pollPads();
        view.sync(session.game, session.game.phase === "play" ? 0 : dt, cursor, false, false);
    } else {
        pollPads();
        attract.update(dt * 2);
        if (attract.phase !== "play" || attract.time > 600) attract = attractGame();
        view.sync(attract, dt, -1, false, true);
    }
}

function inMenu() {
    return !session.game || session.paused || sheetOpen();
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
            if (inTutorials && !session.game) return showMenu();
            if (session.game && session.game.phase === "play") togglePause();
            return;
        }
        if (e.code === "KeyM") {
            toggleMute();
            if (session.game && session.paused)
                showPause(($("#pause").dataset.state ?? "pause") as "pause" | "won" | "lost");
            else if (!session.game) showMenu();
        }
        if (session.game && session.paused && e.code === "KeyR" && session.game.phase === "play")
            startRun(session.game.n, session.run);
        if (session.game && session.paused && e.code === "KeyQ") showMenu();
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
        else if (b === "back" && !menuBack()) {
            if (inTutorials && !session.game) showMenu();
            else if (session.game && session.paused) resume();
        }
    });
    $("#t-pause").addEventListener("click", togglePause);
    addEventListener("blur", clearInput);
    document.addEventListener("visibilitychange", () => {
        governor?.reset();
        if (document.hidden && session.game && !session.paused && session.game.phase === "play") showPause("pause");
        // Browsers drop the wake lock with the tab: take it back for the world in hand.
        if (!document.hidden && session.game) void keepAwake(true);
    });
    $(".ls-controls").textContent = isTouch
        ? "Tap a menu item to begin"
        : HELP.slice(0, 4)
              .map(([k, a]) => `${k}: ${a}`)
              .join("   ·   ");
    Object.defineProperty(window, "__game", { get: () => session.game });
    Object.defineProperty(window, "__view", { get: () => view });
}

/** Boot the game: the splash emblem, the player's options, input and event wiring, then the world build. */
export function start() {
    drawEmblem($(".ls-emblem"));
    applyLefty();
    wireEvents();
    startup().catch((err) => {
        console.error(err);
        bootError(`Couldn't start: ${err?.message ?? err}`, "Try ?tier=low in the address bar.");
    });
}
