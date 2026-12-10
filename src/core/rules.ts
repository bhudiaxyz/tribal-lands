/**
 * Rules — the god game's tables, types and tuning constants: powers, settlement levels and
 * specialist roles, eras, walkers, wonders, alignment and the events the Game reports.
 *
 * Purpose
 *   The shared vocabulary of the rules, apart from the simulation (core/game.ts), so the HUD,
 *   menus, input and models import what they show without pulling in the Game, and every
 *   number the rules and their descriptions share is named once here.
 *
 * Operations
 *   - POWERS / powerInfo(p), NEAR_POWERS: the twelve miracles (cost, key, alignment shift, wrath).
 *   - LEVELS, FLAT_FOR / levelFor(flat): tent .. castle by flat free land around.
 *   - ROLES / roleFor(i, seed) / roleOf(b) / capOf(b), ROLE_LEVEL, ADJ, and the role effects
 *     (TEMPLE_*, ARMOURY_STR, HEALER_GROW, HEALED_GROW, GRANARY_CAP, TOWER_*); their blurbs are
 *     written from the same constants.
 *   - ERAS; HERO, HERO_STR, MAX_WALKERS, WALK_SPEED, INFLUENCE, MAX_MANA, WONDER_GOAL, WONDER_GUARD,
 *     BANNER_NEAR, BLESS_*, FOOD_*, ALIGN_*, CONVERT_*, KIND_GROW, WRATH_*, MANA_*, HERO_STORM,
 *     MEET_R, MUSTER_R, WONDER_R, FLAT_R, BUILD_GAP, WARCHEST_MANA; TICK (20 Hz), SLOW_TICKS (the
 *     once-a-second rules), RETHINK_TICKS.
 *   - PLAYER / RIVAL: the two tribes' ids.
 *   - Types: Tribe, Behaviour, Power, Building, Walker, Wonder, TribeState, GameEvent.
 *
 * Highlights
 *   - Pure data and tiny helpers: no DOM, no three.js, no Game (scripts/check.ts runs it headless).
 *
 * See also: core/game.ts (the simulation), core/rival.ts, ui/menu.ts (How to play reads the
 * blurbs); CONTRIBUTING.md "3. Architecture" (constants) and "6. Rules".
 */
import { clamp } from "./math";
import { hash2 } from "./noise";
import { type Biome, xOf, yOf } from "./world";

export const TICK = 1 / 20;
/** Game seconds between samples of both tribes' people (Game.history, the end-of-world chart). */
export const HISTORY_S = 5;
export type Tribe = 0 | 1;
/** The player's tribe (Dawn) and the rival god's (Dusk); demo / attract mode gives both to the AI. */
export const PLAYER: Tribe = 0,
    RIVAL: Tribe = 1;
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
export const NEAR_POWERS = new Set<Power>(["raise", "lower", "flatten", "totem", "wonder"]);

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
/** Specialist effects (see Game.grow, count, reachOf; capOf). */
export const TEMPLE_PER_HOME = 0.25,
    TEMPLE_HOMES = 4,
    ARMOURY_STR = 1.3,
    HEALER_GROW = 1.5,
    HEALED_GROW = 1.2,
    GRANARY_CAP = 1.25,
    TOWER_REACH = 3,
    TOWER_HILL_REACH = 5;
const pct = (k: number) => `${Math.round((k - 1) * 100)}%`;
export const ROLES: RoleInfo[] = [
    { id: "home", name: "Home", blurb: "An ordinary settlement." },
    {
        id: "temple",
        name: "Temple",
        blurb: `Its people's prayers make double mana, ${TEMPLE_PER_HOME * 100}% more for each home around it (up to ${TEMPLE_HOMES}).`,
    },
    {
        id: "armoury",
        name: "Armoury",
        blurb: `Walkers leave it ${pct(ARMOURY_STR)} stronger, unless another armoury quarrels nearby.`,
    },
    {
        id: "healer",
        name: "House of healing",
        blurb: `Its people grow ${pct(HEALER_GROW)} faster, and the homes around it ${pct(HEALED_GROW)}.`,
    },
    { id: "granary", name: "Granary", blurb: `Holds ${pct(GRANARY_CAP)} more people.` },
    {
        id: "tower",
        name: "Watchtower",
        blurb: `Your reach to shape land extends ${TOWER_REACH} cells further around it, ${TOWER_HILL_REACH} from a hilltop.`,
    },
];
export const ROLE_LEVEL = 2;
/** Neighbourhood (cells, Chebyshev) for adjacency bonuses. */
export const ADJ = 3;
/** The role a settlement on cell i takes once it reaches ROLE_LEVEL: half are homes. */
export function roleFor(i: number, seed: number): Role {
    const r = hash2(xOf(i), yOf(i), seed ^ 0x701e);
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
export const BANNER_NEAR = 3;
/** Mana a tribe can hold (the HUD bar is full here). */
export const MAX_MANA = 500;
/** Walker speed, cells per second (champions half as fast again). */
export const WALK_SPEED = 1.3;
/** Seconds a Blessing lasts, and its radius. */
export const BLESS_S = 30,
    BLESS_R = 4;
/** A Blessing multiplies growth by BLESS_GROW and walkers' strength in it by BLESS_HEAL. */
export const BLESS_GROW = 2,
    BLESS_HEAL = 1.25;
// ---- Holy sites (core/world.ts SITES) ----
/** Fog of war (core/difficulty.ts fog): the player's settlements and walkers uncover the land within FOG_R cells (Chebyshev), for good. */
export const FOG_R = 6;
/** A tribe holds a holy site while it alone has a settlement within SITE_R cells (Chebyshev). */
export const SITE_R = 3;
/** Each held site adds SITE_MANA mana a second (beyond the population cap), and reach SITE_REACH round it. */
export const SITE_MANA = 1.5,
    SITE_REACH = 4;

// ---- Weather ----
export type WeatherKind = "rain" | "snow" | "ash" | "sand";
/**
 * Weather per biome: what falls, and how often: it comes while a slow wave of period WEATHER_S
 * is above `often` (-1 always .. 1 never). weatherAt gives its strength, 0..1.
 */
export const WEATHER_S = 170;
export const WEATHER: Record<Biome, { kind: WeatherKind; often: number }> = {
    meadow: { kind: "rain", often: 0.25 },
    dunes: { kind: "sand", often: 0.55 },
    frost: { kind: "snow", often: -0.1 },
    ember: { kind: "ash", often: -0.5 },
};
export const weatherAt = (biome: Biome, time: number) => {
    const o = WEATHER[biome].often;
    return clamp(((Math.sin((time / WEATHER_S) * Math.PI * 2) - o) / (1 - o)) * 1.6, 0, 1);
};
/** Weather this strong is announced (a "weather" event). */
export const WEATHER_ON = 0.3;
/** At full strength: rain adds RAIN_GROW growth, ash takes ASH_GROW off, sand slows walkers by SAND_SLOW. */
export const RAIN_GROW = 0.3,
    ASH_GROW = 0.25,
    SAND_SLOW = 0.35;
/**
 * Snow at ICE_AT or more freezes the sea next to the land, for walkers only (nothing is built on
 * ice); below ICE_AT + ICE_THIN the ice is thin and walkers won't step onto it, and below ICE_AT it
 * melts, drowning anyone still on it.
 */
export const ICE_AT = 0.55,
    ICE_THIN = 0.1;
/** What each weather does, for the message when it comes and How to play. */
export const WEATHER_NOTE: Record<WeatherKind, string> = {
    rain: `Rain: settlements grow up to ${pct(1 + RAIN_GROW)} faster`,
    sand: `Sandstorm: walkers slow by up to ${pct(1 + SAND_SLOW)}`,
    snow: "Snow: in heavy snow the shore freezes, and walkers can cross the ice",
    ash: `Ashfall: settlements grow up to ${pct(1 + ASH_GROW)} slower`,
};

/** Food patches within ADJ that count, and the growth each adds (5%: up to +25%). */
export const FOOD_MAX = 5,
    FOOD_GROWTH = 0.05;
/** Alignment beyond which a tribe counts as benevolent / wrathful. */
export const ALIGN_ON = 0.35;
/** Benevolent tribes grow KIND_GROW faster; wrathful ones pay WRATH_DISCOUNT for warlike miracles and hit WRATH_HIT harder. */
export const KIND_GROW = 1.15,
    WRATH_DISCOUNT = 0.85,
    WRATH_HIT = 1.25;
/** Alignment fades towards neutral by ALIGN_FADE a second, and gains ALIGN_GROW each time a settlement grows a level. */
export const ALIGN_FADE = 0.004,
    ALIGN_GROW = 0.004;
/**
 * A benevolent tribe's pull: a small enemy settlement (level 1 or less) within CONVERT_R cells
 * (Chebyshev) of one of its settlements of CONVERT_LEVEL or more may defect, each second with
 * chance CONVERT_RATE × alignment.
 */
export const CONVERT_LEVEL = 4,
    CONVERT_R = 5,
    CONVERT_RATE = 0.02;
/** Mana a second: 1 + MANA_PER_POP per person (and prayer), at most MANA_RATE_MAX, plus held sites. */
export const MANA_PER_POP = 0.01,
    MANA_RATE_MAX = 8;
/** Strength a walker gains when it becomes a champion (the Champion power, the champion challenge). */
export const HERO_STR = 30;
/** A champion storming a settlement counts this many times its strength. */
export const HERO_STORM = 2;
/** Walkers fight an enemy within MEET_R cells (each axis); gather at the totem within MUSTER_R, at a wonder within WONDER_R. */
export const MEET_R = 0.6,
    MUSTER_R = 0.7,
    WONDER_R = 1.6;
/** Cells (Chebyshev) round a cell whose flat land a settlement counts (FLAT_FOR), and kept free of other settlements. */
export const FLAT_R = 2,
    BUILD_GAP = 2;
/** The rival's mana on a war chest challenge world (core/difficulty.ts CHALLENGES). */
export const WARCHEST_MANA = 400;
/** Slow rules (levels, alignment, holy sites, fog, the end) run once a second; fighters rethink every RETHINK_TICKS. */
export const SLOW_TICKS = Math.round(1 / TICK),
    RETHINK_TICKS = 2 * SLOW_TICKS;
/** Flatten is refused this close (cells, Chebyshev) to any wonder: its spread could topple it. */
export const WONDER_GUARD = 3;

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
export const capOf = (b: Building) => LEVELS[b.level].cap * (roleOf(b) === "granary" ? GRANARY_CAP : 1);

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
    | "lost"
    | "weather"
    | "thaw"
    | "taunt"
    | "site"
    | "hold"
    | "behave";
export interface GameEvent {
    type: GameEventType;
    tribe: Tribe;
    x: number;
    y: number;
    power?: Power;
    /** The walker, for die / drown / sink. */
    id?: number;
    /** What the rival god says, for taunt. */
    text?: string;
}
