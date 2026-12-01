/**
 * Game — the simulation: two tribes, their settlements and walkers, mana, divine powers, the
 * rival's AI, and the win / loss rule. Pure (no DOM, no three.js), ticked at 20 Hz.
 *
 * Purpose
 *   The rules of the god game, deterministic for a world number, so scripts/check.ts can replay
 *   whole games headless and the view only ever reads state.
 *
 * Operations
 *   - new Game(n, { demo }): world n, three walkers per tribe at their start, AI for the rival
 *     (and for the player's tribe too in demo / attract mode).
 *   - update(dt, ...): fixed 20 Hz ticks; alpha is the fraction into the next tick (view interpolation).
 *   - cast(tribe, power, x, y): spend mana on a power at a cell. Raise, lower and the totem only
 *     work within INFLUENCE of the tribe's own people; the rest reach anywhere.
 *   - setBehaviour(tribe, b): settle (spread out and build), gather (walk to the totem and merge
 *     into one strong walker), fight (seek the nearest enemy).
 *   - Settlements: a walker on buildable land founds a building there. Its level (tent .. castle)
 *     comes from the flat, free land in the 5 × 5 square around it (FLAT_FOR), which sets how many
 *     people it holds and how fast they grow. From cottage level, about half become specialist
 *     buildings (ROLES: temple, armoury, house of healing, granary, watchtower), each with a small
 *     effect (roleOf, capOf). Full buildings send out a walker with half their
 *     people, the kind of walker matching the level. Changing the height under a building ruins
 *     it and its people spill out as a walker.
 *   - Combat: enemy walkers that meet fight until one falls; a walker on an enemy building storms
 *     it, strength against the people inside, and if it wins takes it over. Fighters find the
 *     nearest enemy they can reach over land by breadth-first search (pathToFoe); when none is
 *     reachable the rival god raises a causeway across the water.
 *   - Hazards: water drowns, swamp swallows.
 *   - onEvent(e): build, grow, spawn, clash, die, drown, sink, conquer, ruin, cast, won, lost.
 *
 * Highlights
 *   - Mana income grows with population, so a bigger tribe works more miracles.
 *   - The AI (class Rival) plays by the same cast() rules and costs as the player.
 *
 * See also: core/world.ts (terrain), render/view.ts, main.ts; CONTRIBUTING.md "6. Rules" and "7. Rival AI".
 */
import { hash2, rng } from "./random";
import {
    DECO_NONE,
    DECO_SWAMP,
    flood,
    idx,
    inside,
    isLand,
    lower,
    makeWorld,
    N,
    NEIGH8,
    MAX_SEA,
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
export type Power = "raise" | "lower" | "totem" | "quake" | "swamp" | "volcano" | "flood" | "hero";

export interface PowerInfo {
    id: Power;
    name: string;
    cost: number;
    blurb: string;
}
export const POWERS: PowerInfo[] = [
    { id: "raise", name: "Raise land", cost: 1, blurb: "Lift a column of earth one step; the slopes around follow." },
    {
        id: "lower",
        name: "Lower land",
        cost: 1,
        blurb: "Sink a column one step. Lower it below the sea to make water.",
    },
    { id: "totem", name: "Totem", cost: 0, blurb: "Plant your tribe's totem. Gathering walkers march to it." },
    {
        id: "quake",
        name: "Earthquake",
        cost: 60,
        blurb: "Shake the ground in a wide circle, ruining what stands on it.",
    },
    { id: "swamp", name: "Swamp", cost: 45, blurb: "Turn flat ground to bog. The next walker to step in is lost." },
    { id: "volcano", name: "Volcano", cost: 150, blurb: "Throw up a mountain of rock and boulders." },
    { id: "flood", name: "Flood", cost: 250, blurb: "The sea rises a whole level, everywhere. Low land drowns." },
    {
        id: "hero",
        name: "Champion",
        cost: 120,
        blurb: "Your strongest walker becomes a champion who seeks out battle.",
    },
];
export const powerInfo = (p: Power) => POWERS.find((x) => x.id === p)!;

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
    { id: "temple", name: "Temple", blurb: "Its people's prayers make double mana." },
    { id: "armoury", name: "Armoury", blurb: "Walkers leave it 30% stronger." },
    { id: "healer", name: "House of healing", blurb: "Its people grow 50% faster." },
    { id: "granary", name: "Granary", blurb: "Holds 25% more people." },
    { id: "tower", name: "Watchtower", blurb: "Your reach to raise and lower land extends 3 cells further around it." },
];
export const ROLE_LEVEL = 2;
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

/** Walker kinds: 0..5 from the level of the building they left, 6 a champion. */
export const HERO = 6;
export const MAX_WALKERS = 48;
/** Raise / lower / totem reach (cells, Chebyshev) from your own buildings and walkers. */
export const INFLUENCE = 5;
const MAX_MANA = 500;
const WALK_SPEED = 1.3;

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
    /** Id of the walker it is fighting, or of the building it besieges; 0 = none. */
    foe: number;
    /** Seconds alive (a fresh walker won't rejoin the building it just left). */
    age: number;
    /** Distance walked, for the walk cycle. */
    walked: number;
    dead: boolean;
}

export interface TribeState {
    mana: number;
    behaviour: Behaviour;
    totem: number;
    pop: number;
    stats: { built: number; conquered: number; slain: number; lost: number };
}

export type GameEventType =
    "build" | "grow" | "spawn" | "clash" | "die" | "drown" | "sink" | "conquer" | "ruin" | "cast" | "won" | "lost";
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
    tribes: TribeState[];
    buildings: Building[] = [];
    walkers: Walker[] = [];
    /** Building standing on each cell. */
    at: (Building | null)[] = new Array(N * N).fill(null);
    phase: "play" | "won" | "lost" = "play";
    time = 0;
    alpha = 0;
    onEvent: (e: GameEvent) => void = () => {};
    readonly r: () => number;
    private acc = 0;
    private nextId = 1;
    private ticks = 0;
    private rivals: Rival[] = [];
    /** Walkers per tribe, counted once per tick (and bumped as walkers are sent out). */
    private walking = [0, 0];
    /** Fighters per tribe that found no enemy reachable over land since the rival last looked. */
    stuck = [0, 0];
    // Pathfinding scratch (pathToFoe), allocated once.
    private mask = new Uint8Array(N * N);
    private maskTick = -1;
    private seen = new Uint32Array(N * N);
    private prev = new Int32Array(N * N);
    private queue = new Int32Array(N * N);
    private stamp = 0;

    constructor(n: number, opts: { demo?: boolean } = {}) {
        this.n = n;
        this.world = makeWorld(n);
        this.r = rng(this.world.seed ^ 0x9a3e);
        this.tribes = [0, 1].map((t) => ({
            mana: 40,
            behaviour: "settle" as Behaviour,
            totem: this.world.starts[t],
            pop: 0,
            stats: { built: 0, conquered: 0, slain: 0, lost: 0 },
        }));
        for (const t of [0, 1] as Tribe[]) {
            const s = this.world.starts[t];
            for (let k = 0; k < 3; k++) this.addWalker(t, (s % N) + 0.5, ((s / N) | 0) + 0.5, 5, 0);
        }
        this.rivals.push(new Rival(this, 1, skillFor(n)));
        if (opts.demo) this.rivals.push(new Rival(this, 0, 0.5));
        this.count();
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

    /** Free and flat at i's height: what counts towards a building's level. */
    private flatFree(i: number, h: number) {
        const w = this.world;
        return isLand(w, i) && w.h[i] === h && openDeco(w.deco[i]) && !this.at[i];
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

    /** Land a walker may found a settlement on: empty, and no building within two cells. */
    canBuild(i: number) {
        const w = this.world;
        if (!isLand(w, i) || !openDeco(w.deco[i])) return false;
        const x = i % N,
            y = (i / N) | 0;
        for (let dy = -2; dy <= 2; dy++)
            for (let dx = -2; dx <= 2; dx++) if (inside(x + dx, y + dy) && this.at[idx(x + dx, y + dy)]) return false;
        return true;
    }

    /** Within INFLUENCE of one of the tribe's buildings (watchtowers reach 3 further), walkers or its totem. */
    inInfluence(t: Tribe, x: number, y: number) {
        const near = (cx: number, cy: number, r = INFLUENCE) => Math.max(Math.abs(cx - x), Math.abs(cy - y)) <= r;
        const tt = this.tribes[t].totem;
        if (near(tt % N, (tt / N) | 0)) return true;
        for (const b of this.buildings)
            if (b.tribe === t && near(b.x, b.y, INFLUENCE + (roleOf(b) === "tower" ? 3 : 0))) return true;
        for (const w of this.walkers) if (w.tribe === t && near(Math.floor(w.x), Math.floor(w.y))) return true;
        return false;
    }

    // ---- Powers --------------------------------------------------------------------------------

    /** Why a cast would fail, or "" if it can go ahead. */
    castBlock(t: Tribe, p: Power, x: number, y: number): string {
        if (this.phase !== "play") return "The world is decided";
        if (!inside(x, y)) return "Off the map";
        if (this.tribes[t].mana < powerInfo(p).cost) return "Not enough mana";
        if ((p === "raise" || p === "lower" || p === "totem") && !this.inInfluence(t, x, y))
            return "Too far from your people";
        if (p === "totem" && !isLand(this.world, idx(x, y))) return "The totem needs dry land";
        if (p === "hero" && !this.walkers.some((w) => w.tribe === t && w.kind !== HERO))
            return "No walker to make a champion";
        if (p === "flood" && this.world.sea >= MAX_SEA) return "The sea can rise no higher";
        return "";
    }

    cast(t: Tribe, p: Power, x: number, y: number): boolean {
        if (this.castBlock(t, p, x, y)) return false;
        const w = this.world;
        const changed: number[] = [];
        let ok = true;
        if (p === "raise") ok = raise(w, x, y, changed);
        else if (p === "lower") ok = lower(w, x, y, changed);
        else if (p === "totem") this.tribes[t].totem = idx(x, y);
        else if (p === "quake") quake(w, x, y, this.r, changed);
        else if (p === "volcano") volcano(w, x, y, this.r, changed);
        else if (p === "swamp") ok = swamp(w, x, y, this.r, (i) => !!this.at[i]) > 0;
        else if (p === "flood") {
            ok = flood(w);
            for (const b of [...this.buildings]) if (!isLand(w, b.i)) this.ruin(b);
        } else if (p === "hero") {
            let best: Walker | null = null;
            for (const k of this.walkers) if (k.tribe === t && k.kind !== HERO && (!best || k.str > best.str)) best = k;
            if (best) ((best.kind = HERO), (best.str += 30));
            ok = !!best;
        }
        if (!ok) return false;
        for (const i of changed) {
            const b = this.at[i];
            if (b) this.ruin(b);
        }
        this.tribes[t].mana -= powerInfo(p).cost;
        this.emit("cast", t, x, y, p);
        return true;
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
        if (this.phase !== "play") {
            this.time += TICK;
            return;
        }
        this.time += TICK;
        this.ticks++;
        for (const rv of this.rivals) rv.tick();
        if (this.ticks % 20 === 0) for (const b of this.buildings) this.relevel(b);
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

    private count() {
        for (const t of this.tribes) t.pop = 0;
        const prayer = [0, 0];
        for (const b of this.buildings) {
            this.tribes[b.tribe].pop += b.pop;
            if (roleOf(b) === "temple") prayer[b.tribe] += b.pop;
        }
        for (const w of this.walkers) this.tribes[w.tribe].pop += w.str;
        // Mana from people; a temple's people count twice.
        this.tribes.forEach((t, i) => {
            t.mana = Math.min(MAX_MANA, t.mana + TICK * Math.min(8, 1 + (t.pop + prayer[i]) * 0.01));
        });
    }

    private checkEnd() {
        const alive = (t: Tribe) =>
            this.buildings.some((b) => b.tribe === t) || this.walkers.some((w) => w.tribe === t);
        if (!alive(1)) ((this.phase = "won"), this.emit("won", 0, 0, 0));
        else if (!alive(0)) ((this.phase = "lost"), this.emit("lost", 1, 0, 0));
    }

    private relevel(b: Building) {
        const lv = levelFor(this.flatAround(b.i));
        if (lv > b.level) this.emit("grow", b.tribe, b.x + 0.5, b.y + 0.5);
        b.level = lv;
        b.pop = Math.min(b.pop, capOf(b));
    }

    private grow(b: Building) {
        const L = LEVELS[b.level];
        const cap = capOf(b);
        b.pop = Math.min(cap, b.pop + L.grow * TICK * (roleOf(b) === "healer" ? 1.5 : 1));
        const beh = this.tribes[b.tribe].behaviour;
        // Gathering empties the settlements faster (half-full ones send people to the totem).
        const full = beh === "gather" ? cap * 0.5 : cap;
        if (b.pop < full - 1e-6 || this.walking[b.tribe] >= MAX_WALKERS) return;
        const str = Math.max(1, Math.floor(b.pop / 2));
        b.pop -= str;
        this.walking[b.tribe]++;
        this.addWalker(b.tribe, b.x + 0.5, b.y + 0.5, str * (roleOf(b) === "armoury" ? 1.3 : 1), b.level);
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
            w.str -= TICK * power(o);
            o.str -= TICK * power(w);
            if (o.str <= 0) (this.die(o, "die"), this.tribes[w.tribe].stats.slain++);
            if (w.str <= 0) (this.die(w, "die"), this.tribes[o.tribe].stats.slain++);
            return;
        }
        w.foe = 0;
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
        if (beh === "gather") {
            const tt = this.tribes[w.tribe].totem;
            const tx = (tt % N) + 0.5,
                ty = ((tt / N) | 0) + 0.5;
            if (Math.hypot(tx - w.x, ty - w.y) < 0.7) {
                // At the totem: merge with everyone else already there.
                for (const o of this.walkers)
                    if (o !== w && !o.dead && o.tribe === w.tribe && Math.hypot(o.x - w.x, o.y - w.y) < 0.7) {
                        w.str += o.str;
                        w.kind = Math.max(w.kind, o.kind);
                        o.dead = true;
                    }
                return;
            }
            return this.headFor(w, tx, ty);
        }
        if (beh === "fight") {
            // Step along the shortest land path to the nearest enemy; none reachable: note it
            // (the rival god bridges the water) and settle meanwhile.
            const next = this.pathToFoe(idx(cx, cy), w.tribe);
            if (next >= 0) return this.headFor(w, (next % N) + 0.5, ((next / N) | 0) + 0.5);
            this.stuck[w.tribe]++;
        }
        const here = idx(cx, cy);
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

    /** Cells holding each tribe's buildings and walkers (bit 1 << tribe), rebuilt once per tick on demand. */
    private occupancy() {
        if (this.maskTick === this.ticks) return;
        this.maskTick = this.ticks;
        this.mask.fill(0);
        for (const b of this.buildings) this.mask[b.i] |= 1 << b.tribe;
        for (const w of this.walkers) if (!w.dead) this.mask[idx(Math.floor(w.x), Math.floor(w.y))] |= 1 << w.tribe;
    }

    private walkable(i: number) {
        return isLand(this.world, i) && this.world.deco[i] !== DECO_SWAMP;
    }

    /**
     * Breadth-first search over land (water and swamp are walls) from cell `from` to the nearest
     * cell holding an enemy of tribe t. Returns the first cell to step to on that path (the enemy's
     * own cell when adjacent), or -1 when no enemy can be reached.
     */
    private pathToFoe(from: number, t: Tribe): number {
        this.occupancy();
        const foe = 1 << (1 - t),
            seen = this.seen,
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
            if (c !== from && this.mask[c] & foe) {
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

/** Damage per second a walker deals: stronger walkers, tougher kinds and champions hit harder. */
const power = (w: Walker) => 2 + w.str * 0.25 + w.kind * 0.5 + (w.kind === HERO ? 6 : 0);

/** Rival skill for world n: 0.15 on the first world, rising to 1 by world 15. */
export const skillFor = (n: number) => Math.min(1, 0.15 + n * 0.06);

/**
 * The rival god. Every think period it flattens land around one of its settlements, maybe
 * works a miracle on the enemy's best settlement, and picks a behaviour from the balance of
 * power. Skill (0..1) sets how often it thinks, how much it does, and how aggressive it is.
 */
export class Rival {
    private next = 2;
    /** Earliest time the behaviour may change again. */
    private until = 0;
    private g: Game;
    private t: Tribe;
    private skill: number;
    // No parameter properties: Node's type stripping (scripts/check.ts) can't run them.
    constructor(g: Game, t: Tribe, skill: number) {
        this.g = g;
        this.t = t;
        this.skill = skill;
    }

    tick() {
        const g = this.g;
        if (g.time < this.next) return;
        this.next = g.time + 2.4 - this.skill * 1.4;
        const r = g.r;
        const me = g.tribes[this.t],
            foe = g.tribes[1 - this.t];
        const mine = g.buildings.filter((b) => b.tribe === this.t);
        // Far ahead (3 × the enemy's people): stop building up and spend every think on miracles,
        // so the war ends instead of grinding on against the last scattered settlements.
        const dominant = me.pop > foe.pop * 3;
        // Flatten: bring a neighbour of one settlement to its height.
        for (let k = 0; k < (dominant ? 0 : 1 + Math.round(this.skill * 3)) && mine.length; k++) {
            const b = mine[Math.floor(r() * mine.length)];
            const x = b.x + Math.round((r() - 0.5) * 4.99),
                y = b.y + Math.round((r() - 0.5) * 4.99);
            if (!inside(x, y) || g.at[idx(x, y)]) continue;
            const h = g.world.h[idx(x, y)];
            if (h < g.world.h[b.i]) g.cast(this.t, "raise", x, y);
            else if (h > g.world.h[b.i]) g.cast(this.t, "lower", x, y);
        }
        // Miracles against the enemy's best settlement (any of them, when dominant).
        const theirs = g.buildings.filter((b) => b.tribe !== this.t);
        if (theirs.length && (dominant || r() < 0.1 + this.skill * 0.3)) {
            const target = dominant
                ? theirs[Math.floor(r() * theirs.length)]
                : theirs.reduce((a, b) => (b.level > a.level ? b : a));
            const options: Power[] = ["swamp", "quake"];
            if (this.skill > 0.35) options.push("volcano");
            if (this.skill > 0.6 && g.world.sea < 2) options.push("flood");
            const p = options[Math.floor(r() * options.length)];
            if (me.mana >= powerInfo(p).cost + (dominant ? 0 : 30)) g.cast(this.t, p, target.x, target.y);
        }
        if (this.skill > 0.4 && me.mana > 200 && r() < 0.2) g.cast(this.t, "hero", 0, 0);
        // Fighters who can't reach the enemy over land: raise a causeway across the water, from the
        // settlement nearest the enemy toward the nearest enemy settlement or walker.
        const targets = [
            ...theirs.map((o) => ({ x: o.x, y: o.y })),
            ...g.walkers.filter((k) => k.tribe !== this.t).map((k) => ({ x: Math.floor(k.x), y: Math.floor(k.y) })),
        ];
        if (g.stuck[this.t] > 0 && mine.length && targets.length) {
            let best = Infinity,
                a = mine[0],
                b = targets[0];
            for (const m of mine)
                for (const o of targets) {
                    const d = Math.hypot(o.x - m.x, o.y - m.y);
                    if (d < best) ((best = d), (a = m), (b = o));
                }
            const steps = Math.ceil(best);
            for (let k = 1; k < steps; k++) {
                const x = Math.round(a.x + ((b.x - a.x) * k) / steps),
                    y = Math.round(a.y + ((b.y - a.y) * k) / steps);
                if (!isLand(g.world, idx(x, y))) {
                    g.cast(this.t, "raise", x, y);
                    break;
                }
            }
        }
        g.stuck[this.t] = 0;
        // Behaviour from the balance of power: settle until strong enough, then (if skilled) gather
        // an army at the totem for a while before sending it to fight.
        if (g.time < this.until) return;
        const strong = me.pop > foe.pop * (1.7 - this.skill * 0.7) && g.walkerCount(this.t) >= 4;
        if (me.behaviour === "settle" && strong) {
            const gather = this.skill > 0.45;
            // The totem goes at the settlement nearest the enemy, so the army forms at the front.
            const front = (b: Building) =>
                Math.min(...g.buildings.filter((o) => o.tribe !== this.t).map((o) => Math.hypot(o.x - b.x, o.y - b.y)));
            if (gather && mine.length) {
                const f = mine.reduce((a, b) => (front(b) < front(a) ? b : a));
                g.cast(this.t, "totem", f.x, f.y);
            }
            g.setBehaviour(this.t, gather ? "gather" : "fight");
            this.until = g.time + (gather ? 15 : 40);
        } else if (me.behaviour === "gather") {
            g.setBehaviour(this.t, "fight");
            this.until = g.time + 40;
        } else if (me.pop < foe.pop * 2.5) {
            // Far ahead: keep the pressure on. Otherwise go back to building up.
            g.setBehaviour(this.t, "settle");
            this.until = g.time + 30 - this.skill * 15;
        }
    }
}
