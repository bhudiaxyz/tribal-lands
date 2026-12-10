/**
 * World FX — what the particles show: digging, rubble, dust, eruptions, quakes, floods, swamps,
 * blessings, farming, splashes and sparks, as presets over the micro-voxel pool (fx/effects.ts).
 *
 * Purpose
 *   One place for every particle look, so events (main.ts) and terrain changes ask for an effect
 *   by name and the colours come from the world: soil from the biome's palette, rubble from the
 *   building materials, harvests from the food crops.
 *
 * Operations
 *   - setWorld(world, palette): on a new world (view.ts build).
 *   - spark(x, y, colour, n, speed): the plain glowing burst (cell units, as view.burst).
 *   - play(kind, x, y, tint?): an event's effect: rubble (a settlement ruined or taken), build,
 *     harvest, volcano (blast, lava fountain, smoke), quake (a circle of dust and clods), flood,
 *     swamp, blessing (rising motes), drown, sink, hero, wonder.
 *   - chimney(p): a wisp of smoke at a world point (the view, from settlements' chimneys).
 *   - terrain(prev, world): from the cells that changed since the last terrain snapshot: clods
 *     and dust where ground rose or fell (any power, either god), splinters where trees went,
 *     stone chips for boulders, bubbles in new swamp, harvest chips where crops were cleared,
 *     spray along the new shore when the sea rises. So digging needs no event of its own.
 *   - ambient(game, dt): farming: food patches beside settlements give off pollen now and then.
 *   - motes(dt, night, cx, cy): round the camera's centre (tier extras): fireflies over meadow
 *     land after dusk, embers rising on ember worlds.
 *   - steps(game, dt, cx, cy): round the camera's centre (tier extras): walkers kick up puffs of
 *     sand or snow as they go.
 *
 * Highlights
 *   - Counts are written for the reference budget; fx/effects.ts scales them to the tier's.
 *   - Allocates only when an effect starts, never per frame (ambient reuses one vector).
 *
 * See also: fx/effects.ts (the pool), render/view.ts (owner), main.ts (events); CONTRIBUTING.md
 * "9. Look and feel".
 */
import * as THREE from "three";
import type { Game } from "../core/game";
import { clamp } from "../core/math";
import { ADJ, BLESS_R } from "../core/rules";
import { topColor, type BiomePalette } from "../core/palette";
import {
    DECO_FOOD,
    DECO_ROCK,
    DECO_SWAMP,
    DECO_TREE,
    idx,
    inside,
    N,
    QUAKE_R,
    SWAMP_R,
    type World,
    xOf,
    yOf,
    cellAt,
} from "../core/world";
import type { Effects, Spray } from "../fx/effects";
import { H0, STEP, type Snapshot } from "./terrain";
import { DARKWOOD, GLOW_AMBER, GLOW_GOLD, GLOW_PALE, GOLD, MOSS, STONE, WHITE, WOOD } from "../core/colors";

export type FxKind =
    | "rubble"
    | "build"
    | "harvest"
    | "volcano"
    | "quake"
    | "flood"
    | "swamp"
    | "blessing"
    | "drown"
    | "sink"
    | "hero"
    | "wonder";

// ---- Sprays (fx/effects.ts): motion and look, shared by the presets ------------------------------

const SPARK: Spray = { n: 10, speed: 3, gravity: 5 };
const CLODS: Spray = {
    n: 6,
    speed: 2.4,
    up: 0.8,
    gravity: 9,
    spread: 0.35,
    size: 0.8,
    vary: 0.3,
    glow: false,
    life: 0.8,
};
const DUST: Spray = {
    n: 2,
    speed: 0.6,
    up: 0.6,
    gravity: -0.2,
    drag: 2.5,
    spread: 0.4,
    size: 1.2,
    vary: 0.12,
    glow: false,
    life: 0.9,
};
const RUBBLE: Spray = {
    n: 22,
    speed: 3.6,
    up: 0.7,
    gravity: 10,
    spread: 0.35,
    size: 1.1,
    vary: 0.3,
    glow: false,
    life: 1,
};
const SPLINTERS: Spray = {
    n: 7,
    speed: 2.2,
    up: 0.75,
    gravity: 8,
    spread: 0.3,
    size: 0.7,
    vary: 0.25,
    glow: false,
    life: 0.9,
};
const BLAST: Spray = { n: 50, speed: 9, up: 0.8, gravity: 9, spread: 0.3, life: 1.2 };
const LAVA: Spray = { n: 1, speed: 7.5, up: 1, gravity: 9, spread: 0.25, life: 1.3 };
const SMOKE: Spray = {
    n: 1,
    speed: 1,
    up: 1,
    gravity: -1.2,
    drag: 0.6,
    spread: 0.6,
    size: 1.6,
    vary: 0.25,
    glow: false,
    life: 2.2,
};
/** From chimneys and smoke holes: one wisp at a time, slow and thin. */
const CHIMNEY: Spray = {
    n: 1,
    speed: 0.25,
    up: 1,
    gravity: -0.35,
    drag: 0.8,
    spread: 0.03,
    size: 0.9,
    vary: 0.2,
    glow: false,
    life: 2.6,
};
/** Over the quake's circle. */
const QUAKE_DUST: Spray = {
    n: 1,
    speed: 1.2,
    up: 0.9,
    gravity: 2,
    drag: 1.5,
    spread: QUAKE_R + 0.2,
    size: 1.1,
    vary: 0.2,
    glow: false,
    life: 0.9,
};
const SPLASH: Spray = {
    n: 5,
    speed: 2.6,
    up: 0.9,
    gravity: 8,
    spread: 0.4,
    size: 0.8,
    vary: 0.2,
    glow: false,
    life: 0.8,
};
const BUBBLES: Spray = {
    n: 1,
    speed: 0.3,
    up: 1,
    gravity: -0.9,
    drag: 1.5,
    spread: SWAMP_R - 0.6,
    size: 0.7,
    vary: 0.2,
    glow: false,
    life: 1.1,
};
/** Over the Blessing's circle. */
const MOTES: Spray = { n: 1, speed: 0.5, up: 1, gravity: -1, drag: 1.2, spread: BLESS_R - 0.5, size: 0.6, life: 1.6 };
const POLLEN: Spray = { n: 2, speed: 0.35, up: 1, gravity: -0.5, drag: 1.5, spread: 0.3, size: 0.45, life: 1.4 };
const HARVEST: Spray = {
    n: 6,
    speed: 1.6,
    up: 0.85,
    gravity: 6,
    spread: 0.3,
    size: 0.6,
    vary: 0.3,
    glow: false,
    life: 0.8,
};

/** Night motes: a firefly drifts and blinks out; an ember rises from the lava's heat. */
const FIREFLY: Spray = { n: 1, speed: 0.3, up: 0.3, gravity: 0, drag: 0.8, spread: 0.1, size: 0.45, life: 2.2 };
const EMBERS: Spray = { n: 1, speed: 0.4, up: 1, gravity: -0.6, drag: 1, spread: 0.2, size: 0.45, life: 2 };
/** Motes a second at full night (fireflies) or always (embers), within MOTE_R cells of the camera's centre. */
const FIREFLY_RATE = 6,
    EMBER_RATE = 4,
    MOTE_R = 10;
/** Footfalls (tier extras): a little puff of the ground; walkers tried a second (STEP_TRIES) round the camera's centre. */
const PUFF: Spray = {
    n: 2,
    speed: 0.5,
    up: 0.5,
    gravity: 1,
    drag: 3,
    spread: 0.12,
    size: 0.7,
    vary: 0.2,
    glow: false,
    life: 0.5,
};
const STEP_TRIES = 8;

/** Crops' colours (render/food.ts): berries, carrots, herbs, mushrooms, turnips. */
const CROPS = [0xc8283a, 0xf08a1a, 0x5aa83a, 0xd8c8a8, 0xb06ad0];
/** Seconds between pollen puffs from food patches beside settlements. */
const POLLEN_S = 0.25;
/** Above this many changed cells (a quake, a flood) each cell gets a share of the particles. */
const DIG_CELLS = 24;

const col = (hex: number, k = 1) => new THREE.Color(hex).multiplyScalar(k);
const cols = (hexes: number[], k = 1) => hexes.map((h) => col(h, k));
const mix = (a: number, b: number, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), t);

export class WorldFx {
    private world: World | null = null;
    private pal!: BiomePalette;
    private v = new THREE.Vector3();
    private pollenT = 0;
    private moteT = 0;
    private stepT = 0;
    private flies = cols([0xd8ff70, 0xf0ff9a], 1.6);
    private embers = cols([0xff7a2a, 0xffb040], 1.5);
    private foodCells: number[] = [];
    private pollen = cols([0xe8f080, 0xfff4b0], 1.2);
    private smoke = cols([0x8a847e, 0xa8a29a, 0x6a6460]);

    constructor(private effects: Effects) {}

    setWorld(w: World, pal: BiomePalette) {
        this.world = w;
        this.pal = pal;
        this.indexFood();
    }

    /** World point on the ground (or sea) at cell coordinates, lifted a little. */
    private at(x: number, y: number, lift = 0.15) {
        const w = this.world!;
        const cx = clamp(Math.floor(x), 0, N - 1),
            cy = clamp(Math.floor(y), 0, N - 1);
        return this.v.set(x - H0, Math.max(w.h[idx(cx, cy)], w.sea) * STEP + lift, y - H0);
    }

    spark(x: number, y: number, colour: number, n: number, speed = 3) {
        if (!this.world) return;
        this.effects.burst(
            this.at(x, y, 0.3),
            col(colour, 1.4),
            speed === SPARK.speed ? SPARK : { ...SPARK, speed },
            n
        );
    }

    play(kind: FxKind, x: number, y: number, tint = GLOW_GOLD) {
        if (!this.world) return;
        const e = this.effects;
        const soil = this.soil(x, y);
        const p = this.at(x, y);
        switch (kind) {
            case "rubble":
                e.burst(p, cols([WOOD, DARKWOOD, STONE, tint]), RUBBLE);
                e.burst(p, [mix(soil, 0xb8a888, 0.45)], { ...DUST, n: 12, spread: 0.6 });
                break;
            case "build":
                e.burst(p, [mix(soil, 0xb8a888, 0.45)], { ...DUST, n: 6 });
                e.burst(p, cols([WOOD, STONE]), { ...SPLINTERS, n: 5 });
                break;
            case "harvest":
                e.burst(p, cols(CROPS), HARVEST);
                break;
            case "volcano":
                e.burst(p, cols([0xff6a1a, 0xffb02a, 0xff3a10], 1.5), BLAST);
                e.burst(p, cols([this.pal.rock, this.pal.dirt, 0x3a3230]), { ...RUBBLE, n: 30, speed: 6 });
                e.stream(p, cols([0xff6a1a, 0xffc040, 0xff3a10], 1.5), LAVA, 70, 2.5);
                e.stream(this.at(x, y, 1.2), cols([0x6a6460, 0x8a847e, 0x4a4542]), SMOKE, 12, 3.5);
                break;
            case "quake":
                e.stream(p, [mix(soil, 0xb8a888, 0.5), col(soil)], QUAKE_DUST, 60, 1.6);
                e.stream(p, cols([soil, this.pal.dirt, this.pal.rock]), { ...CLODS, n: 1, spread: QUAKE_R }, 50, 1.2);
                break;
            case "flood":
                e.burst(p, cols([this.pal.sea, 0xcfeaff, WHITE]), { ...SPLASH, n: 50, speed: 5, spread: 0.8 });
                break;
            case "swamp":
                e.stream(p, cols([this.pal.swamp, 0x9ad070]), BUBBLES, 26, 1.6);
                break;
            case "blessing":
                e.stream(p, cols([GOLD, GLOW_PALE], 1.5), MOTES, 70, 1.6);
                break;
            case "drown":
                e.burst(p, cols([this.pal.sea, 0xcfeaff, WHITE]), { ...SPLASH, n: 12 });
                break;
            case "sink":
                e.stream(p, cols([this.pal.swamp, MOSS]), { ...BUBBLES, spread: 0.3 }, 20, 0.8);
                break;
            case "hero":
                e.burst(p, cols([GLOW_GOLD, GLOW_PALE], 1.5), {
                    n: 50,
                    speed: 6,
                    up: 1,
                    gravity: 2,
                    spread: 0.2,
                    life: 1.2,
                });
                break;
            case "wonder":
                e.burst(this.at(x, y, 1), cols([GLOW_AMBER, GLOW_PALE, tint], 1.5), {
                    n: 120,
                    speed: 7,
                    up: 0.7,
                    gravity: 3,
                    life: 1.6,
                });
                e.stream(p, cols([GOLD, GLOW_PALE], 1.5), { ...MOTES, spread: 1.6 }, 50, 3);
                break;
        }
    }

    /** A wisp of smoke from a chimney (world point: view.ts knows the building's turn). */
    chimney(p: THREE.Vector3) {
        this.effects.burst(p, this.smoke, CHIMNEY);
    }

    /** The colour of the ground at a cell (its top by height). */
    private soil(x: number, y: number) {
        const w = this.world!;
        const i = idx(clamp(Math.floor(x), 0, N - 1), clamp(Math.floor(y), 0, N - 1));
        return topColor(this.pal, w.h[i], w.sea);
    }

    /** Particles from every cell that changed since `prev` (render/terrain.ts snapshot). */
    terrain(prev: Snapshot, w: World) {
        const e = this.effects;
        if (prev.sea !== w.sea) {
            // The sea rose: spray along the new shore, a sample of it.
            const water = cols([this.pal.sea, 0xcfeaff, WHITE]);
            for (let i = 0; i < N * N; i++)
                if (prev.h[i] > prev.sea && w.h[i] <= w.sea && Math.random() < 0.25)
                    e.burst(this.at(xOf(i) + 0.5, yOf(i) + 0.5, 0.05), water, { ...SPLASH, n: 3 });
        }
        let changed = 0;
        for (let i = 0; i < N * N; i++) if (prev.h[i] !== w.h[i] || prev.deco[i] !== w.deco[i]) changed++;
        if (!changed) return;
        const share = Math.min(1, DIG_CELLS / changed);
        let food = false;
        for (let i = 0; i < N * N; i++) {
            const dh = w.h[i] - prev.h[i];
            const was = prev.deco[i],
                now = w.deco[i];
            if (!dh && was === now) continue;
            const x = xOf(i) + 0.5,
                y = yOf(i) + 0.5;
            const p = this.at(x, y, 0.05);
            const soil = topColor(this.pal, w.h[i], w.sea);
            if (dh) {
                // Raised ground throws clods up; lowered ground sinks in a puff of dust.
                e.burst(p, cols([soil, this.pal.dirt]), CLODS, CLODS.n * share * (dh > 0 ? 1 : 0.5));
                e.burst(p, [mix(soil, 0xb8a888, 0.45)], DUST, DUST.n * share);
            }
            if (was === DECO_TREE && now !== DECO_TREE)
                e.burst(p, cols([WOOD, DARKWOOD, this.pal.high]), SPLINTERS, SPLINTERS.n * share);
            if (was === DECO_ROCK && now !== DECO_ROCK)
                e.burst(p, cols([this.pal.rock, STONE]), SPLINTERS, SPLINTERS.n * share);
            if ((was === DECO_FOOD) !== (now === DECO_FOOD)) food = true;
            if (was === DECO_FOOD && now !== DECO_FOOD) e.burst(p, cols(CROPS), HARVEST, HARVEST.n * share);
            if (now === DECO_SWAMP && was !== DECO_SWAMP)
                e.burst(p, cols([this.pal.swamp, 0x9ad070]), { ...BUBBLES, spread: 0.4 }, 4 * share);
        }
        if (food) this.indexFood();
    }

    /** Farming: now and then a food patch that feeds a settlement (within ADJ) puffs pollen. */
    ambient(g: Game, dt: number) {
        if (!this.foodCells.length) return;
        this.pollenT -= dt;
        if (this.pollenT > 0) return;
        this.pollenT = POLLEN_S;
        const i = this.foodCells[Math.floor(Math.random() * this.foodCells.length)];
        if (g.world.deco[i] !== DECO_FOOD) return;
        const x = xOf(i),
            y = yOf(i);
        for (let dy = -ADJ; dy <= ADJ; dy++)
            for (let dx = -ADJ; dx <= ADJ; dx++)
                if (inside(x + dx, y + dy) && g.at[idx(x + dx, y + dy)]) {
                    this.effects.burst(this.at(x + 0.5, y + 0.5, 0.25), this.pollen, POLLEN);
                    return;
                }
    }

    /** Fireflies over meadow land after dusk, embers rising on ember worlds, round cell (cx, cy). */
    motes(dt: number, night: number, cx: number, cy: number) {
        const w = this.world;
        if (!w || (w.biome !== "meadow" && w.biome !== "ember")) return;
        const ember = w.biome === "ember";
        this.moteT += dt * (ember ? EMBER_RATE : FIREFLY_RATE * clamp(night * 2 - 1, 0, 1));
        for (; this.moteT >= 1; this.moteT--) {
            const x = cx + (Math.random() - 0.5) * 2 * MOTE_R,
                y = cy + (Math.random() - 0.5) * 2 * MOTE_R;
            if (!inside(Math.floor(x), Math.floor(y)) || (!ember && w.h[cellAt(x, y)] <= w.sea)) continue;
            this.effects.burst(
                this.at(x, y, 0.3 + Math.random() * 0.8),
                ember ? this.embers : this.flies,
                ember ? EMBERS : FIREFLY
            );
        }
    }

    /**
     * Footfalls round cell (cx, cy): walkers on the move over loose ground (all land on dune and
     * frost worlds, beaches elsewhere) kick up a puff of it now and then.
     */
    steps(g: Game, dt: number, cx: number, cy: number) {
        const w = this.world;
        if (!w || !g.walkers.length) return;
        const loose = w.biome === "dunes" || w.biome === "frost";
        this.stepT += dt * STEP_TRIES;
        for (; this.stepT >= 1; this.stepT--) {
            const k = g.walkers[Math.floor(Math.random() * g.walkers.length)];
            if ((k.x === k.px && k.y === k.py) || Math.abs(k.x - cx) > MOTE_R || Math.abs(k.y - cy) > MOTE_R) continue;
            const h = w.h[cellAt(k.x, k.y)];
            if (h <= w.sea || (!loose && h !== w.sea + 1)) continue;
            this.effects.burst(this.at(k.x, k.y, 0.05), [mix(this.soil(k.x, k.y), WHITE, 0.3)], PUFF);
        }
    }

    private indexFood() {
        const w = this.world!;
        this.foodCells.length = 0;
        for (let i = 0; i < N * N; i++) if (w.deco[i] === DECO_FOOD) this.foodCells.push(i);
    }
}
