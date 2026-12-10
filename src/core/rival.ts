/**
 * Rival — the rival god's AI. It plays by exactly the player's rules: every action is a
 * Game.cast() with the same costs, reach and refusals.
 *
 * Operations
 *   - PERSONAS / personaFor(n, seed?): the rival god's character, fixed per world: a name, and
 *     how it leans on the same plan below (more flattening and Wonders, an earlier war, more
 *     miracles, favourite miracles), with a few lines it says (Game.taunt) as it acts, and
 *     once each on its first conquest and on falling behind (BEHIND, BEHIND_MIN), and on each
 *     new era. The remarks use no randomness, so games replay the same.
 *   - new Rival(game, tribe, skill, persona): skill 0..1 (core/difficulty.ts difficulty().skill) sets how often it thinks,
 *     how much it does and how bold it is.
 *   - tick(): every 2.4 − 1.4 × skill seconds:
 *       1. Flatten around one of its settlements (skipped when dominant: 3 × the enemy's people).
 *       2. Bless its biggest settlement when rich and not at war.
 *       3. Found a Wonder (230+ mana) on the first level site near its settlements.
 *       4. Miracles against the enemy's best settlement (every think when dominant).
 *       5. A champion (200+ mana).
 *     Volcano, champion, flood and Wonder each arrive with a difficulty band (RIVAL_UNLOCKS).
 *       6. Causeways: fighters that can't reach the enemy over land → raise the first water cell
 *          between its nearest settlement and the nearest enemy.
 *       7. Behaviour: settle until strong, then (skill > 0.45) gather at the front — or at its
 *          Wonder, building it — before fighting under a war banner planted on the enemy's
 *          Wonder (or its nearest settlement).
 *
 * See also: core/game.ts; CONTRIBUTING.md "7. Rival AI".
 */
import type { Game } from "./game";
import { RIVAL, type Building, type Power, type Tribe } from "./rules";
import { rivalUses } from "./difficulty";
import { idx, inside, isLand, xOf, yOf } from "./world";

export interface Persona {
    id: "builder" | "raider" | "trickster";
    /** The god's name and what it is like (the intro card). */
    name: string;
    blurb: string;
    /** Extra flatten casts a think; a multiplier on founding a Wonder and on casting miracles. */
    flatten: number;
    wonder: number;
    miracle: number;
    /** Added to the strength lead it waits for before going to war (negative: earlier). */
    war: number;
    /** Miracles it picks more often. */
    favour: Power[];
    /** What it says: going to war, founding a Wonder, cursing; its first conquest, falling well behind, a new era. */
    lines: { war: string; wonder: string; curse: string; conquer: string; behind: string; era: string };
}
export const PERSONAS: Persona[] = [
    {
        id: "builder",
        name: "Oshra the Mason",
        blurb: "builds great towns and Wonders, slow to war",
        flatten: 1,
        wonder: 2,
        miracle: 0.6,
        war: 0.4,
        favour: [],
        lines: {
            war: "My towns are full. Now my people come for yours.",
            wonder: "Watch my Wonder rise. Yours will never stand.",
            curse: "Your little huts offend my eye.",
            conquer: "That town is mine now. I will build it better.",
            behind: "Smile while you can. Stone outlasts luck.",
            era: "A new age, and grander walls to match.",
        },
    },
    {
        id: "raider",
        name: "Karrok the Wolf",
        blurb: "marches early and often",
        flatten: 0,
        wonder: 0.5,
        miracle: 1,
        war: -0.2,
        favour: ["quake"],
        lines: {
            war: "Enough waiting. Wolves, to me!",
            wonder: "Stone for a Wonder, then war.",
            curse: "Feel the ground break, little god.",
            conquer: "First blood to the Wolf!",
            behind: "A wounded wolf bites hardest.",
            era: "Sharper blades for my wolves.",
        },
    },
    {
        id: "trickster",
        name: "Vesh of the Mire",
        blurb: "prefers curses to battle",
        flatten: 0,
        wonder: 1,
        miracle: 1.8,
        war: 0.2,
        favour: ["swamp", "swamp"],
        lines: {
            war: "My tricks have softened you. Now we march.",
            wonder: "A Wonder, while you were looking elsewhere.",
            curse: "Mind your step. The mud is hungry.",
            conquer: "One more for the Mire.",
            behind: "You think you are winning? How sweet.",
            era: "New tricks for a new age.",
        },
    },
];
/** The rival god of world n (or of a seeded world: the daily world). */
export const personaFor = (n: number, seed?: number) => PERSONAS[(seed ?? n) % PERSONAS.length];

/** It complains of falling behind once the player has BEHIND_MIN people and it has under BEHIND of theirs. */
const BEHIND_MIN = 20,
    BEHIND = 0.5;

export class Rival {
    private next = 2;
    /** Once-a-world lines already said, and the last era it remarked on. */
    private said = new Set<"conquer" | "behind">();
    private era = 0;
    /** Earliest time the behaviour may change again. */
    private until = 0;
    private g: Game;
    private t: Tribe;
    private skill: number;
    private p: Persona;
    // No parameter properties: Node's type stripping (scripts/check.ts) can't run them.
    constructor(g: Game, t: Tribe, skill: number, persona: Persona) {
        this.g = g;
        this.t = t;
        this.skill = skill;
        this.p = persona;
    }

    /** A line for the player to read, from the rival god only (not the attract world's stand-in). */
    private say(line: string) {
        if (this.t === RIVAL) this.g.taunt(this.t, line);
    }

    tick() {
        const g = this.g;
        if (g.time < this.next) return;
        this.next = g.time + 2.4 - this.skill * 1.4;
        const r = g.r;
        const me = g.tribes[this.t],
            foe = g.tribes[1 - this.t];
        const mine = g.buildings.filter((b) => b.tribe === this.t);
        // Moments worth a word: its first conquest and falling well behind (once a world), each new era.
        const once = (k: "conquer" | "behind") => !this.said.has(k) && !!this.said.add(k);
        if (me.stats.conquered > 0 && once("conquer")) this.say(this.p.lines.conquer);
        if (foe.pop >= BEHIND_MIN && me.pop < foe.pop * BEHIND && once("behind")) this.say(this.p.lines.behind);
        if (me.era > this.era) ((this.era = me.era), this.say(this.p.lines.era));
        const theirs = g.buildings.filter((b) => b.tribe !== this.t);
        // Far ahead (3 × the enemy's people): stop building up and spend every think on miracles,
        // so the war ends instead of grinding on against the last scattered settlements.
        const dominant = me.pop > foe.pop * 3;

        // 1. Flatten round a settlement, keeping a little mana for miracles (and, once established,
        // saving up for a Wonder if skilled enough to build one).
        const saving = rivalUses(g.n, "wonder", g.shift) && !me.wonder && g.time > 180;
        if (!dominant && mine.length && me.mana > (saving ? 260 : 12))
            for (let k = 0; k < 1 + Math.round(this.skill * 2) + this.p.flatten; k++) {
                const b = mine[Math.floor(r() * mine.length)];
                g.cast(this.t, "flatten", b.x, b.y);
            }

        // 2. Bless the biggest settlement when rich and at peace.
        if (mine.length && me.behaviour === "settle" && me.mana > 160 && r() < 0.15) {
            const big = mine.reduce((a, b) => (b.level > a.level ? b : a));
            g.cast(this.t, "blessing", big.x, big.y);
        }

        // 3. A Wonder, on the first level site found next to one of its settlements.
        if (
            rivalUses(g.n, "wonder", g.shift) &&
            !me.wonder &&
            me.mana >= 230 &&
            mine.length &&
            r() < 0.3 * this.p.wonder
        )
            for (let k = 0; k < 12; k++) {
                const b = mine[Math.floor(r() * mine.length)];
                const x = b.x + Math.round((r() - 0.5) * 8),
                    y = b.y + Math.round((r() - 0.5) * 8);
                if (inside(x, y) && !g.castBlock(this.t, "wonder", x, y)) {
                    g.cast(this.t, "wonder", x, y);
                    this.say(this.p.lines.wonder);
                    break;
                }
            }

        // 4. Miracles against the enemy's best settlement (any of them, when dominant).
        if (theirs.length && (dominant || r() < (0.1 + this.skill * 0.3) * this.p.miracle)) {
            const target = dominant
                ? theirs[Math.floor(r() * theirs.length)]
                : theirs.reduce((a, b) => (b.level > a.level ? b : a));
            const options: Power[] = ["swamp", "quake", ...this.p.favour];
            if (rivalUses(g.n, "volcano", g.shift)) options.push("volcano");
            // On the drowning isle (a band challenge) the rival floods from the first band.
            if ((rivalUses(g.n, "flood", g.shift) || g.challenge === "flood") && g.world.sea < 2) options.push("flood");
            const p = options[Math.floor(r() * options.length)];
            if (
                me.mana >= g.costOf(this.t, p) + (dominant ? 0 : 30) &&
                g.cast(this.t, p, target.x, target.y) &&
                r() < 0.2
            )
                this.say(this.p.lines.curse);
        }

        // 5. A champion.
        if (rivalUses(g.n, "hero", g.shift) && me.mana > 200 && r() < 0.2) g.cast(this.t, "hero", 0, 0);

        // 6. Causeways for fighters who can't reach the enemy over land.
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

        // 7. Behaviour from the balance of power. While fighting, the banner follows the front.
        if (me.behaviour === "fight") this.plantBanner();
        if (g.time < this.until) return;
        // Only an established tribe (4+ settlements, a minute in) goes to war: early numbers are walkers
        // still looking for land, and sending them to fight throws the tribe away.
        const strong =
            me.pop > foe.pop * (1.7 - this.skill * 0.7 + this.p.war) &&
            g.walkerCount(this.t) >= 4 &&
            mine.length >= 4 &&
            g.time > 60;
        // Building a wonder takes people too: only an established tribe gathers for it.
        const established = mine.length >= 4 && g.time > 60;
        if (me.behaviour === "settle" && (strong || (me.wonder && established && r() < 0.3))) {
            const gather = this.skill > 0.45 || !!me.wonder;
            // The totem goes at the settlement nearest the enemy, so the army forms at the front.
            const front = (b: Building) => Math.min(...theirs.map((o) => Math.hypot(o.x - b.x, o.y - b.y)), Infinity);
            if (gather && mine.length && !me.wonder) {
                const f = mine.reduce((a, b) => (front(b) < front(a) ? b : a));
                g.cast(this.t, "totem", f.x, f.y);
            }
            g.setBehaviour(this.t, gather ? "gather" : "fight");
            if (!gather) this.say(this.p.lines.war);
            this.until = g.time + (gather ? 15 : 40);
        } else if (me.behaviour === "gather" && (strong || !me.wonder)) {
            this.plantBanner();
            g.setBehaviour(this.t, "fight");
            this.say(this.p.lines.war);
            this.until = g.time + 40;
        } else if (me.behaviour !== "settle" && me.pop < foe.pop * 2.5) {
            // Far ahead: keep the pressure on. Otherwise go back to building up.
            g.setBehaviour(this.t, "settle");
            this.until = g.time + 30 - this.skill * 15;
        }
    }

    /** The war banner goes on the enemy's wonder if it has one, else its settlement nearest ours. */
    private plantBanner() {
        const g = this.g;
        const enemy = g.tribes[1 - this.t];
        let cell = enemy.wonder ? enemy.wonder.i : -1;
        if (cell < 0) {
            const mine = g.buildings.filter((b) => b.tribe === this.t);
            const theirs = g.buildings.filter((b) => b.tribe !== this.t);
            let best = Infinity;
            for (const m of mine)
                for (const o of theirs) {
                    const d = Math.hypot(o.x - m.x, o.y - m.y);
                    if (d < best) ((best = d), (cell = o.i));
                }
        }
        if (cell >= 0 && g.tribes[this.t].banner !== cell) g.cast(this.t, "banner", xOf(cell), yOf(cell));
    }
}
