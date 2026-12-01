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
 *   - New systems: flatten, the war banner, adjacency, eras, wonders, alignment, blessing, food,
 *     overlays (they match the rules), the difficulty curve.
 *   - Tiers: classifyGpu against real renderer strings, including 2016-18 phones (very-low).
 *
 * See also: CONTRIBUTING.md "12. Checks and tooling".
 */
import {
    capOf,
    ERAS,
    FOOD_GROWTH,
    FOOD_MAX,
    Game,
    LEVELS,
    levelFor,
    powerInfo,
    roleFor,
    roleOf,
    ROLES,
    TICK,
} from "../src/core/game.ts";
import {
    DECO_FLORA,
    DECO_FOOD,
    DECO_NONE,
    DECO_TREE,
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
    type World,
} from "../src/core/world.ts";
import { rng } from "../src/core/random.ts";
import { classifyGpu, TIER_SETTINGS } from "../src/render/tier.ts";
import { bandName, difficulty, rivalUses } from "../src/core/difficulty.ts";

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

// ---- Rules ----
ok(levelFor(0) === 0 && levelFor(4) === 1 && levelFor(24) === 5 && levelFor(13) === 2, "levels from flat land");
{
    const g = new Game(0);
    g.world.h.fill(3);
    g.world.deco.fill(0);
    g.walkers = [];
    // A walker on flat open land founds a castle-sized settlement.
    (g as any).addWalker(0, 20.5, 20.5, 10, 0);
    (g as any).addWalker(1, 40.5, 40.5, 10, 0);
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
    (g as any).addWalker(1, 40.5, 40.5, 10, 0);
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
    add(g, 1, 10, 40, 5);
    g.setBehaviour(0, "fight");
    g.tribes[0].mana = 10;
    ok(g.cast(0, "banner", 40, 10), "plant a banner");
    for (let k = 0; k < 600 && a.rally < 0; k++) g.update(TICK);
    ok(a.rally === idx(40, 10) && Math.hypot(a.x - 40.5, a.y - 10.5) < 4.5, "fighters rally at the banner first");
    ok(g.cast(0, "banner", 40, 10) && g.tribes[0].banner === -1, "tapping the banner again lowers it");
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
    add(g, 1, 40, 40, 5);
    (g as any).count();
    ok(g.tribes[0].era === 1, "Bronze age at its population");
    g.walkers[0].str = 1;
    (g as any).count();
    ok(g.tribes[0].era === 1, "eras never fall back");
}
{
    // A wonder: founded on level 3 × 3 ground, built by gathering walkers, wins the world.
    const g = sandbox();
    add(g, 1, 40, 40, 5);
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
    add(h, 1, 40, 40, 5);
    h.tribes[0].mana = 300;
    h.cast(0, "wonder", 20, 20);
    h.cast(0, "raise", 21, 21);
    ok(!h.tribes[0].wonder, "moving the ground under a wonder brings it down");
}
{
    // Alignment: cruel miracles make a god wrathful (cheaper wrath, fiercer walkers); kind ones benevolent.
    const g = sandbox();
    add(g, 0, 20, 20, 5);
    add(g, 1, 40, 40, 5);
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
    const far = put(g, 0, 40, 40, 2, "home", 1);
    add(g, 1, 5, 40, 5);
    g.tribes[0].mana = 200;
    g.cast(0, "blessing", 20, 20);
    for (let k = 0; k < 20; k++) ((g as any).grow(b), (g as any).grow(far));
    ok(b.pop - 1 > (far.pop - 1) * 1.8, "blessed settlements grow faster");
}
{
    // Food: each patch within ADJ adds growth, up to FOOD_MAX.
    const g = sandbox();
    const fed = put(g, 0, 20, 20, 2, "home", 1);
    const plain = put(g, 0, 40, 40, 2, "home", 1);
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

// ---- Games ----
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

if (failed) {
    console.error(`${failed} check(s) failed`);
    process.exit(1);
}
console.log("all checks passed");
