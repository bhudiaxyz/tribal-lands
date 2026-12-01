/**
 * Game — the simulation: two tribes, their settlements and walkers, mana, divine powers, eras,
 * wonders, alignment, and the win / loss rules. Pure (no DOM, no three.js), ticked at 20 Hz.
 *
 * Purpose
 *   The rules of the god game, deterministic for a world number, so scripts/check.ts can replay
 *   whole games headless and the view only ever reads state.
 *
 * Operations
 *   - new Game(n, { demo, seed, shift }): world n with its difficulty (core/difficulty.ts: starting
 *     mana and walkers per tribe, the rival's skill, the first band's extra reach), shifted by
 *     whole bands for the player's mode and the adaptive ease; seed replaces the layout (the daily
 *     world). A Rival (core/rival.ts) for tribe 1, and for tribe 0 too in demo / attract mode.
 *     A band challenge world gives the rival its head start (applyChallenge).
 *   - stars(): 0-3 for the world so far (won; within par; by Wonder or losing < 10 settlements).
 *   - update(dt): fixed 20 Hz ticks; alpha is the fraction into the next tick (view interpolation).
 *   - cast(tribe, power, x, y) / castBlock(...) / costOf(tribe, power): miracles. Raise, lower,
 *     flatten, the totem and a wonder only work within reach of the tribe's own people
 *     (influenceMap); the rest reach anywhere. Flatten levels the 3 × 3 around a cell, 1 mana a step.
 *   - setBehaviour(tribe, b): settle (spread out and build), gather (walk to the totem, or to the
 *     tribe's wonder when it has one, and merge / donate), fight (march to the war banner if one
 *     is planted, then the nearest reachable enemy).
 *   - Settlements: level (tent .. castle) from flat free land in the 5 × 5 around (FLAT_FOR);
 *     specialist roles from cottage level (ROLES, roleOf) with adjacency bonuses (see neighbours):
 *     temples pray harder next to homes, rival armouries cancel out, watchtowers reach further on
 *     high ground, houses of healing speed up the homes around them; food patches (mushrooms,
 *     berries, herbs) within ADJ add 5% growth each, up to 25%. Ruined when the ground moves.
 *   - Eras (ERAS): Stone, Bronze, Iron, reached by a tribe's peak population; walkers leave
 *     stronger in later eras (the view dresses buildings and people for the era).
 *   - Wonder: a 3 × 3 flat site; gathering walkers donate their strength. Complete
 *     (WONDER_GOAL) wins the world. Enemy walkers storm it, terraforming under it destroys it.
 *   - Alignment (-1 wrathful .. +1 benevolent): kind acts (Blessing, growth) and cruel ones
 *     (quake, swamp, volcano, flood) move it. Benevolent: faster growth, and small enemy
 *     settlements near your great ones may defect. Wrathful: harder-hitting walkers, cheaper miracles.
 *   - Combat: enemy walkers that meet fight until one falls; a walker on an enemy building storms
 *     it, strength against the people inside. Fighters path over land by breadth-first search
 *     (pathTo); with no route they report `stuck` and the rival god raises causeways.
 *   - Overlays (for the view): flatMap(), influenceMap(t), territoryMap().
 *   - onEvent(e): build, grow, spawn, clash, die, drown, sink, conquer, ruin, cast, era, donate,
 *     wonder, defect, won, lost.
 *
 * Highlights
 *   - Mana income grows with population, so a bigger tribe works more miracles.
 *   - The rival plays by the same cast() rules and costs as the player.
 *
 * See also: core/world.ts (terrain), core/rival.ts (AI), render/view.ts, main.ts;
 * CONTRIBUTING.md "6. Rules" and "7. Rival AI".
 */
import { difficulty, starsFor, type Challenge, type Difficulty } from "./difficulty";
import { hash2, rng } from "./random";
import { Rival } from "./rival";
import {
    DECO_FOOD,
    DECO_NONE,
    DECO_SWAMP,
    flood,
    idx,
    inside,
    isLand,
    lower,
    makeWorld,
    MAX_H,
    MAX_SEA,
    N,
    NEIGH8,
    openDeco,
    quake,
    raise,
    swamp,
    volcano,
    type World,
} from "./world";

export const TICK = 1 / 20;
export type Tribe = 0 | 1;
export type Behaviour = "settle" | "gather" | "fight";
export type Power =
    | "raise"
    | "lower"
    | "flatten"
    | "totem"
    | "banner"
    | "blessing"
    | "quake"
    | "swamp"
    | "volcano"
    | "flood"
    | "hero"
    | "wonder";

export interface PowerInfo {
    id: Power;
    name: string;
    /** Mana (flatten: per step). */
    cost: number;
    /** Key that selects it (player/input.ts). */
    key: string;
    /** Alignment shift per cast: + kind, − cruel. */
    align: number;
    /** Wrathful gods pay less for it (the destructive and warlike miracles). */
    wrath: boolean;
    blurb: string;
}
const P = (id: Power, name: string, cost: number, key: string, align: number, wrath: boolean, blurb: string) => ({
    id,
    name,
    cost,
    key,
    align,
    wrath,
    blurb,
});
export const POWERS: PowerInfo[] = [
    P("raise", "Raise land", 1, "1", 0, false, "Lift a column of earth one step; the slopes around follow."),
    P("lower", "Lower land", 1, "2", 0, false, "Sink a column one step. Lower it below the sea to make water."),
    P(
        "flatten",
        "Flatten",
        1,
        "3",
        0,
        false,
        "Level the ground around a cell to its height, 1 mana a step. Swipe to sculpt."
    ),
    P("totem", "Totem", 0, "4", 0, false, "Plant your tribe's totem. Gathering walkers march to it."),
    P(
        "banner",
        "War banner",
        0,
        "5",
        0,
        false,
        "Plant a banner: fighters march to it first. Tap it again to take it down."
    ),
    P(
        "blessing",
        "Blessing",
        70,
        "6",
        0.12,
        false,
        "Your settlements nearby grow twice as fast for a while, and your walkers there heal."
    ),
    P("quake", "Earthquake", 60, "7", -0.06, true, "Shake the ground in a wide circle, ruining what stands on it."),
    P("swamp", "Swamp", 45, "8", -0.05, true, "Turn flat ground to bog. The next walker to step in is lost."),
    P("volcano", "Volcano", 150, "9", -0.1, true, "Throw up a mountain of rock and boulders."),
    P("flood", "Flood", 250, "J", -0.12, true, "The sea rises a whole level, everywhere. Low land drowns."),
    P("hero", "Champion", 120, "K", -0.02, true, "Your strongest walker becomes a champion who seeks out battle."),
    P(
        "wonder",
        "Wonder",
        200,
        "L",
        0.05,
        false,
        "Found a Wonder on flat 3 × 3 ground. Gather your people to build it; finish it to win."
    ),
];
export const powerInfo = (p: Power) => POWERS.find((x) => x.id === p)!;
/** Powers that only work within reach of your people. */
const NEAR_POWERS = new Set<Power>(["raise", "lower", "flatten", "totem", "wonder"]);

export interface Level {
    name: string;
    /** People it holds. */
    cap: number;
    /** People per second. */
    grow: number;
}
export const LEVELS: Level[] = [
    { name: "Tent", cap: 6, grow: 0.3 },
    { name: "Hut", cap: 12, grow: 0.45 },
    { name: "Cottage", cap: 22, grow: 0.65 },
    { name: "Longhouse", cap: 36, grow: 0.85 },
    { name: "Keep", cap: 56, grow: 1.1 },
    { name: "Castle", cap: 90, grow: 1.4 },
];
/**
 * Specialist buildings: from ROLE_LEVEL (cottage) up, about half of all settlements take a role
 * (fixed per cell, see roleFor) with its own look and a small effect. "home" is the plain kind.
 */
export type Role = "home" | "temple" | "armoury" | "healer" | "granary" | "tower";
export interface RoleInfo {
    id: Role;
    name: string;
    blurb: string;
}
export const ROLES: RoleInfo[] = [
    { id: "home", name: "Home", blurb: "An ordinary settlement." },
    { id: "temple", name: "Temple", blurb: "Its people's prayers make double mana, more with homes around it." },
    { id: "armoury", name: "Armoury", blurb: "Walkers leave it 30% stronger, unless another armoury quarrels nearby." },
    { id: "healer", name: "House of healing", blurb: "Its people grow 50% faster, and the homes around it 20%." },
    { id: "granary", name: "Granary", blurb: "Holds 25% more people." },
    {
        id: "tower",
        name: "Watchtower",
        blurb: "Your reach to shape land extends 3 cells further around it, 5 from a hilltop.",
    },
];
export const ROLE_LEVEL = 2;
/** Neighbourhood (cells, Chebyshev) for adjacency bonuses. */
export const ADJ = 3;
/** The role a settlement on cell i takes once it reaches ROLE_LEVEL: half are homes. */
export function roleFor(i: number, seed: number): Role {
    const r = hash2(i % N, (i / N) | 0, seed ^ 0x701e);
    return r < 0.5 ? "home" : ROLES[1 + Math.floor((r - 0.5) * 2 * (ROLES.length - 1))].id;
}

/** Flat free cells (of the 24 around) needed for each level. */
export const FLAT_FOR = [0, 4, 9, 14, 19, 24];
export function levelFor(flat: number) {
    let l = 0;
    while (l < FLAT_FOR.length - 1 && flat >= FLAT_FOR[l + 1]) l++;
    return l;
}

/** Eras, reached by a tribe's peak population; walkers leave stronger in later ones. */
export const ERAS = [
    { name: "Stone age", pop: 0, str: 1 },
    { name: "Bronze age", pop: 600, str: 1.15 },
    { name: "Iron age", pop: 1500, str: 1.3 },
];

/** Walker kinds: 0..5 from the level of the building they left, 6 a champion. */
export const HERO = 6;
export const MAX_WALKERS = 48;
/** Raise / lower / totem reach (cells, Chebyshev) from your own buildings and walkers. */
export const INFLUENCE = 5;
/** Strength a wonder needs to be complete. */
export const WONDER_GOAL = 800;
/** Fighters march to the banner until they are this close (cells), then seek the enemy. */
const BANNER_NEAR = 3;
const MAX_MANA = 500;
const WALK_SPEED = 1.3;
/** Seconds a Blessing lasts, and its radius. */
const BLESS_S = 30,
    BLESS_R = 4;
/** Food patches within ADJ that count, and the growth each adds (5%: up to +25%). */
export const FOOD_MAX = 5,
    FOOD_GROWTH = 0.05;
/** Alignment beyond which a tribe counts as benevolent / wrathful. */
export const ALIGN_ON = 0.35;

export interface Building {
    id: number;
    tribe: Tribe;
    i: number;
    x: number;
    y: number;
    level: number;
    pop: number;
    /** Its specialism, in effect from ROLE_LEVEL up (roleOf). */
    role: Role;
    /** Own homes within ADJ (neighbours). */
    adj?: number;
    /** Another own building of the same specialism within ADJ. */
    rival?: boolean;
    /** Within ADJ of an own house of healing. */
    healed?: boolean;
    /** Food patches (DECO_FOOD) within ADJ, up to FOOD_MAX. */
    food?: number;
    /** Seconds of Blessing left. */
    blessed?: number;
}

/** A building's working role: its specialism once it has grown to ROLE_LEVEL, else home. */
export const roleOf = (b: Building): Role => (b.level >= ROLE_LEVEL ? b.role : "home");
/** People a building holds: its level's capacity, a quarter more for a granary. */
export const capOf = (b: Building) => LEVELS[b.level].cap * (roleOf(b) === "granary" ? 1.25 : 1);

export interface Walker {
    id: number;
    tribe: Tribe;
    x: number;
    y: number;
    /** Position at the previous tick, for interpolation. */
    px: number;
    py: number;
    tx: number;
    ty: number;
    str: number;
    kind: number;
    /** Id of the walker it is fighting; 0 = none. */
    foe: number;
    /** Seconds alive (a fresh walker won't rejoin the building it just left). */
    age: number;
    /** Distance walked, for the walk cycle. */
    walked: number;
    dead: boolean;
    /** The banner cell this walker has already rallied at (-1 none): then it is free to fight. */
    rally: number;
}

export interface Wonder {
    /** Centre cell of its 3 × 3 site. */
    i: number;
    x: number;
    y: number;
    progress: number;
}

export interface TribeState {
    mana: number;
    behaviour: Behaviour;
    totem: number;
    /** War banner cell, -1 when none is planted. */
    banner: number;
    pop: number;
    /** Highest population reached (sets the era). */
    peak: number;
    era: number;
    /** -1 wrathful .. +1 benevolent. */
    align: number;
    wonder: Wonder | null;
    stats: { built: number; conquered: number; slain: number; lost: number; miracles: number };
}

export type GameEventType =
    | "build"
    | "grow"
    | "spawn"
    | "clash"
    | "die"
    | "drown"
    | "sink"
    | "conquer"
    | "ruin"
    | "cast"
    | "era"
    | "donate"
    | "wonder"
    | "defect"
    | "won"
    | "lost";
export interface GameEvent {
    type: GameEventType;
    tribe: Tribe;
    x: number;
    y: number;
    power?: Power;
    /** The walker, for die / drown / sink. */
    id?: number;
}

export class Game {
    readonly world: World;
    readonly n: number;
    /** This world's difficulty knobs (core/difficulty.ts), its band shift and its challenge. */
    readonly diff: Difficulty;
    readonly shift: number;
    readonly challenge: Challenge | null;
    tribes: TribeState[];
    buildings: Building[] = [];
    walkers: Walker[] = [];
    /** Building standing on each cell. */
    at: (Building | null)[] = new Array(N * N).fill(null);
    phase: "play" | "won" | "lost" = "play";
    /** How the world was decided: "conquest" or "wonder". */
    victory: "conquest" | "wonder" | "" = "";
    time = 0;
    alpha = 0;
    onEvent: (e: GameEvent) => void = () => {};
    readonly r: () => number;
    /** Fighters per tribe that found no enemy reachable over land since the rival last looked. */
    stuck = [0, 0];
    private acc = 0;
    private nextId = 1;
    private ticks = 0;
    private rivals: Rival[] = [];
    /** Walkers per tribe, counted once per tick (and bumped as walkers are sent out). */
    private walking = [0, 0];
    // Pathfinding scratch (pathTo), allocated once.
    private mask = new Uint8Array(N * N);
    private maskTick = -1;
    private seen = new Uint32Array(N * N);
    private prev = new Int32Array(N * N);
    private queue = new Int32Array(N * N);
    private stamp = 0;

    /**
     * opts.demo: AI for both tribes (attract mode). opts.seed: a layout seed (the daily world).
     * opts.shift: difficulty bands down / up (the player's mode, the adaptive ease).
     */
    constructor(n: number, opts: { demo?: boolean; seed?: number; shift?: number } = {}) {
        this.n = n;
        this.shift = opts.shift ?? 0;
        this.diff = difficulty(n, this.shift);
        this.world = makeWorld(n, { seed: opts.seed, shift: this.shift });
        this.challenge = opts.seed === undefined ? this.diff.challenge : null;
        this.r = rng(this.world.seed ^ 0x9a3e);
        this.tribes = [0, 1].map((t) => ({
            mana: this.diff.mana[t],
            behaviour: "settle" as Behaviour,
            totem: this.world.starts[t],
            banner: -1,
            pop: 0,
            peak: 0,
            era: 0,
            align: 0,
            wonder: null,
            stats: { built: 0, conquered: 0, slain: 0, lost: 0, miracles: 0 },
        }));
        for (const t of [0, 1] as Tribe[]) {
            const s = this.world.starts[t];
            for (let k = 0; k < this.diff.walkers[t]; k++) this.addWalker(t, (s % N) + 0.5, ((s / N) | 0) + 0.5, 5, 0);
        }
        this.rivals.push(new Rival(this, 1, this.diff.skill));
        if (opts.demo) this.rivals.push(new Rival(this, 0, 0.5));
        this.applyChallenge();
        this.count();
    }

    /** The band challenge's head start for the rival (core/difficulty.ts CHALLENGES). */
    private applyChallenge() {
        const rv = this.tribes[1];
        if (this.challenge === "warchest") rv.mana = 400;
        if (this.challenge === "champion") {
            const k = this.walkers.find((w) => w.tribe === 1);
            if (k) ((k.kind = HERO), (k.str += 30));
        }
        if (this.challenge === "wonder") {
            // On the first level site near the rival's start, as if it had cast it.
            const s = this.world.starts[1];
            const sx = s % N,
                sy = (s / N) | 0;
            for (let d = 2; d < 10 && !rv.wonder; d++)
                for (let dy = -d; dy <= d && !rv.wonder; dy++)
                    for (let dx = -d; dx <= d && !rv.wonder; dx++)
                        if (this.wonderSite(sx + dx, sy + dy))
                            rv.wonder = { i: idx(sx + dx, sy + dy), x: sx + dx, y: sy + dy, progress: 0 };
        }
    }

    /** Stars earned on this world so far (core/difficulty.ts starsFor): 0 unless won. */
    stars() {
        return starsFor({
            won: this.phase === "won",
            time: this.time,
            par: this.diff.par,
            byWonder: this.victory === "wonder",
            lost: this.tribes[0].stats.lost,
        });
    }

    update(dt: number) {
        this.acc += dt;
        while (this.acc >= TICK) {
            this.acc -= TICK;
            this.tick();
        }
        this.alpha = this.acc / TICK;
    }

    private emit(type: GameEventType, tribe: Tribe, x: number, y: number, power?: Power, id?: number) {
        this.onEvent({ type, tribe, x, y, power, id });
    }

    private addWalker(tribe: Tribe, x: number, y: number, str: number, kind: number) {
        const w: Walker = {
            id: this.nextId++,
            tribe,
            x,
            y,
            px: x,
            py: y,
            tx: x,
            ty: y,
            str,
            kind,
            foe: 0,
            age: 0,
            walked: 0,
            dead: false,
            rally: -1,
        };
        this.walkers.push(w);
        return w;
    }

    walkerCount(t: Tribe) {
        let c = 0;
        for (const w of this.walkers) if (w.tribe === t) c++;
        return c;
    }

    // ---- Land queries --------------------------------------------------------------------------

    /** The tribe whose wonder covers cell i, or -1. */
    wonderAt(i: number): number {
        const x = i % N,
            y = (i / N) | 0;
        for (const t of [0, 1]) {
            const w = this.tribes[t].wonder;
            if (w && Math.abs(w.x - x) <= 1 && Math.abs(w.y - y) <= 1) return t;
        }
        return -1;
    }

    /** Free and flat at i's height: what counts towards a building's level. */
    private flatFree(i: number, h: number) {
        const w = this.world;
        return isLand(w, i) && w.h[i] === h && openDeco(w.deco[i]) && !this.at[i] && this.wonderAt(i) < 0;
    }

    flatAround(i: number) {
        const x = i % N,
            y = (i / N) | 0,
            h = this.world.h[i];
        let c = 0;
        for (let dy = -2; dy <= 2; dy++)
            for (let dx = -2; dx <= 2; dx++)
                if ((dx || dy) && inside(x + dx, y + dy) && this.flatFree(idx(x + dx, y + dy), h)) c++;
        return c;
    }

    /** Land a walker may found a settlement on: empty, no building within two cells, no wonder. */
    canBuild(i: number) {
        const w = this.world;
        if (!isLand(w, i) || !openDeco(w.deco[i]) || this.wonderAt(i) >= 0) return false;
        const x = i % N,
            y = (i / N) | 0;
        for (let dy = -2; dy <= 2; dy++)
            for (let dx = -2; dx <= 2; dx++) if (inside(x + dx, y + dy) && this.at[idx(x + dx, y + dy)]) return false;
        return true;
    }

    /** How far (cells) a tribe's shaping reaches from this building. */
    private reachOf(b: Building) {
        const base = this.reachBase(b.tribe);
        if (roleOf(b) !== "tower") return base;
        return base + (this.world.h[b.i] >= MAX_H - 2 ? 5 : 3);
    }

    /** Shaping reach from people and the totem: INFLUENCE, plus the first band's cushion for the player. */
    private reachBase(t: Tribe) {
        return INFLUENCE + (t === 0 ? this.diff.reach : 0);
    }

    /** Within reach of one of the tribe's buildings (watchtowers further), walkers or its totem. */
    inInfluence(t: Tribe, x: number, y: number) {
        const R = this.reachBase(t);
        const near = (cx: number, cy: number, r = R) => Math.max(Math.abs(cx - x), Math.abs(cy - y)) <= r;
        const tt = this.tribes[t].totem;
        if (near(tt % N, (tt / N) | 0)) return true;
        for (const b of this.buildings) if (b.tribe === t && near(b.x, b.y, this.reachOf(b))) return true;
        for (const w of this.walkers) if (w.tribe === t && near(Math.floor(w.x), Math.floor(w.y))) return true;
        return false;
    }

    // ---- Overlays ------------------------------------------------------------------------------

    /** Per cell: -1 where nothing can be founded, else the flat free cells around (0..24). */
    flatMap(): Int8Array {
        const out = new Int8Array(N * N);
        for (let i = 0; i < N * N; i++) out[i] = this.canBuild(i) ? this.flatAround(i) : -1;
        return out;
    }

    /** Per cell: 1 where tribe t can raise and lower (the same reach as inInfluence). */
    influenceMap(t: Tribe): Uint8Array {
        const out = new Uint8Array(N * N);
        const mark = (cx: number, cy: number, r: number) => {
            for (let y = Math.max(0, cy - r); y <= Math.min(N - 1, cy + r); y++)
                for (let x = Math.max(0, cx - r); x <= Math.min(N - 1, cx + r); x++) out[idx(x, y)] = 1;
        };
        const tt = this.tribes[t].totem;
        const R = this.reachBase(t);
        mark(tt % N, (tt / N) | 0, R);
        for (const b of this.buildings) if (b.tribe === t) mark(b.x, b.y, this.reachOf(b));
        for (const w of this.walkers) if (w.tribe === t) mark(Math.floor(w.x), Math.floor(w.y), R);
        return out;
    }

    /** Per cell: the tribe of the nearest settlement within ADJ cells, or -1 (none, or a tie). */
    territoryMap(): Int8Array {
        const owner = new Int8Array(N * N).fill(-1);
        const dist = new Uint8Array(N * N).fill(255);
        for (const b of this.buildings)
            for (let y = Math.max(0, b.y - ADJ); y <= Math.min(N - 1, b.y + ADJ); y++)
                for (let x = Math.max(0, b.x - ADJ); x <= Math.min(N - 1, b.x + ADJ); x++) {
                    const i = idx(x, y);
                    const d = Math.max(Math.abs(x - b.x), Math.abs(y - b.y));
                    if (d < dist[i]) ((dist[i] = d), (owner[i] = b.tribe));
                    else if (d === dist[i] && owner[i] !== b.tribe) owner[i] = -1;
                }
        return owner;
    }

    // ---- Powers --------------------------------------------------------------------------------

    /** What a power costs tribe t now: wrathful gods pay 15% less for warlike miracles. */
    costOf(t: Tribe, p: Power) {
        const info = powerInfo(p);
        return Math.round(info.cost * (info.wrath && this.tribes[t].align < -ALIGN_ON ? 0.85 : 1));
    }

    /** Is the 3 × 3 around (x, y) a free, level wonder site? */
    private wonderSite(x: number, y: number) {
        const w = this.world;
        if (x < 1 || y < 1 || x > N - 2 || y > N - 2) return false;
        const h = w.h[idx(x, y)];
        for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
                const i = idx(x + dx, y + dy);
                if (!isLand(w, i) || w.h[i] !== h || !openDeco(w.deco[i]) || this.at[i] || this.wonderAt(i) >= 0)
                    return false;
            }
        return true;
    }

    /** Why a cast would fail, or "" if it can go ahead. */
    castBlock(t: Tribe, p: Power, x: number, y: number): string {
        if (this.phase !== "play") return "The world is decided";
        if (!inside(x, y)) return "Off the map";
        if (this.tribes[t].mana < Math.max(p === "flatten" ? 1 : 0, this.costOf(t, p))) return "Not enough mana";
        if (NEAR_POWERS.has(p) && !this.inInfluence(t, x, y)) return "Too far from your people";
        const land = isLand(this.world, idx(x, y));
        if ((p === "totem" || p === "banner") && !land) return `The ${p} needs dry land`;
        if (p === "hero" && !this.walkers.some((w) => w.tribe === t && w.kind !== HERO))
            return "No walker to make a champion";
        if (p === "flood" && this.world.sea >= MAX_SEA) return "The sea can rise no higher";
        // Flatten's spread would move the ground under a nearby wonder: never by accident.
        if (
            p === "flatten" &&
            this.tribes.some((tt) => tt.wonder && Math.max(Math.abs(tt.wonder.x - x), Math.abs(tt.wonder.y - y)) <= 3)
        )
            return "Flattening here would topple a Wonder";
        if (p === "wonder") {
            if (this.tribes[t].wonder) return "Your tribe is already building a Wonder";
            if (!this.wonderSite(x, y)) return "A Wonder needs level, empty 3 × 3 ground";
        }
        return "";
    }

    cast(t: Tribe, p: Power, x: number, y: number): boolean {
        if (this.castBlock(t, p, x, y)) return false;
        const w = this.world;
        const tr = this.tribes[t];
        const changed: number[] = [];
        let ok = true,
            cost = this.costOf(t, p);
        if (p === "raise") ok = raise(w, x, y, changed);
        else if (p === "lower") ok = lower(w, x, y, changed);
        else if (p === "flatten") ok = (cost = this.flatten(t, x, y, changed)) > 0;
        else if (p === "totem") tr.totem = idx(x, y);
        else if (p === "banner") tr.banner = tr.banner === idx(x, y) ? -1 : idx(x, y);
        else if (p === "blessing") this.bless(t, x, y);
        else if (p === "quake") quake(w, x, y, this.r, changed);
        else if (p === "volcano") volcano(w, x, y, this.r, changed);
        else if (p === "swamp") ok = swamp(w, x, y, this.r, (i) => !!this.at[i] || this.wonderAt(i) >= 0) > 0;
        else if (p === "flood") {
            ok = flood(w);
            for (const b of [...this.buildings]) if (!isLand(w, b.i)) this.ruin(b);
            for (const tt of this.tribes) if (tt.wonder && !isLand(w, tt.wonder.i)) tt.wonder = null;
        } else if (p === "hero") {
            let best: Walker | null = null;
            for (const k of this.walkers) if (k.tribe === t && k.kind !== HERO && (!best || k.str > best.str)) best = k;
            if (best) ((best.kind = HERO), (best.str += 30));
            ok = !!best;
        } else if (p === "wonder") {
            tr.wonder = { i: idx(x, y), x, y, progress: 0 };
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) w.deco[idx(x + dx, y + dy)] = DECO_NONE;
            w.version++;
        }
        if (!ok) return false;
        for (const i of changed) {
            const b = this.at[i];
            if (b) this.ruin(b);
            // Moving the ground under a wonder brings it down.
            const wt = this.wonderAt(i);
            if (wt >= 0) this.tribes[wt].wonder = null;
        }
        tr.mana -= cost;
        tr.align = clamp(tr.align + powerInfo(p).align, -1, 1);
        if (powerInfo(p).cost > 0 && !NEAR_POWERS.has(p)) tr.stats.miracles++;
        this.emit("cast", t, x, y, p);
        return true;
    }

    /** Level the 3 × 3 around (x, y) to its height: one raise or lower (1 mana) a step. Returns the steps. */
    private flatten(t: Tribe, x: number, y: number, changed: number[]) {
        const w = this.world;
        const target = w.h[idx(x, y)];
        let steps = 0;
        // The spread from a neighbour toward the centre's height never moves the centre itself.
        for (let pass = 0; pass < 8; pass++) {
            let moved = false;
            for (const [dx, dy] of NEIGH8) {
                const nx = x + dx,
                    ny = y + dy;
                if (!inside(nx, ny) || this.at[idx(nx, ny)] || this.tribes[t].mana < steps + 1) continue;
                const h = w.h[idx(nx, ny)];
                if (h === target) continue;
                if (h < target ? raise(w, nx, ny, changed) : lower(w, nx, ny, changed)) (steps++, (moved = true));
            }
            if (!moved) break;
        }
        return steps;
    }

    private bless(t: Tribe, x: number, y: number) {
        for (const b of this.buildings)
            if (b.tribe === t && Math.max(Math.abs(b.x - x), Math.abs(b.y - y)) <= BLESS_R) b.blessed = BLESS_S;
        for (const k of this.walkers)
            if (k.tribe === t && Math.hypot(k.x - x - 0.5, k.y - y - 0.5) <= BLESS_R) k.str *= 1.25;
    }

    setBehaviour(t: Tribe, b: Behaviour) {
        this.tribes[t].behaviour = b;
    }

    /** A building falls: its people spill out as one walker. */
    private ruin(b: Building) {
        this.removeBuilding(b);
        this.tribes[b.tribe].stats.lost++;
        this.addWalker(b.tribe, b.x + 0.5, b.y + 0.5, Math.max(1, Math.floor(b.pop)), b.level);
        this.emit("ruin", b.tribe, b.x + 0.5, b.y + 0.5);
    }

    private removeBuilding(b: Building) {
        this.at[b.i] = null;
        this.buildings.splice(this.buildings.indexOf(b), 1);
    }

    // ---- Tick ----------------------------------------------------------------------------------

    private tick() {
        this.time += TICK;
        if (this.phase !== "play") return;
        this.ticks++;
        for (const rv of this.rivals) rv.tick();
        if (this.ticks % 20 === 0) {
            for (const b of this.buildings) this.relevel(b);
            this.neighbours();
            this.drift();
        }
        this.walking = [this.walkerCount(0), this.walkerCount(1)];
        for (const b of this.buildings) this.grow(b);
        for (const w of this.walkers) {
            w.px = w.x;
            w.py = w.y;
        }
        // ponytail: O(n²) clash scan, fine for 2 × MAX_WALKERS; bucket by cell if walkers grow.
        for (const w of this.walkers) if (!w.dead) this.stepWalker(w);
        if (this.walkers.some((w) => w.dead)) this.walkers = this.walkers.filter((w) => !w.dead);
        this.count();
        if (this.ticks % 20 === 0) this.checkEnd();
    }

    /**
     * Adjacency, once a second: for every building, own homes within ADJ, a same-specialism rival
     * within ADJ, whether an own house of healing is near, and the food patches within ADJ.
     * ponytail: O(buildings²), fine at a few hundred; bucket by chunk if maps grow.
     */
    private neighbours() {
        const w = this.world;
        for (const b of this.buildings) {
            let food = 0;
            for (let y = Math.max(0, b.y - ADJ); y <= Math.min(N - 1, b.y + ADJ); y++)
                for (let x = Math.max(0, b.x - ADJ); x <= Math.min(N - 1, b.x + ADJ); x++)
                    if (w.deco[idx(x, y)] === DECO_FOOD) food++;
            b.food = Math.min(FOOD_MAX, food);
            let adj = 0,
                rival = false,
                healed = false;
            const role = roleOf(b);
            for (const o of this.buildings) {
                if (o === b || o.tribe !== b.tribe || Math.max(Math.abs(o.x - b.x), Math.abs(o.y - b.y)) > ADJ)
                    continue;
                const r = roleOf(o);
                if (r === "home") adj++;
                if (r === role && role !== "home") rival = true;
                if (r === "healer") healed = true;
            }
            b.adj = adj;
            b.rival = rival;
            b.healed = healed;
        }
    }

    /**
     * Once a second: alignment drifts back toward neutral; a benevolent tribe's great settlements
     * (keep and up) may win over small enemy settlements (tent, hut) within 5 cells.
     */
    private drift() {
        for (const [t, tr] of this.tribes.entries()) {
            tr.align -= Math.sign(tr.align) * Math.min(Math.abs(tr.align), 0.004);
            if (tr.align <= ALIGN_ON) continue;
            for (const b of this.buildings) {
                if (b.tribe === t || b.level > 1) continue;
                const near = this.buildings.some(
                    (o) => o.tribe === t && o.level >= 4 && Math.max(Math.abs(o.x - b.x), Math.abs(o.y - b.y)) <= 5
                );
                if (near && this.r() < 0.02 * tr.align) {
                    b.tribe = t as Tribe;
                    this.tribes[t].stats.conquered++;
                    this.emit("defect", t as Tribe, b.x + 0.5, b.y + 0.5);
                }
            }
        }
    }

    private count() {
        const prayer = [0, 0];
        for (const t of this.tribes) t.pop = 0;
        for (const b of this.buildings) {
            this.tribes[b.tribe].pop += b.pop;
            // Temples count double, a quarter more again for each home around (up to four).
            if (roleOf(b) === "temple") prayer[b.tribe] += b.pop * (1 + 0.25 * Math.min(4, b.adj ?? 0));
        }
        for (const w of this.walkers) this.tribes[w.tribe].pop += w.str;
        this.tribes.forEach((t, i) => {
            t.mana = Math.min(MAX_MANA, t.mana + TICK * Math.min(8, 1 + (t.pop + prayer[i]) * 0.01));
            t.peak = Math.max(t.peak, t.pop);
            while (t.era < ERAS.length - 1 && t.peak >= ERAS[t.era + 1].pop) {
                t.era++;
                const s = this.world.starts[i];
                this.emit("era", i as Tribe, (s % N) + 0.5, ((s / N) | 0) + 0.5);
            }
        });
    }

    private checkEnd() {
        const alive = (t: Tribe) =>
            this.buildings.some((b) => b.tribe === t) || this.walkers.some((w) => w.tribe === t);
        if (!alive(1)) this.end(0, "conquest");
        else if (!alive(0)) this.end(1, "conquest");
    }

    private end(winner: Tribe, how: "conquest" | "wonder") {
        this.phase = winner === 0 ? "won" : "lost";
        this.victory = how;
        this.emit(winner === 0 ? "won" : "lost", winner, 0, 0);
    }

    private relevel(b: Building) {
        const lv = levelFor(this.flatAround(b.i));
        if (lv > b.level) {
            this.emit("grow", b.tribe, b.x + 0.5, b.y + 0.5);
            const tr = this.tribes[b.tribe];
            tr.align = Math.min(1, tr.align + 0.004);
        }
        b.level = lv;
        b.pop = Math.min(b.pop, capOf(b));
    }

    private grow(b: Building) {
        const L = LEVELS[b.level];
        const cap = capOf(b);
        const role = roleOf(b);
        const tr = this.tribes[b.tribe];
        let rate = L.grow * (role === "healer" ? 1.5 : b.healed && role === "home" ? 1.2 : 1);
        if (tr.align > ALIGN_ON) rate *= 1.15;
        // Foraging: each food patch nearby feeds the settlement a little faster.
        rate *= 1 + FOOD_GROWTH * (b.food ?? 0);
        if (b.blessed) ((rate *= 2), (b.blessed = Math.max(0, b.blessed - TICK)));
        b.pop = Math.min(cap, b.pop + rate * TICK);
        // Gathering empties the settlements faster (half-full ones send people to the totem).
        const full = tr.behaviour === "gather" ? cap * 0.5 : cap;
        if (b.pop < full - 1e-6 || this.walking[b.tribe] >= MAX_WALKERS) return;
        const str = Math.max(1, Math.floor(b.pop / 2));
        b.pop -= str;
        this.walking[b.tribe]++;
        const armoury = role === "armoury" && !b.rival ? 1.3 : 1;
        this.addWalker(b.tribe, b.x + 0.5, b.y + 0.5, str * armoury * ERAS[tr.era].str, b.level);
        this.emit("spawn", b.tribe, b.x + 0.5, b.y + 0.5);
    }

    private found(w: Walker, i: number) {
        const level = levelFor(this.flatAround(i));
        const b: Building = {
            id: this.nextId++,
            tribe: w.tribe,
            i,
            x: i % N,
            y: (i / N) | 0,
            level,
            pop: 0,
            role: roleFor(i, this.world.seed),
        };
        b.pop = Math.min(w.str, capOf(b));
        // Undergrowth is cleared to build.
        if (this.world.deco[i] !== DECO_NONE) ((this.world.deco[i] = DECO_NONE), this.world.version++);
        this.at[i] = b;
        this.buildings.push(b);
        // Extra people wait outside rather than vanish.
        const over = w.str - b.pop;
        w.dead = true;
        if (over >= 1) this.addWalker(w.tribe, w.x, w.y, Math.floor(over), w.kind);
        this.tribes[w.tribe].stats.built++;
        this.emit("build", w.tribe, b.x + 0.5, b.y + 0.5);
    }

    private die(w: Walker, type: "die" | "drown" | "sink") {
        w.dead = true;
        this.emit(type, w.tribe, w.x, w.y, undefined, w.id);
    }

    /** Damage per second a walker deals: stronger walkers, tougher kinds, champions and wrath hit harder. */
    private power(w: Walker) {
        const base = 2 + w.str * 0.25 + w.kind * 0.5 + (w.kind === HERO ? 6 : 0);
        return base * (this.tribes[w.tribe].align < -ALIGN_ON ? 1.25 : 1);
    }

    private stepWalker(w: Walker) {
        const world = this.world;
        w.age += TICK;
        const cx = Math.floor(w.x),
            cy = Math.floor(w.y);
        const ci = idx(cx, cy);
        if (!isLand(world, ci)) return this.die(w, "drown");
        if (world.deco[ci] === DECO_SWAMP) {
            world.deco[ci] = DECO_NONE;
            world.version++;
            return this.die(w, "sink");
        }
        // Fight any enemy within reach.
        for (const o of this.walkers) {
            if (o.dead || o.tribe === w.tribe || Math.abs(o.x - w.x) > 0.6 || Math.abs(o.y - w.y) > 0.6) continue;
            if (w.foe !== o.id) {
                if (o.foe !== w.id) this.emit("clash", w.tribe, (w.x + o.x) / 2, (w.y + o.y) / 2);
                w.foe = o.id;
                o.foe = w.id;
            }
            w.str -= TICK * this.power(o);
            o.str -= TICK * this.power(w);
            if (o.str <= 0) (this.die(o, "die"), this.tribes[w.tribe].stats.slain++);
            if (w.str <= 0) (this.die(w, "die"), this.tribes[o.tribe].stats.slain++);
            return;
        }
        w.foe = 0;
        // Storming an enemy wonder: its builders lose twice the walker's strength.
        const wt = this.wonderAt(ci);
        if (wt >= 0 && wt !== w.tribe) {
            const won = this.tribes[wt].wonder!;
            won.progress = Math.max(0, won.progress - w.str * 2);
            this.tribes[wt].stats.lost++;
            return this.die(w, "die");
        }
        // Besiege an enemy building, or rejoin a home with room.
        const b = this.at[ci];
        if (b && b.tribe !== w.tribe) {
            // Storming a settlement is decided at once, strength against the people inside
            // (a champion counts double).
            const hit = w.str * (w.kind === HERO ? 2 : 1);
            if (hit <= b.pop) {
                b.pop -= hit;
                this.tribes[b.tribe].stats.slain++;
                return this.die(w, "die");
            }
            this.tribes[b.tribe].stats.lost++;
            this.tribes[w.tribe].stats.conquered++;
            // A garrison stays; any strength to spare marches on.
            const left = w.str - b.pop / (w.kind === HERO ? 2 : 1);
            b.tribe = w.tribe;
            b.pop = Math.min(capOf(b), left);
            w.str = left - b.pop;
            if (w.str < 1) w.dead = true;
            this.emit("conquer", w.tribe, b.x + 0.5, b.y + 0.5);
            return;
        }
        const beh = w.kind === HERO ? "fight" : this.tribes[w.tribe].behaviour;
        if (b && b.tribe === w.tribe && beh === "settle" && w.age > 3 && b.pop + w.str <= capOf(b)) {
            b.pop += w.str;
            w.dead = true;
            return;
        }
        // Move toward the target; think again on arrival (or every couple of seconds when fighting).
        const dx = w.tx - w.x,
            dy = w.ty - w.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.05 || (beh === "fight" && this.ticks % 40 === w.id % 40)) {
            this.think(w, beh);
            return;
        }
        const s = Math.min(d, TICK * WALK_SPEED * (w.kind === HERO ? 1.5 : 1));
        const nx = w.x + (dx / d) * s,
            ny = w.y + (dy / d) * s;
        const ni = idx(Math.floor(nx), Math.floor(ny));
        if (!inside(Math.floor(nx), Math.floor(ny)) || !isLand(world, ni) || world.deco[ni] === DECO_SWAMP) {
            // Walkers see water and swamp ahead and turn aside (they only drown when it rises under them).
            w.tx = w.x;
            w.ty = w.y;
            return;
        }
        w.x = nx;
        w.y = ny;
        w.walked += s;
    }

    private think(w: Walker, beh: Behaviour) {
        const cx = Math.floor(w.x),
            cy = Math.floor(w.y);
        const here = idx(cx, cy);
        const tr = this.tribes[w.tribe];
        if (beh === "gather") {
            // With a wonder, gathering builds it; otherwise walkers merge at the totem.
            const won = tr.wonder;
            const goal = won ? won.i : tr.totem;
            const tx = (goal % N) + 0.5,
                ty = ((goal / N) | 0) + 0.5;
            if (Math.hypot(tx - w.x, ty - w.y) < (won ? 1.6 : 0.7)) {
                if (won) return this.donate(w, won);
                for (const o of this.walkers)
                    if (o !== w && !o.dead && o.tribe === w.tribe && Math.hypot(o.x - w.x, o.y - w.y) < 0.7) {
                        w.str += o.str;
                        w.kind = Math.max(w.kind, o.kind);
                        o.dead = true;
                    }
                return;
            }
            const next = this.pathTo(here, (c) => c === goal);
            return next >= 0 ? this.headFor(w, (next % N) + 0.5, ((next / N) | 0) + 0.5) : this.headFor(w, tx, ty);
        }
        if (beh === "fight") {
            // March on the banner first; near it (or with no way there), seek the nearest
            // reachable enemy. None reachable: note it (the rival god bridges the water).
            const bn = tr.banner;
            if (bn >= 0 && w.rally !== bn) {
                if (Math.max(Math.abs((bn % N) - cx), Math.abs(((bn / N) | 0) - cy)) <= BANNER_NEAR) w.rally = bn;
                else {
                    const next = this.pathTo(here, (c) => c === bn);
                    if (next >= 0) return this.headFor(w, (next % N) + 0.5, ((next / N) | 0) + 0.5);
                }
            }
            this.occupancy();
            const foe = 1 << (1 - w.tribe);
            const next = this.pathTo(here, (c) => (this.mask[c] & foe) !== 0);
            if (next >= 0) return this.headFor(w, (next % N) + 0.5, ((next / N) | 0) + 0.5);
            this.stuck[w.tribe]++;
        }
        if (w.kind !== HERO && w.age > 0.5 && this.canBuild(here) && this.flatAround(here) >= 3)
            return this.found(w, here);
        // Look around for the flattest free spot nearby; otherwise wander.
        let best = -1,
            bestScore = -1;
        for (let k = 0; k < 12; k++) {
            const x = cx + Math.round((this.r() - 0.5) * 14),
                y = cy + Math.round((this.r() - 0.5) * 14);
            if (!inside(x, y)) continue;
            const i = idx(x, y);
            if (!this.canBuild(i)) continue;
            const s = this.flatAround(i) - Math.hypot(x - cx, y - cy) * 0.3;
            if (s > bestScore) ((bestScore = s), (best = i));
        }
        if (best >= 0) return this.headFor(w, (best % N) + 0.5, ((best / N) | 0) + 0.5);
        this.headFor(w, cx + 0.5 + Math.round((this.r() - 0.5) * 8), cy + 0.5 + Math.round((this.r() - 0.5) * 8));
    }

    /** A walker gives its strength to its tribe's wonder; complete, the wonder wins the world. */
    private donate(w: Walker, won: Wonder) {
        won.progress += w.str;
        w.dead = true;
        this.emit("donate", w.tribe, won.x + 0.5, won.y + 0.5);
        if (won.progress >= WONDER_GOAL && this.phase === "play") {
            this.emit("wonder", w.tribe, won.x + 0.5, won.y + 0.5);
            this.end(w.tribe, "wonder");
        }
    }

    /**
     * Cells holding each tribe's buildings, wonder and walkers (bit 1 << tribe), rebuilt once per
     * tick on demand.
     */
    private occupancy() {
        if (this.maskTick === this.ticks) return;
        this.maskTick = this.ticks;
        this.mask.fill(0);
        for (const b of this.buildings) this.mask[b.i] |= 1 << b.tribe;
        this.tribes.forEach((t, k) => {
            if (t.wonder) this.mask[t.wonder.i] |= 1 << k;
        });
        for (const w of this.walkers) if (!w.dead) this.mask[idx(Math.floor(w.x), Math.floor(w.y))] |= 1 << w.tribe;
    }

    private walkable(i: number) {
        return isLand(this.world, i) && this.world.deco[i] !== DECO_SWAMP;
    }

    /**
     * Breadth-first search over land (water and swamp are walls) from cell `from` to the nearest
     * cell where goal(c) holds. Returns the first cell to step to on that path (the goal itself
     * when adjacent), or -1 when no goal can be reached.
     */
    private pathTo(from: number, goal: (c: number) => boolean): number {
        const seen = this.seen,
            prev = this.prev,
            q = this.queue;
        const stamp = ++this.stamp;
        let head = 0,
            tail = 0;
        q[tail++] = from;
        seen[from] = stamp;
        prev[from] = -1;
        while (head < tail) {
            const c = q[head++];
            if (c !== from && goal(c)) {
                let step = c;
                while (prev[step] !== from) step = prev[step];
                return step;
            }
            const x = c % N,
                y = (c / N) | 0;
            for (const [dx, dy] of NEIGH8) {
                if (!inside(x + dx, y + dy)) continue;
                const j = idx(x + dx, y + dy);
                if (seen[j] === stamp || !this.walkable(j)) continue;
                // No cutting corners: a diagonal step needs both side cells walkable too, or the
                // straight-line walk between cell centres would clip the water.
                if (dx && dy && !(this.walkable(idx(x + dx, y)) && this.walkable(idx(x, y + dy)))) continue;
                seen[j] = stamp;
                prev[j] = c;
                q[tail++] = j;
            }
        }
        return -1;
    }

    private headFor(w: Walker, x: number, y: number) {
        w.tx = Math.min(N - 0.5, Math.max(0.5, x));
        w.ty = Math.min(N - 0.5, Math.max(0.5, y));
    }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Rival skill for world n (core/difficulty.ts). */
export const skillFor = (n: number) => difficulty(n).skill;
