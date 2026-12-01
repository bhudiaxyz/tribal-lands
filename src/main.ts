/**
 * Main — composition root: boot, menus and run flow, casting, the frame loop, event routing.
 *
 * Purpose
 *   Wires the pure Game to the View, HUD, menus, input and audio. Owns the flow:
 *   boot → main menu (over a live attract world, two AI gods at war) → run → pause / won / lost → menu.
 *
 * Operations
 *   - startup(): the boot sequence behind the splash, one STEPS stage at a time (mana gauge):
 *     detect the tier (or explain a missing WebGL2), build the View, the attract world, compile
 *     shaders, wait for fonts (capped at 1.5 s), then the main menu. After mayhem-miner.
 *   - showMenu() / startRun(n): Continue (furthest world), New game, Book of Worlds, How to play, Sound.
 *   - castAt(cell, alt): the selected power at a cell (alt: raise ↔ lower, anything else lowers),
 *     with the game's refusal reason shown as a message; the god's hand strikes on success. With
 *     Flatten selected a drag sculpts: castAt on every new cell the drag crosses.
 *   - Planning overlay (O / the overlay button): off → flat land → reach → territory, coloured
 *     from Game.flatMap / influenceMap / territoryMap and refreshed every OVERLAY_S.
 *   - onEvent(e): Game events → sfx, chips, camera shake, messages (eras, wonders, defections,
 *     blessings, banners), war music, win / loss (by conquest or by Wonder).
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
    capOf,
    ERAS,
    HERO,
    LEVELS,
    levelFor,
    POWERS,
    WONDER_GOAL,
    ROLES,
    roleOf,
    type Building,
    powerInfo,
    type Behaviour,
    type GameEvent,
    type Power,
} from "./core/game";
import { Game } from "./core/game";
import { TRIBES } from "./core/palette";
import { markHelpSeen, recordWin, save } from "./core/save";
import { DECO_FLORA, DECO_FOOD, DECO_ROCK, DECO_SWAMP, DECO_TREE, N } from "./core/world";
import { isMuted, setWar, sfx, toggleMute, unlock } from "./fx/audio";
import { clearInput, HELP, isTouch, pollPads, readCamera, setPadHandler, setupInput } from "./player/input";
import { KINDS } from "./render/characters";
import { animatePreviews } from "./render/preview";
import { detectTier, Governor, TIER_SETTINGS, type TierSettings } from "./render/tier";
import { setTerrainDetail } from "./render/terrain";
import { View } from "./render/view";
import { setVoxelDetail } from "./render/voxel";
import { BEHAVIOURS, buildToolbar, drawHud, drawMap, message, setupMap } from "./ui/hud";
import {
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
let clashes = 0;
/** Planning overlay: 0 off, then OVERLAYS[1..3]; refreshed every OVERLAY_S while shown. */
let overlayMode = 0;
let overlayT = 0;
/** The last cell a sculpting drag cast on (-1 when not dragging). */
let lastDrag = -1;
const OVERLAYS = ["", "Flat land: greener grows bigger", "Your reach", "Territory"];
const OVERLAY_S = 0.5;

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const body = document.body;

const STEPS = ["Kindling the sun", "Raising the island", "Calling the tribes", "Carving the totems", "Inking the maps"];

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
    requestAnimationFrame(frame);
    showMenu();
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
    game = null;
    paused = false;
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
        { label: "Book of Worlds", disabled: save.reached === 0, action: worldSelect },
        { label: "How to play", action: () => howTo() },
        { label: isMuted() ? "Sound: off" : "Sound: on", action: () => (toggleMute(), showMenu()) },
    ]);
}

function worldSelect() {
    showSheet({
        title: "Book of Worlds",
        body: worldSelectBody(save.reached, (n) => (closeSheet(), startRun(n))),
        actions: [{ label: "Back", kbd: "Esc", action: closeSheet }],
    });
}

function howTo(then?: () => void) {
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

function startRun(n: number) {
    unlock();
    game = new Game(n);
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
    showIntro(n, game.world.name, worldFacts(n));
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
    const why = g.castBlock(0, p, x, y);
    if (why) {
        sfx.deny();
        message(why === "Not enough mana" ? `${powerInfo(p).name} needs ${powerInfo(p).cost} mana` : why, 1400);
        return;
    }
    if (g.cast(0, p, x, y)) view.strike();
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
    } else if (mode === 2) {
        g.influenceMap(0).forEach((v, i) => v && set(i, 0xffb81a));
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
    overlay() {
        overlayMode = (overlayMode + 1) % OVERLAYS.length;
        refreshOverlay();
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
        const next = b === "next" ? order[(order.indexOf(game.tribes[0].behaviour) + 1) % 3] : b;
        game.setBehaviour(0, next);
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

const POWER_FX: Partial<Record<Power, [number, number, number]>> = {
    quake: [0xc8a070, 50, 5],
    swamp: [0x7aff6a, 30, 2],
    volcano: [0xff6a1a, 90, 7],
    flood: [0x6ec6ff, 40, 3],
    hero: [0xffe070, 60, 4],
    totem: [0xffe070, 24, 2],
    banner: [0xffe070, 16, 2],
    blessing: [0xfff4c0, 70, 3],
    wonder: [0xffd060, 60, 4],
    flatten: [0xc8a070, 6, 1.5],
};

function onEvent(e: GameEvent) {
    const g = game!;
    const mine = e.tribe === 0;
    if (e.type === "cast") {
        // The rival terraforms constantly: only its miracles are heard.
        const terraform = ["raise", "lower", "flatten", "totem", "banner"].includes(e.power!);
        if (mine || !terraform) sfx[e.power!]?.();
        const fx = POWER_FX[e.power!];
        if (fx) view.burst(e.x + 0.5, e.y + 0.5, fx[0], fx[1], fx[2]);
        else view.burst(e.x + 0.5, e.y + 0.5, 0xfff0c0, 6, 1.5);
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
            message(g.tribes[0].banner >= 0 ? "The war banner is planted: fighters rally to it." : "Banner lowered.");
        if (overlayMode) refreshOverlay();
        return;
    }
    if (e.type !== "spawn") sfx[e.type]?.();
    const col = TRIBES[e.tribe].primary;
    if (e.type === "build" || e.type === "grow")
        view.burst(e.x, e.y, mine ? 0xffe070 : col, e.type === "grow" ? 18 : 10, 2);
    if (e.type === "clash") (view.burst(e.x, e.y, 0xffffff, 8, 2), clashes++);
    if (e.type === "die" || e.type === "drown" || e.type === "sink") {
        view.burst(e.x, e.y, col, 12, 2);
        view.fall(e.id!);
    }
    if (e.type === "conquer") {
        view.burst(e.x, e.y, col, 30, 3);
        message(mine ? "A settlement taken!" : "The Dusk tribe takes a settlement!");
    }
    if (e.type === "ruin" && mine) view.burst(e.x, e.y, 0xc8a070, 16, 2);
    if (e.type === "era") {
        view.burst(e.x, e.y, 0xffe070, 50, 4);
        message(`The ${TRIBES[e.tribe].name} enters the ${ERAS[g.tribes[e.tribe].era].name}!`, 2600);
    }
    if (e.type === "donate") view.burst(e.x, e.y, mine ? 0xffd060 : col, 8, 2);
    if (e.type === "defect") {
        view.burst(e.x, e.y, 0xfff4c0, 30, 3);
        message(mine ? "A Dusk settlement turns to you, won by your kindness!" : "One of your settlements defects!");
    }
    if (e.type === "wonder") view.burst(e.x, e.y, 0xffd060, 120, 6);
    if (e.type === "won") {
        sfx.won();
        recordWin(g.n);
        showPause("won");
    }
    if (e.type === "lost") {
        sfx.lost();
        showPause("lost");
    }
}

// ---- Pause / end ---------------------------------------------------------------------------------

function showPause(kind: "pause" | "won" | "lost") {
    const g = game!;
    paused = true;
    body.classList.add("paused");
    clearInput();
    const el = $("#pause");
    el.dataset.kind = kind === "pause" ? "pause" : "over";
    const wonder = g.victory === "wonder";
    $("#pause-title").textContent =
        kind === "won"
            ? wonder
                ? "Your Wonder stands"
                : "The land is yours"
            : kind === "lost"
              ? wonder
                  ? "The Dusk Wonder is complete"
                  : "Your tribe is no more"
              : "Paused";
    const s = g.tribes[0].stats;
    $("#pause .p-score").textContent =
        kind === "pause"
            ? `World ${g.n + 1} · ${g.world.name} · ${Math.round(g.tribes[0].pop)} people`
            : `${s.built} built · ${s.conquered} taken · ${s.slain} foes fallen · ${s.miracles} miracles · ${ERAS[g.tribes[0].era].name} · ${Math.floor(g.time / 60)} min`;
    renderButtons($("#pause nav"), [
        ...(kind === "won"
            ? [{ label: `On to world ${g.n + 2}`, kbd: "Enter", primary: true, action: () => startRun(g.n + 1) }]
            : kind === "lost"
              ? [{ label: "Try again", kbd: "Enter", primary: true, action: () => startRun(g.n) }]
              : [
                    { label: "Resume", kbd: "Esc", primary: true, action: resume },
                    { label: "Restart world", kbd: "R", action: () => startRun(g.n) },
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
                ? ` · ${Math.min(4, b.adj)} homes pray with it`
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
                    ? "Food: settlements within 3 grow faster"
                    : `Land · level ${w.h[cell]}`;
    return g.canBuild(cell) ? `${what} · room to build (${g.flatAround(cell)} flat)` : what;
}

function frame(now: number) {
    requestAnimationFrame(frame);
    if (settings.maxFps) {
        owed += now - lastRender;
        lastRender = now;
        const min = 1000 / settings.maxFps;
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
        game.update(dt);
        if (useCentre || isTouch) {
            if (useCentre) cursor = centreCell();
            else if (now > cursorUntil) cursor = -1;
        } else cursor = hoverX >= 0 ? view.pick(hoverX, hoverY) : -1;
        const ok = cursor >= 0 && !game.castBlock(0, POWERS[selected].id, cursor % N, (cursor / N) | 0);
        drawHud(game, selected, info(game, cursor));
        overlayT -= dt;
        if (overlayMode && overlayT <= 0) refreshOverlay();
        mapT -= dt;
        if (mapT <= 0) {
            mapT = 0.25;
            const [cx, cy] = view.centre();
            drawMap(game, cx, cy);
        }
        setWar(Math.min(1, clashes / 6) + (game.tribes[0].behaviour === "fight" ? 0.3 : 0));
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
        if (e.repeat) return;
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
        if (game && paused && e.code === "KeyR" && game.phase === "play") startRun(game.n);
        if (game && paused && e.code === "KeyQ") showMenu();
        const arrow = ARROWS[e.code];
        if (inMenu() && arrow) {
            e.preventDefault();
            menuNav(...arrow);
        }
    });
    setPadHandler((b) => {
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

wireEvents();
startup().catch((err) => {
    console.error(err);
    bootError(`Couldn't start: ${err?.message ?? err}`, "Try ?tier=low in the address bar.");
});
