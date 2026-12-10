/**
 * check — headless asserts for worlds, terraforming, rules and the AI. `npm run check`.
 *
 * Purpose
 *   The test suite (there is no framework): every check here is deterministic and runs the pure
 *   core (world.ts, game.ts) and the GPU tier rules without a browser.
 *
 * Operations
 *   - Worlds 0..39: land share, the one-step rule, two separate land starts.
 *   - Terraforming: raise / lower / quake / volcano keep the one-step rule; raise then lower restores.
 *   - Rules: settlement levels from flat land, ruin on height change, combat, influence and mana,
 *     undergrowth (never blocks building), specialist roles, fighters' pathfinding round water.
 *   - Games: replays are deterministic; AI vs AI games grow both tribes; a strong rival beats an
 *     idle player on at least 6 of 8 worlds within 30 minutes.
 *   - The daily world, difficulty modes, stars and band challenges.
 *   - New systems: flatten, the war banner, adjacency, eras, wonders, alignment, blessing, food,
 *     overlays (they match the rules), the difficulty curve.
 *   - Tiers: classifyGpu against real renderer strings, including 2016-18 phones (very-low).
 *
 * See also: CONTRIBUTING.md "12. Checks and tooling".
 */
import { Game } from "../src/core/game.ts";
import {
    capOf,
    ERAS,
    FOOD_GROWTH,
    FOOD_MAX,
    LEVELS,
    PLAYER,
    levelFor,
    powerInfo,
    roleFor,
    roleOf,
    RIVAL,
    ROLES,
    TICK,
    HISTORY_S,
    WEATHER,
    WEATHER_S,
} from "../src/core/rules.ts";
import {
    DECO_FLORA,
    DECO_FOOD,
    DECO_NONE,
    DECO_TREE,
    firstStep,
    idx,
    lower,
    makeWorld,
    MAX_H,
    N,
    NEIGH8,
    quake,
    raise,
    relax,
    volcano,
    inside,
    xOf,
    yOf,
    cellAt,
    type World,
} from "../src/core/world.ts";
import { rng } from "../src/core/math.ts";
import { PERSONAS, personaFor } from "../src/core/rival.ts";
import { addLocalScore, LOCAL_MAX, localQualifies, save } from "../src/store/local_scores.ts";
import { classifyGpu, TIER_SETTINGS } from "../src/render/tier.ts";
import {
    bandName,
    challengeFor,
    dailyN,
    BOONS,
    boonsFor,
    GOAL_HOLD,
    GOAL_RAID,
    goalFor,
    difficulty,
    worldSize,
    MODES,
    rivalUses,
    STAR_LOSSES,
    scoreFor,
    starsFor,
    todaySeed,
    WORLD_SIZE,
} from "../src/core/difficulty.ts";

let failed = 0;
function ok(cond: unknown, msg: string) {
    if (!cond) {
        failed++;
        console.error("FAIL", msg);
    }
}

function oneStep(w: World) {
    for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++)
            for (const [dx, dy] of NEIGH8)
                if (inside(x + dx, y + dy) && Math.abs(w.h[idx(x, y)] - w.h[idx(x + dx, y + dy)]) > 1) return false;
    return true;
}

// ---- Worlds ----
for (let n = 0; n < 40; n++) {
    const w = makeWorld(n);
    let land = 0;
    for (const v of w.h) if (v > w.sea) land++;
    ok(land / (N * N) > 0.3 && land / (N * N) < 0.7, `world ${n}: land share ${(land / (N * N)).toFixed(2)}`);
    ok(oneStep(w), `world ${n}: one-step rule`);
    ok(w.h[w.starts[0]] > 0 && w.h[w.starts[1]] > 0, `world ${n}: starts on land`);
    const d = Math.hypot((w.starts[0] % N) - (w.starts[1] % N), ((w.starts[0] / N) | 0) - ((w.starts[1] / N) | 0));
    ok(d > N * 0.35, `world ${n}: starts ${d.toFixed(1)} apart`);
    ok(Math.max(...w.h) <= MAX_H, `world ${n}: max height`);
    ok(/^[A-Z][a-z]+$/.test(w.name), `world ${n}: name ${w.name}`);
}
ok(makeWorld(7).h.join() === makeWorld(7).h.join(), "worlds are deterministic");

// ---- Terraforming ----
{
    const w = makeWorld(3);
    const r = rng(5);
    for (let k = 0; k < 400; k++) {
        const x = Math.floor(r() * N),
            y = Math.floor(r() * N);
        const op = r();
        if (op < 0.4) raise(w, x, y);
        else if (op < 0.8) lower(w, x, y);
        else if (op < 0.9) quake(w, x, y, r, []);
        else volcano(w, x, y, r, []);
    }
    ok(oneStep(w), "terraforming keeps the one-step rule");
    const h = new Uint8Array(N * N).fill(5);
    h[idx(10, 10)] = 0;
    relax(h);
    ok(h[idx(11, 10)] === 1 && h[idx(12, 10)] === 2, "relax lowers peaks into slopes");
    const flat = makeWorld(3);
    flat.h.fill(3);
    const changed: number[] = [];
    raise(flat, 20, 20, changed);
    ok(changed.length === 1 && flat.h[idx(20, 20)] === 4, "raising flat land moves one column");
    raise(flat, 20, 20, changed);
    ok(flat.h[idx(21, 20)] === 4 && flat.h[idx(22, 20)] === 3, "a second raise drags the neighbours");
}

// ---- Routes (core/world.ts firstStep: walkers' pathfinding) ----
{
    makeWorld(3);
    const at = idx(17, 23);
    ok(xOf(at) === 17 && yOf(at) === 23, "xOf / yOf invert idx");
    ok(cellAt(17.99, 23.01) === at && cellAt(17, 23) === at, "cellAt floors a position to its cell");
    const cheb = (a: number, b: number) => Math.max(Math.abs(xOf(a) - xOf(b)), Math.abs(yOf(a) - yOf(b)));
    const all = () => true;
    const from = idx(2, 2),
        goal = idx(6, 2);
    const s1 = firstStep(from, all, (c) => c === goal);
    ok(cheb(s1, from) === 1 && cheb(s1, goal) === 3, "a first step lies on a shortest route");
    ok(
        firstStep(
            from,
            (c) => xOf(c) !== 4,
            (c) => c === goal
        ) === -1,
        "a wall with no gap: no route"
    );
    const gap = firstStep(
        from,
        (c) => xOf(c) !== 4 || yOf(c) === 9,
        (c) => c === goal
    );
    ok(gap >= 0 && yOf(gap) >= 2, "a wall with a gap: the route heads for it");
    // Two blocked side cells: the diagonal between them is not taken.
    const sides = new Set([idx(3, 2), idx(2, 3)]);
    const s2 = firstStep(
        from,
        (c) => !sides.has(c),
        (c) => c === idx(3, 3)
    );
    ok(s2 >= 0 && s2 !== idx(3, 3), "no cutting a corner between two blocked cells");
}

// ---- Rules ----
ok(levelFor(0) === 0 && levelFor(4) === 1 && levelFor(24) === 5 && levelFor(13) === 2, "levels from flat land");
{
    const g = new Game(0);
    g.world.h.fill(3);
    g.world.deco.fill(0);
    g.walkers = [];
    // A walker on flat open land founds a castle-sized settlement.
    (g as any).addWalker(0, 20.5, 20.5, 10, 0);
    (g as any).addWalker(1, N - 7.5, N - 7.5, 10, 0);
    for (let i = 0; i < 40; i++) g.update(TICK);
    const b0 = g.buildings.find((b) => b.tribe === 0);
    ok(b0 && b0.level === 5, `flat land founds a castle (got ${b0?.level})`);
    // Raising the column under it ruins it and spills a walker.
    if (b0) {
        g.tribes[0].mana = 100;
        const before = g.walkers.length;
        ok(g.cast(0, "raise", b0.x, b0.y), "raise under own building");
        ok(!g.buildings.includes(b0) && g.walkers.length === before + 1, "ruined building spills a walker");
    }
    ok(!g.cast(0, "raise", 2, 2), "raise out of influence is refused");
    ok(g.castBlock(0, "raise", 2, 2) === "Too far from your people", "influence message");
    g.tribes[0].mana = 0;
    ok(!g.cast(0, "quake", 30, 30), "quake without mana is refused");
}
{
    // Two walkers meet: the stronger survives, weakened.
    const g = new Game(0);
    g.world.h.fill(3);
    g.world.deco.fill(0);
    g.walkers = [];
    const a = (g as any).addWalker(0, 20.5, 20.5, 20, 0);
    const b = (g as any).addWalker(1, 20.7, 20.5, 8, 0);
    a.age = b.age = -100; // don't settle
    for (let i = 0; i < 200 && !b.dead; i++) g.update(TICK);
    ok(b.dead && !a.dead && a.str < 20, `stronger walker wins (a ${a.str.toFixed(1)}, b dead ${b.dead})`);
}

{
    // Undergrowth never blocks building; trees do. Founding clears the undergrowth.
    const g = new Game(0);
    g.world.h.fill(3);
    g.world.deco.fill(DECO_FLORA);
    g.walkers = [];
    const i = idx(20, 20);
    ok(g.canBuild(i) && g.flatAround(i) === 24, "undergrowth counts as open, flat land");
    g.world.deco[i] = DECO_TREE;
    ok(!g.canBuild(i), "trees block building");
    g.world.deco[i] = DECO_FLORA;
    (g as any).addWalker(0, 20.5, 20.5, 10, 0);
    (g as any).addWalker(1, N - 7.5, N - 7.5, 10, 0);
    for (let k = 0; k < 40; k++) g.update(TICK);
    const built = g.buildings.find((b) => b.tribe === 0);
    ok(built && g.world.deco[built.i] === DECO_NONE, "founding clears the undergrowth");
}
{
    // Specialist roles: half homes, every role appears, effects apply from ROLE_LEVEL.
    const roles = new Map<string, number>();
    for (let i = 0; i < N * N; i++) roles.set(roleFor(i, 99), (roles.get(roleFor(i, 99)) ?? 0) + 1);
    ok((roles.get("home") ?? 0) > N * N * 0.4 && roles.size === ROLES.length, `role spread ${[...roles].join(" ")}`);
    const b = { id: 1, tribe: 0 as const, i: 0, x: 0, y: 0, level: 1, pop: 0, role: "granary" as const };
    ok(roleOf(b) === "home" && capOf(b) === LEVELS[1].cap, "roles wait for ROLE_LEVEL");
    const big = { ...b, level: 3 };
    ok(roleOf(big) === "granary" && capOf(big) === LEVELS[3].cap * 1.25, "a granary holds a quarter more");
}
{
    // Fighters path round water to reach the enemy; with no land route they report being stuck.
    const g = new Game(0);
    g.world.h.fill(3);
    g.world.deco.fill(0);
    for (let y = 0; y < N; y++) if (y !== 5) g.world.h[idx(24, y)] = 0; // a channel with one ford
    g.walkers = [];
    const a = (g as any).addWalker(0, 20.5, 30.5, 30, 3);
    const e = (g as any).addWalker(1, 28.5, 30.5, 5, 0);
    a.age = e.age = -100;
    g.setBehaviour(0, "fight");
    g.setBehaviour(1, "fight");
    for (let k = 0; k < 6000 && !e.dead; k++) g.update(TICK);
    ok(e.dead && !a.dead, "a fighter walks round by the ford to reach its foe");
    g.world.h[idx(24, 5)] = 0;
    const e2 = (g as any).addWalker(1, a.x < 24 ? 28.5 : 20.5, 30.5, 5, 0); // across the water from the fighter
    e2.age = -100;
    for (let k = 0; k < 100; k++) g.update(TICK);
    ok(g.stuck[0] > 0, "no land route: the fighter reports it");
}

// ---- New systems ----
/** A level, empty test world with no walkers: a sandbox for one rule at a time. */
function sandbox(n = 0) {
    const g = new Game(n);
    g.world.h.fill(3);
    g.world.deco.fill(0);
    g.walkers = [];
    return g;
}
const add = (g: Game, t: 0 | 1, x: number, y: number, str: number, kind = 0) => {
    const w = (g as any).addWalker(t, x + 0.5, y + 0.5, str, kind);
    w.age = -100; // never settles by itself
    return w;
};
const put = (g: Game, t: 0 | 1, x: number, y: number, level: number, role: string, pop = 10) => {
    const b = { id: 1000 + x * 100 + y, tribe: t, i: idx(x, y), x, y, level, pop, role } as any;
    g.at[b.i] = b;
    g.buildings.push(b);
    return b;
};
{
    // Flatten levels the 3 × 3 to the centre's height, 1 mana a step.
    const g = sandbox();
    add(g, 0, 20, 20, 5);
    for (const [dx, dy] of NEIGH8) g.world.h[idx(20 + dx, 20 + dy)] = dx > 0 ? 4 : 2;
    relax(g.world.h);
    g.tribes[0].mana = 100;
    ok(g.cast(0, "flatten", 20, 20), "flatten casts");
    ok(
        NEIGH8.every(([dx, dy]) => g.world.h[idx(20 + dx, 20 + dy)] === 3),
        "flatten levels the 3 × 3"
    );
    ok(g.tribes[0].mana < 100 && g.tribes[0].mana >= 100 - 30, `flatten costs per step (${100 - g.tribes[0].mana})`);
    ok(oneStep(g.world), "flatten keeps the one-step rule");
}
{
    // The war banner: fighters rally to it before seeking the enemy, then are free to fight.
    const g = sandbox();
    const a = add(g, 0, 10, 10, 20, 3);
    add(g, 1, 10, N - 8, 5);
    g.setBehaviour(0, "fight");
    g.tribes[0].mana = 10;
    ok(g.cast(0, "banner", N - 8, 10), "plant a banner");
    for (let k = 0; k < 600 && a.rally < 0; k++) g.update(TICK);
    ok(
        a.rally === idx(N - 8, 10) && Math.hypot(a.x - (N - 7.5), a.y - 10.5) < 4.5,
        "fighters rally at the banner first"
    );
    ok(g.cast(0, "banner", N - 8, 10) && g.tribes[0].banner === -1, "tapping the banner again lowers it");
}
{
    // Adjacency: temples pray harder among homes, rival armouries cancel out, healers speed homes.
    const g = sandbox();
    const temple = put(g, 0, 20, 20, 3, "temple", 30);
    put(g, 0, 22, 20, 3, "home");
    put(g, 0, 20, 22, 3, "home");
    const arm1 = put(g, 0, 30, 30, 3, "armoury"),
        arm2 = put(g, 0, 32, 30, 3, "armoury");
    put(g, 0, 10, 10, 3, "healer");
    const tended = put(g, 0, 12, 10, 3, "home");
    (g as any).neighbours();
    ok(temple.adj === 2, `a temple counts its homes (${temple.adj})`);
    ok(arm1.rival && arm2.rival, "two armouries close together quarrel");
    ok(tended.healed, "a house of healing tends the homes around it");
    const m0 = g.tribes[0].mana;
    (g as any).count();
    const withHomes = g.tribes[0].mana - m0;
    temple.adj = 0;
    const m1 = g.tribes[0].mana;
    (g as any).count();
    ok(withHomes > g.tribes[0].mana - m1, "homes around a temple raise mana");
}
{
    // Eras rise with the peak population, never fall, and send stronger walkers out.
    const g = sandbox();
    add(g, 0, 5, 5, ERAS[1].pop + 10);
    add(g, 1, N - 8, N - 8, 5);
    (g as any).count();
    ok(g.tribes[0].era === 1, "Bronze age at its population");
    g.walkers[0].str = 1;
    (g as any).count();
    ok(g.tribes[0].era === 1, "eras never fall back");
}
{
    // A wonder: founded on level 3 × 3 ground, built by gathering walkers, wins the world.
    const g = sandbox();
    add(g, 1, N - 8, N - 8, 5);
    for (let k = 0; k < 6; k++) add(g, 0, 18 + k, 22, 150);
    g.tribes[0].mana = 300;
    ok(g.cast(0, "wonder", 20, 20), "found a wonder");
    ok(!g.canBuild(idx(20, 20)) && g.castBlock(0, "wonder", 25, 25) !== "", "one wonder, and no building on it");
    g.setBehaviour(0, "gather");
    for (let k = 0; k < 4000 && g.phase === "play"; k++) g.update(TICK);
    ok(
        g.phase === "won" && g.victory === "wonder",
        `a complete wonder wins (${g.phase}, ${g.tribes[0].wonder?.progress})`
    );
    const h = sandbox();
    add(h, 0, 20, 21, 5);
    add(h, 1, N - 8, N - 8, 5);
    h.tribes[0].mana = 300;
    h.cast(0, "wonder", 20, 20);
    h.cast(0, "raise", 21, 21);
    ok(!h.tribes[0].wonder, "moving the ground under a wonder brings it down");
    const f = sandbox();
    add(f, 0, 20, 21, 5);
    add(f, 1, N - 8, N - 8, 5);
    f.tribes[0].mana = 300;
    f.cast(0, "wonder", 20, 20);
    ok(f.castBlock(0, "flatten", 22, 22) !== "" && !!f.tribes[0].wonder, "flatten never topples a wonder by accident");
}
{
    // Alignment: cruel miracles make a god wrathful (cheaper wrath, fiercer walkers); kind ones benevolent.
    const g = sandbox();
    add(g, 0, 20, 20, 5);
    add(g, 1, N - 8, N - 8, 5);
    g.tribes[0].align = -0.5;
    ok(
        g.costOf(0, "quake") < powerInfo("quake").cost && g.costOf(0, "raise") === 1,
        "wrath discounts warlike miracles only"
    );
    g.tribes[0].align = 0;
    g.tribes[0].mana = 500;
    g.cast(0, "quake", 30, 30);
    ok(g.tribes[0].align < 0, "an earthquake is a cruel act");
    g.cast(0, "blessing", 20, 20);
    ok(g.tribes[0].align > -0.01, "a blessing is a kind act");
}
{
    // Blessing doubles growth nearby for a while.
    const g = sandbox();
    const b = put(g, 0, 20, 20, 2, "home", 1);
    const far = put(g, 0, N - 8, N - 8, 2, "home", 1);
    add(g, 1, 5, N - 8, 5);
    g.tribes[0].mana = 200;
    g.cast(0, "blessing", 20, 20);
    for (let k = 0; k < 20; k++) ((g as any).grow(b), (g as any).grow(far));
    ok(b.pop - 1 > (far.pop - 1) * 1.8, "blessed settlements grow faster");
}
{
    // Food: each patch within ADJ adds growth, up to FOOD_MAX.
    const g = sandbox();
    const fed = put(g, 0, 20, 20, 2, "home", 1);
    const plain = put(g, 0, N - 8, N - 8, 2, "home", 1);
    for (let k = 0; k < 8; k++) g.world.deco[idx(18 + k, 22)] = DECO_FOOD;
    (g as any).neighbours();
    ok(fed.food === FOOD_MAX && !plain.food, `food patches counted, capped (${fed.food})`);
    for (let k = 0; k < 20; k++) ((g as any).grow(fed), (g as any).grow(plain));
    ok(Math.abs(fed.pop - 1 - (plain.pop - 1) * (1 + FOOD_GROWTH * FOOD_MAX)) < 1e-6, "food speeds growth");
    ok(g.canBuild(idx(25, 22)), "food never blocks building");
    ok(makeWorld(0).deco.includes(DECO_FOOD), "worlds grow food");
}
{
    // Overlays match the rules they show.
    const g = new Game(4);
    for (let k = 0; k < 600; k++) g.update(TICK);
    const reach = g.influenceMap(0);
    let agree = true;
    for (let i = 0; i < N * N; i += 7) if (!!reach[i] !== g.inInfluence(0, i % N, (i / N) | 0)) agree = false;
    ok(agree, "the reach overlay matches inInfluence");
    const flat = g.flatMap();
    ok(
        flat.every((f, i) => f < 0 === !g.canBuild(i)),
        "the flat-land overlay matches canBuild"
    );
    const terr = g.territoryMap();
    ok(
        g.buildings.every((b) => terr[b.i] === b.tribe),
        "every settlement owns its own cell"
    );
}
{
    // Difficulty: bands of ten, Very easy to Godlike, never easing.
    ok(bandName(0) === "Very easy" && bandName(95) === "Godlike", "band names");
    let eases = false;
    for (let n = 1; n < 120; n++) if (difficulty(n).skill < difficulty(n - 1).skill) eases = true;
    ok(!eases, "the rival never gets weaker as worlds go on");
    // Island size: smallest first, never shrinking, the biggest steps at the start of a band.
    const size = worldSize;
    let shrinks = false,
        bandStep = Infinity,
        innerStep = 0;
    for (let n = 1; n < 120; n++) {
        const d = size(n) - size(n - 1);
        if (d < 0) shrinks = true;
        if (size(n) < WORLD_SIZE[1]) n % 10 ? (innerStep = Math.max(innerStep, d)) : (bandStep = Math.min(bandStep, d));
    }
    ok(
        size(0) === WORLD_SIZE[0] && size(99) === WORLD_SIZE[1] && size(150) === WORLD_SIZE[1],
        "island size runs its range"
    );
    ok(!shrinks, "islands never shrink as worlds go on");
    ok(bandStep > innerStep && innerStep >= 1, "each band starts with the island's biggest growth step");
    ok(size(9) < size(19) && size(10) > size(9), "islands grow inside a band and at its start");
    ok(difficulty(25, 1).size === difficulty(25).size, "the mode doesn't change the island");
    const small = makeWorld(0);
    ok(N === WORLD_SIZE[0] && small.h.length === N * N, "a world is meshed at its own size");
    ok(difficulty(9).band === 1 && difficulty(10).band === 2, "a new band every ten worlds");
    ok(
        !rivalUses(0, "flood") && rivalUses(45, "flood") && !rivalUses(39, "wonder") && rivalUses(40, "wonder"),
        "rival tools arrive band by band"
    );
    ok(
        difficulty(0).mana[0] > difficulty(0).mana[1] && difficulty(99).mana[1] > difficulty(99).mana[0],
        "starting mana favours the player early, the rival late"
    );
}

{
    // The daily world: one island per date, not a campaign world, difficulty from bands 3-6.
    const seed = todaySeed(new Date(2026, 11, 1));
    ok(seed === 20261201, "todaySeed is yyyymmdd");
    const a = new Game(dailyN(seed), { seed }),
        b = new Game(dailyN(seed), { seed });
    ok(
        a.world.h.join() === b.world.h.join() && a.world.name === b.world.name,
        "the daily world is the same for everyone"
    );
    ok(a.world.h.join() !== new Game(dailyN(seed)).world.h.join(), "the daily world differs from the campaign world");
    const tomorrow = todaySeed(new Date(2026, 11, 2));
    ok(new Game(dailyN(tomorrow), { seed: tomorrow }).world.h.join() !== a.world.h.join(), "a new island every day");
    for (let d = 0; d < 60; d++) {
        const band = difficulty(dailyN(todaySeed(new Date(2026, 0, 1 + d)))).band;
        if (band < 3 || band > 6) ok(false, `daily band ${band} out of 3-6`);
    }
}
{
    // Modes shift whole bands and never leave the scale.
    ok(difficulty(25, -1).band === 2 && difficulty(25, 1).band === 4, "Pilgrim / God-king move a band");
    ok(difficulty(3, -1).band === 1 && difficulty(95, 1).band === 10, "the curve's ends hold");
    ok(new Game(25, { shift: 1 }).diff.skill > new Game(25).diff.skill, "God-king's rival is sharper");
    ok(MODES.map((m) => m.shift).join() === "-1,0,1", "three modes");
}
{
    // Stars: one for winning, one within par, one for a Wonder or few losses.
    const base = { won: true, time: 100, par: 200, byWonder: false, lost: 0 };
    ok(starsFor(base) === 3 && starsFor({ ...base, won: false }) === 0, "stars: 3 for a clean fast win, 0 for a loss");
    ok(starsFor({ ...base, time: 300 }) === 2, "stars: slower than par loses one");
    ok(
        starsFor({ ...base, lost: STAR_LOSSES }) === 2 && starsFor({ ...base, lost: 50, byWonder: true }) === 3,
        "stars: a Wonder makes up for losses"
    );
    // Scores: more for speed, care, a Wonder, the era and the band; nothing for a loss.
    const sc = { ...base, band: 1, era: 0 };
    ok(scoreFor({ ...sc, won: false }) === 0, "score: nothing for a loss");
    ok(
        scoreFor({ ...sc, time: 50 }) > scoreFor(sc) && scoreFor(sc) > scoreFor({ ...sc, time: 400 }),
        "score: faster scores more"
    );
    ok(scoreFor({ ...sc, time: 400 }) === scoreFor({ ...sc, time: 900 }), "score: no speed points past twice par");
    ok(scoreFor({ ...sc, lost: 5 }) < scoreFor(sc), "score: losses cost points");
    ok(
        scoreFor({ ...sc, byWonder: true }) > scoreFor(sc) && scoreFor({ ...sc, era: 2 }) > scoreFor(sc),
        "score: Wonder, era"
    );
    ok(
        scoreFor({ ...sc, band: 5 }) === Math.round(scoreFor(sc) * 3),
        "score: each band adds half the first band's points"
    );
}
{
    // Band challenges: the tenth world of every band, each with its twist.
    ok(
        challengeFor(8) === null && challengeFor(9) === "flood" && challengeFor(19) === "wonder",
        "challenges end each band"
    );
    ok(new Game(9).world.sea === 1, "the drowning isle starts with the sea high");
    ok(!!new Game(19).tribes[1].wonder, "the race: the rival starts with a Wonder");
    const share = (n: number) => makeWorld(n).h.filter((v) => v === 0).length;
    ok(share(29) > share(28), "scarce land: more sea");
    ok(
        new Game(39).walkers.some((w) => w.tribe === 1 && w.kind === 6),
        "the champion: a rival champion from the start"
    );
    ok(!makeWorld(49).deco.includes(DECO_FOOD), "barren land: no food");
    ok(new Game(59).tribes[1].mana >= 400, "the war chest: a rich rival");
    ok(new Game(dailyN(todaySeed()), { seed: todaySeed() }).challenge === null, "no band challenge on the daily world");
}

// ---- Holy sites ----
{
    const counts = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => makeWorld(n).sites.length);
    ok(
        counts.every((c) => c >= 2),
        `every island has holy sites (${counts.join(" ")})`
    );
    const w = makeWorld(5);
    const cheb = (a: number, b: number) =>
        Math.max(Math.abs((a % N) - (b % N)), Math.abs(((a / N) | 0) - ((b / N) | 0)));
    ok(
        w.sites.every((s) => w.starts.every((t) => cheb(s, t) >= 8)),
        "holy sites keep away from the starts"
    );

    const g = sandbox(5);
    const s0 = g.world.sites[0],
        sx = s0 % N,
        sy = (s0 / N) | 0;
    add(g, 1, 2, 2, 5);
    ok(!g.canBuild(s0), "nothing is built on a holy site");
    put(g, 0, sx + 2, sy, 2, "home", 5);
    for (let k = 0; k < 20; k++) g.update(TICK);
    ok(g.siteOwner[0] === 0, "a settlement near a holy site holds it");
    ok(g.inInfluence(0, sx - 4, sy) && !g.inInfluence(0, sx - 6, sy - 6), "a held site spreads its holder's reach");
    const a = g.tribes[0].mana;
    for (let k = 0; k < 20; k++) g.update(TICK);
    const withSite = g.tribes[0].mana - a;
    put(g, 1, sx - 2, sy, 2, "home", 5);
    for (let k = 0; k < 20; k++) g.update(TICK);
    ok(g.siteOwner[0] === -1, "a contested site is nobody's");
    const b = g.tribes[0].mana;
    for (let k = 0; k < 20; k++) g.update(TICK);
    ok(withSite > g.tribes[0].mana - b + 1, "a held site adds mana");
}

// ---- Behaviour changes are told ----
{
    const g = new Game(5, { seed: 3 });
    const told: string[] = [];
    g.onEvent = (e) => e.type === "behave" && told.push(g.tribes[e.tribe].behaviour);
    g.setBehaviour(RIVAL, "fight");
    g.setBehaviour(RIVAL, "fight");
    g.setBehaviour(RIVAL, "gather");
    ok(told.join() === "fight,gather", `behave: told once per change (${told.join()})`);
}

// ---- Fog of war ----
{
    const open = new Game(0, { seed: 3 });
    ok(!open.diff.fog && open.explored.subarray(0, N * N).every((e) => e === 1), "fog: none in the first band");
    const g = new Game(15);
    const cell = (i: number) => g.explored[i] === 1;
    ok(
        g.diff.fog && cell(g.world.starts[PLAYER]) && !cell(g.world.starts[RIVAL]),
        "fog: the player's start is clear, the rival's hidden"
    );
    // Alone on the island, so no clash cuts the walk short.
    g.walkers = g.walkers.filter((k) => k.tribe === PLAYER);
    const w = g.walkers.find((k) => k.tribe === PLAYER)!;
    const s = g.world.starts[RIVAL];
    const v = g.fogVersion;
    w.x = (s % N) + 0.5;
    w.y = ((s / N) | 0) + 0.5;
    for (let k = 0; k < 20; k++) g.update(TICK);
    ok(cell(s) && g.fogVersion > v, "fog: a walker clears the land round it");
}

// ---- Boons ----
{
    ok(boonsFor(0).walkers === 0 && boonsFor(BOONS[0].stars).walkers === 1, "boons: the first unlocks at its stars");
    const all = boonsFor(BOONS[BOONS.length - 1].stars);
    ok(all.walkers > 0 && all.mana > 0 && all.bless < 1 && all.reach > 0, "boons: every boon combines");
    const plain = new Game(5, { seed: 3 }),
        helped = new Game(5, { seed: 3, boons: all });
    const walkers = (g: Game) => g.walkers.filter((w) => w.tribe === PLAYER).length;
    ok(walkers(helped) === walkers(plain) + all.walkers, "boons: an extra walker at the start");
    ok(helped.tribes[PLAYER].mana >= plain.tribes[PLAYER].mana + all.mana, "boons: extra mana at the start");
    ok(helped.costOf(PLAYER, "blessing") < plain.costOf(PLAYER, "blessing"), "boons: a cheaper Blessing");
    ok(helped.costOf(RIVAL, "blessing") === plain.costOf(RIVAL, "blessing"), "boons: the rival gets none");
}

// ---- World goals ----
{
    ok(
        goalFor(3) === "stones" && goalFor(6) === "raid" && goalFor(0) === "conquest",
        "goals: the 4th and 7th of a band"
    );
    ok(new Game(13, { seed: 9 }).goal === "conquest", "goals: none on the daily world");
    const g = sandbox(13);
    // The rival lives on in the corner farthest from every stone, out of the way.
    const corners = [idx(1, 1), idx(N - 2, 1), idx(1, N - 2), idx(N - 2, N - 2)];
    const gap = (c: number) =>
        Math.min(
            ...g.world.sites.map((s) => Math.max(Math.abs((s % N) - (c % N)), Math.abs(((s / N) | 0) - ((c / N) | 0))))
        );
    const corner = corners.reduce((a, b) => (gap(b) > gap(a) ? b : a));
    put(g, 1, corner % N, (corner / N) | 0, 2, "home", 5);
    for (const s0 of g.world.sites) put(g, 0, (s0 % N) + 1, (s0 / N) | 0, 2, "home", 5);
    for (let k = 0; k < (GOAL_HOLD - 5) * 20; k++) g.update(TICK);
    ok(g.phase === "play" && g.held[0] > 0, "holding every stone counts up");
    for (let k = 0; k < 10 * 20; k++) g.update(TICK);
    ok(g.phase === "won" && g.victory === "stones", `holding every stone wins (${g.phase} ${g.held[0]})`);
    const h = sandbox(16);
    add(h, 1, 2, 2, 5);
    add(h, 0, 10, 10, 5);
    h.tribes[1].stats.conquered = GOAL_RAID;
    for (let k = 0; k < 20; k++) h.update(TICK);
    ok(h.phase === "lost" && h.victory === "raid", "the first tribe to take enough settlements wins a raid");
}

// ---- Rival gods ----
ok(new Set([0, 1, 2].map((n) => new Game(n).persona.id)).size === PERSONAS.length, "each rival god appears in turn");
ok(
    new Game(7).persona === new Game(7).persona && new Game(7, { seed: 5 }).persona === personaFor(7, 5),
    "a world keeps its rival god"
);

// ---- Weather ----
{
    // The weather peaks a quarter of the way round its wave and is gone at three quarters.
    const PEAK = WEATHER_S / 4,
        CALM = (WEATHER_S * 3) / 4;
    ok(WEATHER[makeWorld(0).biome].kind === "rain" && WEATHER[makeWorld(2).biome].kind === "snow", "weather per land");
    const grown = (n: number, time: number) => {
        const g = sandbox(n);
        const b = put(g, 0, 10, 10, 2, "home", 1);
        g.time = time;
        for (let k = 0; k < 40; k++) g.update(TICK);
        return b.pop - 1; // grown since it was founded
    };
    ok(grown(0, PEAK) > grown(0, CALM) * 1.15, "rain speeds growth");
    ok(grown(3, PEAK) < grown(3, CALM) * 0.9, "ash slows growth");
    const walked = (time: number) => {
        const g = sandbox(1);
        const w = add(g, 0, 5, 10, 5);
        add(g, 1, N - 8, N - 8, 5);
        g.time = time;
        w.tx = 25.5;
        w.ty = 10.5;
        for (let k = 0; k < 40; k++) g.update(TICK);
        return w.x - 5.5;
    };
    ok(walked(PEAK) < walked(CALM) * 0.8, "sandstorms slow walkers");

    // Heavy snow freezes the sea along the shore: walkers can cross, nothing is built, and it melts.
    const g = sandbox(2);
    for (let y = 0; y < N; y++) g.world.h[idx(20, y)] = 0; // a one-cell channel
    add(g, 1, N - 8, N - 8, 5);
    g.time = PEAK;
    g.update(TICK);
    ok(g.ice[idx(20, 10)] === 1 && g.ice[idx(10, 10)] === 0, "heavy snow freezes the shore");
    ok(!g.canBuild(idx(20, 10)), "nothing is built on ice");
    const a = add(g, 0, 18, 10, 5);
    a.tx = 22.5;
    a.ty = 10.5;
    for (let k = 0; k < 80; k++) g.update(TICK);
    ok(a.x > 21 && !a.dead, `a walker crosses the ice (x ${a.x.toFixed(1)})`);
    const b = add(g, 0, 20, 12, 5);
    g.time = CALM;
    for (let k = 0; k < 3; k++) g.update(TICK);
    ok(g.ice[idx(20, 10)] === 0 && b.dead, "the ice melts and drowns anyone on it");
}

// ---- Games ----
{
    // The tutorial's calm world: the Dusk tribe lives and settles but its god never acts.
    const g = new Game(0, { calm: true });
    let casts = 0;
    g.onEvent = (e) => {
        if (e.type === "cast" && e.tribe === 1) casts++;
    };
    for (let t = 0; t < 300 / TICK; t++) g.update(TICK);
    ok(casts === 0 && g.tribes[1].behaviour === "settle", "calm world: the rival god never casts or marches");
    ok(g.phase === "play" && g.buildings.some((b) => b.tribe === 1), "calm world: the Dusk tribe still settles");
}
function play(n: number, demo: boolean, seconds: number) {
    const g = new Game(n, { demo });
    for (let t = 0; t < seconds / TICK && g.phase === "play"; t++) g.update(TICK);
    return g;
}
{
    const a = play(2, true, 120),
        b = play(2, true, 120);
    ok(
        a.buildings.length === b.buildings.length && a.tribes[0].pop === b.tribes[0].pop,
        "AI games replay deterministically"
    );
}
for (const n of [0, 1, 2, 3, 5, 8]) {
    const g = play(n, true, 240);
    const s = (t: 0 | 1) => `${g.buildings.filter((b) => b.tribe === t).length}b/${g.tribes[t].pop.toFixed(0)}p`;
    console.log(`world ${n} AI vs AI after 4 min: ${s(0)} vs ${s(1)} phase ${g.phase} sea ${g.world.sea}`);
    ok(g.phase !== "play" || (g.tribes[0].pop > 15 && g.tribes[1].pop > 15), `world ${n}: both tribes grow`);
    ok(oneStep(g.world), `world ${n}: one-step rule after an AI game`);
}
{
    const g = play(0, false, 180);
    ok(g.phase === "play", "world 1: an idle player survives three minutes");
    const big = Math.max(0, ...g.buildings.filter((b) => b.tribe === 0).map((b) => b.level));
    console.log(
        `idle player after 3 min on world 1: ${g.buildings.filter((b) => b.tribe === 0).length} buildings, best level ${LEVELS[big].name}`
    );
}
{
    // A strong rival must be able to finish a war (pathfinding fighters, causeways over water).
    const worlds = [14, 16, 18, 19, 20, 21, 23, 25];
    const times = worlds.map((n) => {
        const g = play(n, false, 1800);
        return g.phase === "lost" ? Math.round(g.time) : -1;
    });
    console.log(`strong rival vs idle player (worlds ${worlds.join(", ")}), seconds to win: ${times.join(", ")}`);
    ok(times.filter((t) => t > 0).length >= 6, "a strong rival beats an idle player on most worlds within 30 min");
}

// ---- The local High scores table: best first, ties to the earlier row, the top LOCAL_MAX kept ----
{
    save.scores = [];
    ok(!localQualifies(0), "a zero score never makes the table");
    for (let i = 0; i < LOCAL_MAX + 2; i++) addLocalScore(`p${i}`, (i % 5) * 3 + 3, "World 1", `2026-01-${10 + i}`);
    const sc = save.scores.map((r) => r.score);
    ok(save.scores.length === LOCAL_MAX, "the table keeps the top ten");
    ok(
        sc.every((v, i) => !i || sc[i - 1] >= v),
        "best first"
    );
    ok(save.scores[0].username === "p4", "a tie goes to whoever got there first");
    ok(!localQualifies(sc[sc.length - 1]), "equalling the lowest score doesn't knock it off");
    ok(addLocalScore("x", 1, "World 1") === undefined, "too low a score isn't added");
    ok(
        addLocalScore("top", 999, "World 99")?.username === "top" && save.scores[0].username === "top",
        "a new best goes in"
    );
    save.scores = [];
}
// ---- Population history and the rival's remarks ----
{
    const g = new Game(3);
    for (let i = 0; i < 20 * 60; i++) g.update(TICK);
    ok(g.history.length === 1 + Math.floor(60 / HISTORY_S), "history: a sample at the start and every HISTORY_S");
    ok(
        g.history.every((h) => h.length === 2 && h.every((v) => v >= 0)),
        "history: both tribes' people"
    );
    // Falling behind is said once a world, not every think.
    const lines: string[] = [];
    const h = new Game(3);
    h.onEvent = (e) => e.type === "taunt" && lines.push(e.text!);
    h.tribes[PLAYER].pop = 200;
    for (let i = 0; i < 20 * 30; i++) {
        h.tribes[PLAYER].pop = Math.max(h.tribes[PLAYER].pop, 200);
        h.update(TICK);
    }
    const behind = h.persona.lines.behind;
    ok(lines.filter((l) => l === behind).length === 1, "rival: falling behind is remarked on once");
}
// Options came later: a save without them loads with the defaults.
ok(save.quality === "auto" && save.lefty === false, "Options default to Auto graphics, right-handed touch");

// ---- Tiers ----
ok(classifyGpu({ renderer: "ANGLE (NVIDIA GeForce RTX 3070)", mobile: false, cores: 16 }) === "high", "tier: RTX high");
ok(classifyGpu({ renderer: "Adreno (TM) 740", mobile: true, cores: 8 }) === "mobile-high", "tier: Adreno 740");
ok(classifyGpu({ renderer: "Google SwiftShader", mobile: false, cores: 8 }) === "low", "tier: SwiftShader low");
// Devices seven or eight years old land on very-low (or low), never higher.
for (const [renderer, cores, tier] of [
    ["Adreno (TM) 530", 8, "very-low"], // Snapdragon 820, 2016
    ["Adreno (TM) 540", 8, "very-low"], // Snapdragon 835, 2017
    ["Mali-G71", 8, "very-low"], // Exynos 8890, 2016
    ["Mali-G72", 8, "low"], // Exynos 9810, 2018
    ["PowerVR Rogue GE8320", 8, "very-low"], // Helio budget phones
    ["Adreno (TM) 618", 8, "low"],
    ["Adreno (TM) 650", 8, "mid"],
    ["Adreno (TM) 506", 4, "very-low"],
] as const)
    ok(classifyGpu({ renderer, mobile: true, cores }) === tier, `tier: ${renderer} → ${tier}`);
ok(classifyGpu({ renderer: "Apple GPU", mobile: true, cores: 6, memGB: 2 }) === "mid", "tier: low-memory iPhone mid");
ok(TIER_SETTINGS["very-low"].sub === 1 && TIER_SETTINGS["very-low"].maxFps === 30, "very-low: macro voxels, 30 fps");
// Named targets: Galaxy S22 Ultra (both chips), iPads (Safari says "Apple GPU" and a desktop UA), laptops.
for (const [renderer, mobile, cores, tier] of [
    ["Adreno (TM) 730", true, 8, "mobile-high"],
    ["Samsung Xclipse 920", true, 8, "mobile-high"],
    ["Apple GPU", true, 4, "mobile-high"],
    ["ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)", false, 8, "low"],
    ["ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)", false, 8, "mid"],
    ["ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)", false, 16, "mid"],
    ["ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)", false, 8, "high"],
] as const)
    ok(classifyGpu({ renderer, mobile, cores }) === tier, `tier: ${renderer.slice(0, 40)} → ${tier}`);
ok(
    Object.values(TIER_SETTINGS).every((t) => t.shadowEvery >= 1 && (t.shadowMap > 0 || t.shadowEvery === 1)),
    "tiers: shadow cadence set, and only where there are shadows"
);
{
    const order = ["high", "mobile-high", "mid", "low", "very-low"] as const;
    ok(
        order.every((t, i) => i === 0 || TIER_SETTINGS[t].extras <= TIER_SETTINGS[order[i - 1]].extras) &&
            TIER_SETTINGS["very-low"].extras === 0 &&
            TIER_SETTINGS.low.extras === 0,
        "tiers: extras never rise down the tiers, and the oldest devices have none"
    );
}

if (failed) {
    console.error(`${failed} check(s) failed`);
    process.exit(1);
}
console.log("all checks passed");
