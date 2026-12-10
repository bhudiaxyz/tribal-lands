/**
 * HUD — the world banner, the balance of the tribes, mana, the power and behaviour toolbar,
 * the hover info line, status messages and the overview map.
 *
 * Purpose
 *   Shows the game state over the canvas as plain DOM (and one small canvas for the map), and
 *   turns toolbar presses into commands.
 *
 * Operations
 *   - buildToolbar(onPower, onBehaviour): the twelve power buttons (pixel-art icons from ICONS,
 *     cost, key), the three behaviour buttons, and the view buttons' icons (#view-ctl:
 *     turn, tilt, zoom, overlay, speed, follow, reset; player/input.ts wires them).
 *   - drawHud(game, selected, info): writes each field only when its text changed (identical DOM
 *     writes still cost a style recalculation every frame on phones): the world, the balance of
 *     the tribes, mana, the era, the alignment marker, both wonders' progress. Unaffordable
 *     powers dim; costs show the wrathful discount.
 *   - overlayColors(game, mode) / OVERLAYS / OVERLAY_REACH: the planning overlay's tile colours.
 *   - cellInfo(game, cell): the hover line (a settlement, Wonder, walker or the land; "Fog" when unexplored).
 *   - drawMap(game, camX, camY): the overview map, terrain repainted on world.version, settlements
 *     and walkers as dots; clicking it calls onMapPick(x, y).
 *   - mapAlert(x, y, text?): a pulsing ring on the map; with text, a line in the event log
 *     (#h-log, LOG_N lines on screen) that moves the camera there when chosen (onMapPick).
 *   - message(text, ms): a fading status line.
 *   - drawChart(svg, history): the end screen's chart of both tribes' population (Game.history).
 *   - pixelIcon(rows, colour): an 8 × 8 pixel-art SVG from a string grid ('#' = filled, '+' = accent).
 *
 * See also: main.ts, index.html (#hud), styles.css.
 */
import type { Game } from "../core/game";
import {
    ADJ,
    ALIGN_ON,
    BLESS_R,
    capOf,
    ERAS,
    HERO,
    LEVELS,
    levelFor,
    MAX_MANA,
    PLAYER,
    POWERS,
    roleOf,
    ROLES,
    TEMPLE_HOMES,
    WONDER_GOAL,
    type Behaviour,
    type Building,
    type Power,
} from "../core/rules";
import { BIOME_PALETTES, cssHex, TRIBES, topColor } from "../core/palette";
import {
    DECO_FLORA,
    DECO_FOOD,
    DECO_ROCK,
    DECO_SWAMP,
    DECO_TREE,
    N,
    QUAKE_R,
    SWAMP_R,
    VOLCANO_RISE,
    xOf,
    yOf,
} from "../core/world";
import { KINDS } from "../render/characters";
import { CLOUD, REFUSE } from "../core/colors";
import { isTouch } from "../player/device";

const $ = (id: string) => document.getElementById(id)!;
const last = new Map<string, string>();
let msgTimer = 0;

function put(id: string, text: string) {
    if (last.get(id) === text) return;
    last.set(id, text);
    $(id).textContent = text;
}

export function pixelIcon(rows: string[], color = "currentColor", accent = "var(--gold)") {
    let rects = "";
    rows.forEach((r, y) =>
        [...r].forEach((ch, x) => {
            if (ch === "#") rects += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
            if (ch === "+") rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${accent}"/>`;
        })
    );
    return `<svg viewBox="0 0 8 8" width="22" height="22" fill="${color}" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
}

export const ICONS: Record<string, string[]> = {
    flatten: ["........", ".++++++.", "........", "##.##.##", "########", "########", "########", "########"],
    banner: ["#+++++..", "#++++++.", "#+#####.", "#++++++.", "#+++++..", "#.......", "#.......", "##......"],
    blessing: ["...+....", ".+.+.+..", "..+++...", "+++#+++.", "..+++...", ".+.+.+..", "...+....", "..###..."],
    wonder: ["...++...", "..####..", "..####..", ".######.", ".######.", "########", "########", "########"],
    speed: ["........", "#...#...", "##..##..", "###.###.", "###.###.", "##..##..", "#...#...", "........"],
    overlay: ["#.#.#.#.", ".+.+.+.+", "#.#.#.#.", ".+.+.+.+", "#.#.#.#.", ".+.+.+.+", "#.#.#.#.", ".+.+.+.+"],
    raise: ["...++...", "..++++..", ".++++++.", "...++...", "........", "########", "########", "########"],
    lower: ["########", "########", "########", "........", "...++...", ".++++++.", "..++++..", "...++..."],
    totem: ["..+++...", ".+++++..", "..+++...", "...#....", ".#####..", "...#....", "...#....", "..###..."],
    quake: ["...#....", "...##...", "....#...", "...##...", "..##....", "...#+...", "....++..", "#######."],
    swamp: [".+...+..", "+.+.+.+.", ".+...+..", "...#....", ".#.#.#..", ".#.#.#..", "########", "#.#.#.#."],
    volcano: ["..+.+...", "...+....", "..+++...", "..###...", ".#####..", ".##+##..", "###+###.", "#######."],
    flood: ["........", "+.+.+.+.", ".+.+.+.+", "........", "#.#.#.#.", ".#.#.#.#", "........", "########"],
    hero: [".....++.", "....+++.", "...+++..", "..+++...", "#+++....", ".##.....", "#.##....", "....#..."],
    left: ["..##....", ".##.....", "########", ".##....#", "..##...#", "......#.", "....##..", "........"],
    right: ["....##..", ".....##.", "########", "#....##.", "#...##..", ".#......", "..##....", "........"],
    up: ["...##...", "..####..", ".##++##.", "##.++.##", "...++...", "...++...", "...++...", "........"],
    down: ["...++...", "...++...", "...++...", "##.++.##", ".##++##.", "..####..", "...##...", "........"],
    in: ["..###...", ".#...#..", "#..+..#.", "#.+++.#.", "#..+..#.", ".#...#..", "..###.#.", "......##"],
    out: ["..###...", ".#...#..", "#.....#.", "#.+++.#.", "#.....#.", ".#...#..", "..###.#.", "......##"],
    follow: ["..##....", "..##....", ".####.+.", "#.##.+++", "..##..+.", ".#..#...", ".#..#...", "#...#..."],
    reset: ["...##...", "..####..", ".######.", "########", ".#....#.", ".#.++.#.", ".#.++.#.", ".######."],
    settle: ["...##...", "..####..", ".######.", "########", ".#....#.", ".#.##.#.", ".#.##.#.", ".######."],
    gather: ["#......#", ".#....#.", "..#++#..", "...++...", "...++...", "..#++#..", ".#....#.", "#......#"],
    fight: ["#......#", ".#....#.", "..#..#..", "...##...", "...##...", "..#..#..", "+#....#+", "+......+"],
};

export const BEHAVIOURS: { id: Behaviour; name: string; key: string; blurb: string }[] = [
    { id: "settle", name: "Settle", key: "F", blurb: "Spread out and build on flat land." },
    { id: "gather", name: "Gather", key: "G", blurb: "March to the totem and join into one strong walker." },
    { id: "fight", name: "Fight", key: "H", blurb: "Seek out the enemy's walkers and settlements." },
];

export function buildToolbar(onPower: (i: number) => void, onBehaviour: (b: Behaviour) => void) {
    for (const b of document.querySelectorAll<HTMLElement>("#view-ctl [data-view]"))
        b.innerHTML = pixelIcon(ICONS[b.dataset.view!]);
    const host = $("tb-powers");
    host.replaceChildren(
        ...POWERS.map((p, i) => {
            const b = document.createElement("button");
            b.type = "button";
            b.dataset.power = p.id;
            b.title = `${p.name} (${p.key})${p.cost ? ` · ${p.cost} mana${p.id === "flatten" ? " a step" : ""}` : ""}`;
            b.setAttribute("aria-label", b.title);
            b.innerHTML = `${pixelIcon(ICONS[p.id])}<small>${p.cost || ""}</small><kbd>${p.key}</kbd>`;
            b.addEventListener("click", () => onPower(i));
            return b;
        })
    );
    $("tb-behave").replaceChildren(
        ...BEHAVIOURS.map((m) => {
            const b = document.createElement("button");
            b.type = "button";
            b.dataset.behave = m.id;
            b.title = `${m.name} (${m.key}): ${m.blurb}`;
            b.setAttribute("aria-label", b.title);
            b.innerHTML = `${pixelIcon(ICONS[m.id])}<small>${m.name}</small>`;
            b.addEventListener("click", () => onBehaviour(m.id));
            return b;
        })
    );
}

export function drawHud(g: Game, selected: number, info: string) {
    put("h-name", `World ${g.n + 1} · ${g.world.name}`);
    const [a, b] = g.tribes;
    const total = Math.max(1, a.pop + b.pop);
    const share = `${((a.pop / total) * 100).toFixed(1)}%`;
    if (last.get("share") !== share) {
        last.set("share", share);
        $("h-balance-a").style.width = share;
    }
    put("h-pop-a", String(Math.round(a.pop)));
    put("h-pop-b", String(Math.round(b.pop)));
    put("h-mana", String(Math.floor(a.mana)));
    const mw = `${Math.min(100, (a.mana / MAX_MANA) * 100).toFixed(1)}%`;
    if (last.get("mw") !== mw) {
        last.set("mw", mw);
        $("h-mana-bar").style.width = mw;
    }
    put("h-info", info);
    // Era, alignment (a marker from wrathful, left, to benevolent, right) and wonder progress.
    put("h-era", ERAS[a.era].name);
    const am = `${(50 + a.align * 50).toFixed(0)}%`;
    if (last.get("am") !== am) {
        last.set("am", am);
        $("h-align-mark").style.left = am;
        $("h-align-mark").dataset.mood = a.align > ALIGN_ON ? "kind" : a.align < -ALIGN_ON ? "wrath" : "";
    }
    const pct = (t: number) => `${Math.floor((g.tribes[t].wonder!.progress / WONDER_GOAL) * 100)}%`;
    put(
        "h-wonder",
        [a.wonder ? `Your wonder ${pct(0)}` : "", b.wonder ? `Their wonder ${pct(1)}` : ""].filter(Boolean).join(" · ")
    );
    const costs = POWERS.map((p) => g.costOf(PLAYER, p.id));
    const state = `${selected}/${a.behaviour}/${costs.map((c) => (a.mana >= c ? 1 : 0)).join("")}`;
    if (last.get("tb") === state) return;
    last.set("tb", state);
    document.querySelectorAll<HTMLElement>("#tb-powers button").forEach((el, i) => {
        el.classList.toggle("on", i === selected);
        el.classList.toggle("poor", a.mana < costs[i]);
        el.querySelector("small")!.textContent = costs[i] ? String(costs[i]) : "";
        el.setAttribute("aria-pressed", String(i === selected));
    });
    document.querySelectorAll<HTMLElement>("#tb-behave button").forEach((el) => {
        el.classList.toggle("on", el.dataset.behave === a.behaviour);
        el.setAttribute("aria-pressed", String(el.dataset.behave === a.behaviour));
    });
}

export function message(text: string, ms = 2000) {
    const el = $("h-msg");
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(msgTimer);
    msgTimer = window.setTimeout(() => el.classList.remove("show"), ms);
}

// ---- Overview map -------------------------------------------------------------------------------

const MAP_PX = 2;
let mapVersion = -1,
    mapFog = -1;
let mapGame: Game | null = null;
/** Overview map alerts (mapAlert): a pulsing ring per place, until its time (performance.now ms). */
const alerts: { x: number; y: number; until: number }[] = [];
const ALERT_MS = 4000,
    ALERT_APART = 6;
/** The event log (#h-log): the latest LOG_N alerts with text, each kept LOG_MS; tap one to look there. */
const log: { text: string; x: number; y: number; until: number }[] = [];
const LOG_N = isTouch ? 3 : 5,
    LOG_MS = 20000;
let logDirty = false;
let onMapPick = (_x: number, _y: number) => {};
/**
 * Point the player at trouble on the overview map: a ring pulses there for ALERT_MS, and with
 * `text` a line in the event log. Alerts closer than ALERT_APART cells to a live one only renew
 * it, so a long battle is one ring and one line, not dozens.
 */
export function mapAlert(x: number, y: number, text?: string) {
    const now = performance.now();
    const near = alerts.find((a) => a.until > now && Math.hypot(a.x - x, a.y - y) < ALERT_APART);
    if (near) near.until = now + ALERT_MS;
    else alerts.push({ x, y, until: now + ALERT_MS });
    if (!text) return;
    const same = log.find((l) => l.text === text && l.until > now && Math.hypot(l.x - x, l.y - y) < ALERT_APART);
    if (same) same.until = now + LOG_MS;
    else {
        log.unshift({ text, x, y, until: now + LOG_MS });
        log.length = Math.min(log.length, LOG_N);
    }
    logDirty = true;
}

/** Redraw the event log when it changed or a line ran out (from drawMap, a few times a second). */
function drawLog(now: number) {
    const live = log.filter((l) => l.until > now);
    if (live.length !== log.length) ((log.length = 0), log.push(...live), (logDirty = true));
    if (!logDirty) return;
    logDirty = false;
    $("h-log").replaceChildren(
        ...log.map((l) => {
            const li = document.createElement("li");
            const b = document.createElement("button");
            b.type = "button";
            b.textContent = l.text;
            b.title = "Look there";
            b.addEventListener("click", () => onMapPick(Math.floor(l.x), Math.floor(l.y)));
            li.append(b);
            return li;
        })
    );
}
const terrainImg = document.createElement("canvas");

export function setupMap(onPick: (x: number, y: number) => void) {
    onMapPick = onPick;
    const cv = $("h-map") as HTMLCanvasElement;
    cv.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        const r = cv.getBoundingClientRect();
        onPick(Math.floor(((e.clientX - r.left) / r.width) * N), Math.floor(((e.clientY - r.top) / r.height) * N));
    });
}

export function drawMap(g: Game, camX: number, camY: number) {
    const cv = $("h-map") as HTMLCanvasElement;
    const x = cv.getContext("2d")!;
    const w = g.world;
    if (g !== mapGame || w.version !== mapVersion || g.fogVersion !== mapFog) {
        // A new world starts with no alerts or log lines from the last one.
        if (g !== mapGame) ((alerts.length = log.length = 0), (logDirty = true));
        mapGame = g;
        mapVersion = w.version;
        mapFog = g.fogVersion;
        // Each world has its own size (core/world.ts N).
        cv.width = cv.height = terrainImg.width = terrainImg.height = N * MAP_PX;
        const p = BIOME_PALETTES[w.biome];
        const tx = terrainImg.getContext("2d")!;
        const img = tx.createImageData(N * MAP_PX, N * MAP_PX);
        for (let i = 0; i < N * N; i++) {
            const c = !g.explored[i]
                ? CLOUD
                : w.h[i] <= w.sea
                  ? p.sea
                  : w.deco[i] === DECO_SWAMP
                    ? p.swamp
                    : topColor(p, w.h[i], w.sea);
            const cx = xOf(i),
                cy = yOf(i);
            for (let dy = 0; dy < MAP_PX; dy++)
                for (let dx = 0; dx < MAP_PX; dx++) {
                    const o = ((cy * MAP_PX + dy) * N * MAP_PX + cx * MAP_PX + dx) * 4;
                    img.data[o] = c >> 16;
                    img.data[o + 1] = (c >> 8) & 255;
                    img.data[o + 2] = c & 255;
                    img.data[o + 3] = 255;
                }
        }
        tx.putImageData(img, 0, 0);
    }
    x.drawImage(terrainImg, 0, 0);
    // Under the fog only the player's own are drawn.
    const shown = (cx: number, cy: number) => g.explored[Math.floor(cx) + Math.floor(cy) * N] === 1;
    for (const b of g.buildings) {
        if (b.tribe !== PLAYER && !shown(b.x, b.y)) continue;
        x.fillStyle = cssHex(TRIBES[b.tribe].primary);
        x.fillRect(b.x * MAP_PX - 1, b.y * MAP_PX - 1, MAP_PX + 2, MAP_PX + 2);
    }
    // Holy sites: a ring in the holder's colour (pale when unheld).
    g.world.sites.forEach((s, k) => {
        const o = g.siteOwner[k];
        if (!shown(xOf(s), yOf(s))) return;
        x.strokeStyle = o < 0 ? "#f0e6c8" : cssHex(TRIBES[o].primary);
        x.strokeRect(xOf(s) * MAP_PX - 2.5, yOf(s) * MAP_PX - 2.5, MAP_PX + 5, MAP_PX + 5);
    });
    for (const k of g.walkers) {
        if (k.tribe !== PLAYER && !shown(k.x, k.y)) continue;
        x.fillStyle = k.tribe ? "#ffb0a0" : "#ffffff";
        x.fillRect(Math.floor(k.x) * MAP_PX, Math.floor(k.y) * MAP_PX, MAP_PX, MAP_PX);
    }
    // Alerts: a red ring that pulses outward.
    const now = performance.now();
    drawLog(now);
    for (let k = alerts.length - 1; k >= 0; k--) {
        const a = alerts[k];
        if (a.until <= now) {
            alerts.splice(k, 1);
            continue;
        }
        const r = MAP_PX * (2 + ((now / 500) % 1) * 3);
        x.strokeStyle = cssHex(REFUSE);
        x.lineWidth = 2;
        x.beginPath();
        x.arc(a.x * MAP_PX, a.y * MAP_PX, r, 0, Math.PI * 2);
        x.stroke();
    }
    x.strokeStyle = "#ffe070";
    x.lineWidth = 1;
    x.strokeRect(camX * MAP_PX - 8, camY * MAP_PX - 8, 16, 16);
}

/**
 * The cast preview's reach (Chebyshev cells round the cursor) for a power, from the rules' own
 * radii; 0 for one-cell powers (the cursor alone marks them), -1 for none (the flood takes the sea).
 */
export function castRadius(p: Power) {
    switch (p) {
        case "flatten":
            return 1;
        case "blessing":
            return BLESS_R;
        case "quake":
            return QUAKE_R;
        case "swamp":
            return SWAMP_R;
        case "volcano":
            return VOLCANO_RISE - 1;
        case "flood":
            return -1;
        default:
            return 0;
    }
}

// ---- Planning overlay and hover info --------------------------------------------------------------

export const OVERLAYS = ["", "Flat land: greener grows bigger", "Your reach", "Territory"];
/** OVERLAYS index of the reach map (the tutorial shows it to point out your people). */
export const OVERLAY_REACH = 2;

/** Overlay tile colours per cell from the game's planning maps (negative red = no tile). */
export function overlayColors(g: Game, mode: number) {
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

/** "Cottage", or for a specialist "Temple (keep)". */
function buildingName(b: Building) {
    const r = roleOf(b);
    const level = LEVELS[b.level].name;
    return r === "home" ? level : `${ROLES.find((x) => x.id === r)!.name} (${level.toLowerCase()})`;
}

/** What the hover line says about a cell (under the fog: nothing but fog). */
export function cellInfo(g: Game, cell: number) {
    if (cell < 0) return "";
    if (!g.explored[cell]) return "Fog";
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

/** Chart size (SVG units) on the end screen. */
const CHART_W = 200,
    CHART_H = 56;

/** Both tribes' population over the world (Game.history samples), in their colours; peaks in the label. */
export function drawChart(svg: SVGSVGElement, history: [number, number][]) {
    // A world over within one sample has no line to draw.
    svg.classList.toggle("empty", history.length < 2);
    const top = Math.max(1, ...history.flat());
    const x = (k: number) => ((k / Math.max(1, history.length - 1)) * CHART_W).toFixed(1);
    const y = (v: number) => (CHART_H - 2 - (v / top) * (CHART_H - 4)).toFixed(1);
    svg.innerHTML = [0, 1]
        .map(
            (t) =>
                `<polyline fill="none" stroke="${cssHex(TRIBES[t].primary)}" stroke-width="2" points="${history.map((p, k) => `${x(k)},${y(p[t])}`).join(" ")}"/>`
        )
        .join("");
    const peak = (t: number) => Math.max(0, ...history.map((p) => p[t]));
    svg.setAttribute(
        "aria-label",
        `Population over the world: yours peaked at ${peak(PLAYER)}, the ${TRIBES[1 - PLAYER].name}'s at ${peak(1 - PLAYER)}`
    );
}
