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
 *   - Tiers: classifyGpu against real renderer strings.
 *
 * See also: CONTRIBUTING.md "12. Checks and tooling".
 */
import { capOf, Game, LEVELS, levelFor, roleFor, roleOf, ROLES, TICK } from "../src/core/game.ts";
import {
    DECO_FLORA,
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
import { classifyGpu } from "../src/render/tier.ts";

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

if (failed) {
    console.error(`${failed} check(s) failed`);
    process.exit(1);
}
console.log("all checks passed");
