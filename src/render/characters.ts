/**
 * Characters — the tribespeople, built from voxel cubes and rigged for animation.
 *
 * Purpose
 *   Every walker is a small hierarchy of voxel parts (legs, torso, head, arms, gear) hung from
 *   named joints, so a pose only rotates joints. One humanoid rig wears many outfits: the kind
 *   of walker grows with the settlement it came from, like the eras of a civilisation.
 *
 * Operations
 *   - KINDS: forager, farmer, hunter, spearman, knight, lord, champion (+ the totem's shaman).
 *   - walkerModel(kind, tribe, variant, era): clones a cached template (gear in the era's
 *     materials: flint, bronze or steel) (geometry and materials are
 *     shared; only the joint transforms are per walker) and returns { group, pose }.
 *   - pose(s): eased by dt (frozen when dt is 0), every walker offset in time so crowds never
 *     move in lockstep:
 *       idle   breathing, weight shift, looking about, a periodic scratch, wave or stretch;
 *       walk   legs and arms from distance walked, shoulder counter-twist, head bob, a forward
 *              lean (heavier for champions), shields half raised;
 *       fight  a braced stance, shield up, and the kind's style: chop (wind-up then strike),
 *              jab (alternating fists), thrust (spear driven forward), wave (sceptre);
 *       cheer  arms up and jumping (gathered at the totem);
 *       dance  the shaman's spin; die: a backward topple with flung arms (u = 0..1).
 *
 * Highlights
 *   - Models stand on the origin and face +x; z runs across the body.
 *   - One macro-voxel is VOX world units: a walker is ~16 macro-voxels (about half a cell) tall,
 *     each meshed as SUB³ micro-voxels by render/voxel.ts.
 *   - Skin and hair vary per walker (SKINS × HAIRS), clothes take the tribe's colours.
 *
 * See also: render/voxel.ts (mesher), render/buildings.ts, render/nature.ts, render/view.ts; CONTRIBUTING.md "10. Characters and buildings".
 */
import * as THREE from "three";
import { HERO } from "../core/rules";
import { HAIRS, shadeHex as shade, SKINS, TRIBES } from "../core/palette";
import { partMesh, type Box } from "./voxel";
import { BARK, BLADE, DARKWOOD, GLOW_GOLD, GOLD, OCHRE, SOIL, STEEL, UMBER, WOOD } from "../core/colors";
import { forEra } from "./materials";

/** Walker macro-voxel size in world units (render/voxel.ts meshes each as SUB³ micro-voxels). */
export const VOX = 1 / 28;
/** A named joint at `at` (voxels) holding a part whose boxes are shifted by `offset`. */
function joint(name: string, boxes: Box[], offset: number[], at: number[]) {
    const j = partMesh(boxes, VOX, offset);
    j.name = name;
    j.position.set(at[0] * VOX, at[1] * VOX, at[2] * VOX);
    return j;
}

// ---- Kinds ---------------------------------------------------------------------------------------

export interface KindInfo {
    name: string;
    blurb: string;
}
/** Index = walker kind (game.ts): the level of the building they left, 6 = champion. */
export const KINDS: KindInfo[] = [
    { name: "Forager", blurb: "From a tent. Lightly clad, quick to find new land." },
    { name: "Farmer", blurb: "From a hut. Straw hat and hoe." },
    { name: "Hunter", blurb: "From a cottage. Fur hood, bow on the back." },
    { name: "Spearman", blurb: "From a longhouse. Shield and spear." },
    { name: "Knight", blurb: "From a keep. Helm, plume, sword and kite shield." },
    { name: "Lord", blurb: "From a castle. Crown, cape and sceptre." },
    { name: "Champion", blurb: "Made by a miracle. Golden armour, glowing blade, fights to the end." },
];
export const SHAMAN = 7;

interface Look {
    p: number;
    a: number;
    skin: number;
    hair: number;
}

const DARK = 0x1a1418;

/** Boxes per part for each kind. Torso 4 × 5 × 4 at the hip joint, head 4 × 4 × 4. */
function outfit(kind: number, l: Look) {
    const { p, a, skin, hair } = l;
    const pd = shade(p, 0.7);
    const legC = kind >= 4 ? STEEL : kind === 0 ? skin : shade(p, 0.55);
    const boots = kind >= 3 ? DARK : SOIL;
    const leg: Box[] = [
        [0, 0, 0, 2, 2, 2, boots],
        [0, 2, 0, 2, 3, 2, legC],
    ];
    const torso: Box[] = [
        [0, 0, 0, 4, 5, 4, p],
        [0, 0, 0, 4, 1, 4, kind >= 3 ? DARKWOOD : pd],
    ];
    const arm: Box[] = [
        [0, 1, 0, 2, 3, 1, kind >= 4 ? STEEL : p],
        [0, 0, 0, 2, 1, 1, skin],
    ];
    const head: Box[] = [
        [0, 0, 0, 4, 4, 5, skin],
        [0, 2, 0, 1, 2, 5, hair],
        [0, 4, 0, 4, 1, 5, hair],
        [3, 2, 1, 1, 1, 1, DARK],
        [3, 2, 3, 1, 1, 1, DARK],
    ];
    const gearR: Box[] = [];
    const gearL: Box[] = [];
    if (kind === 0) {
        torso.push([0, 0, 0, 4, 2, 4, BARK], [1, 3, 0, 2, 2, 4, skin]);
    } else if (kind === 1) {
        head.push([-1, 4, -1, 6, 1, 7, 0xe8c860], [0, 5, 0, 4, 1, 5, 0xd8b048]);
        gearR.push([0, -6, 0, 1, 10, 1, WOOD], [1, -6, 0, 2, 1, 1, STEEL]);
    } else if (kind === 2) {
        head.push([0, 3, -1, 4, 3, 7, 0x8a6a48], [1, 6, 1, 2, 1, 3, 0x6a4a30]);
        torso.push([-1, 1, 1, 1, 5, 2, WOOD], [-1, 5, 0, 1, 1, 1, WOOD], [-1, 0, 3, 1, 1, 1, WOOD]);
    } else if (kind === 3) {
        head.push([0, 3, 0, 4, 2, 5, UMBER]);
        gearR.push([0, -4, 0, 1, 14, 1, WOOD], [0, 10, 0, 1, 2, 1, STEEL]);
        gearL.push([-1, -1, -1, 3, 4, 1, a], [0, 0, -2, 1, 2, 1, p]);
    } else if (kind === 4) {
        head.push(
            [0, 2, 0, 4, 3, 5, STEEL],
            [3, 1, 0, 1, 1, 5, STEEL],
            [1, 5, 1, 2, 2, 3, p],
            [3, 2, 1, 1, 1, 3, DARK]
        );
        torso.push([3, 0, 1, 1, 5, 2, p], [3, 2, 0, 1, 1, 4, a]);
        gearR.push([0, -1, 0, 1, 2, 1, WOOD], [0, 1, 0, 1, 7, 1, BLADE]);
        gearL.push([-1, -2, -1, 4, 5, 1, p], [0, 0, -2, 2, 1, 1, a], [1, -1, -2, 1, 3, 1, a]);
    } else if (kind === 5) {
        head.push(
            [0, 4, 0, 4, 1, 5, GOLD],
            [0, 5, 0, 1, 1, 1, GOLD],
            [3, 5, 0, 1, 1, 1, GOLD],
            [0, 5, 4, 1, 1, 1, GOLD],
            [3, 5, 4, 1, 1, 1, GOLD],
            [3, 0, 0, 1, 1, 5, hair]
        );
        torso.push([-1, -2, -1, 1, 7, 6, pd], [0, 4, -1, 4, 1, 6, a], [3, 0, 1, 1, 4, 2, a]);
        gearR.push([0, -2, 0, 1, 8, 1, GOLD], [0, 6, 0, 1, 1, 1, 0x66e0ff, 2.2]);
    } else if (kind === 6) {
        torso[0][6] = GOLD;
        torso.push([3, 1, 1, 1, 3, 2, p], [0, 4, -1, 4, 1, 6, shade(GOLD, 0.8)]);
        arm[0][6] = GOLD;
        head.push(
            [0, 2, 0, 4, 3, 5, GOLD],
            [3, 2, 1, 1, 1, 3, GLOW_GOLD, 2.5],
            [1, 5, -1, 1, 3, 1, 0xf4ead8],
            [1, 5, 5, 1, 3, 1, 0xf4ead8]
        );
        gearR.push([0, -1, 0, 1, 2, 1, WOOD], [0, 1, 0, 1, 9, 1, 0xfff0a0, 2.4]);
        gearL.push([-1, -2, -1, 4, 5, 1, GOLD], [0, -1, -2, 2, 3, 1, p]);
    } else if (kind === SHAMAN) {
        torso.push([0, 0, 0, 4, 2, 4, BARK], [3, 2, 1, 1, 2, 2, 0xe8e0c8]);
        head.push(
            [0, 4, 0, 4, 1, 5, 0xe8e0c8],
            [0, 5, 1, 1, 3, 1, a],
            [0, 5, 2, 1, 4, 1, p],
            [1, 5, 0, 1, 3, 1, 0xe8e0c8],
            [1, 5, 4, 1, 3, 1, 0xe8e0c8],
            [3, 1, 0, 1, 1, 5, 0xd0302a]
        );
        gearR.push([0, -4, 0, 1, 13, 1, WOOD], [-1, 9, -1, 3, 3, 3, 0x7affc8, 2.6]);
    }
    return { leg, torso, arm, head, gearR, gearL };
}

function buildTemplate(kind: number, tribe: number, variant: number, era: number) {
    const t = TRIBES[tribe];
    const look: Look = {
        p: kind === SHAMAN ? OCHRE : t.primary,
        a: t.accent,
        skin: SKINS[variant % SKINS.length],
        hair: HAIRS[(variant * 7 + kind) % HAIRS.length],
    };
    // The outfit in this era's materials (render/voxel.ts forEra: flint, bronze or steel).
    const raw = outfit(kind, look);
    const o = {
        leg: forEra(raw.leg, era),
        torso: forEra(raw.torso, era),
        arm: forEra(raw.arm, era),
        head: forEra(raw.head, era),
        gearR: forEra(raw.gearR, era),
        gearL: forEra(raw.gearL, era),
    };
    const root = new THREE.Group();
    const legs = [-1, 1].map((s) => joint(s < 0 ? "legL" : "legR", o.leg, [-1, -5, -1], [0, 5, s * 1]));
    const torso = joint("torso", o.torso, [-2, 0, -2], [0, 5, 0]);
    const head = joint("head", o.head, [-2, 0, -2.5], [0, 5, 0]);
    const arms = [-1, 1].map((s) => {
        const arm = joint(s < 0 ? "armL" : "armR", o.arm, [-1, -4, -0.5], [0, 5, s * 2.5]);
        const gear = s < 0 ? o.gearL : o.gearR;
        if (gear.length) arm.add(partMesh(gear, VOX, [0, -4, -0.5 + s]));
        return arm;
    });
    torso.add(head, ...arms);
    root.add(torso, ...legs);
    if (kind === HERO) root.scale.setScalar(1.35);
    return root;
}

const templates = new Map<string, THREE.Group>();

export type Mode = "idle" | "walk" | "fight" | "cheer" | "dance" | "die";
export interface PoseState {
    /** Seconds since the last frame (0 while paused: the pose freezes). */
    dt: number;
    /** Seconds, for idle, fight and dance cycles. */
    t: number;
    /** Walk cycle in radians, from distance walked (so feet match the ground). */
    phase: number;
    mode: Mode;
    /** Death progress 0..1 (mode "die"). */
    u?: number;
}
export interface Character {
    group: THREE.Group;
    pose(s: PoseState): void;
}

const blend = (dt: number, rate: number) => 1 - Math.exp(-Math.max(0, dt) * rate);

/** How each kind fights: overhead chop, alternating jabs, spear thrust, sceptre wave. */
type Style = "chop" | "jab" | "thrust" | "wave";
const STYLE: Style[] = ["chop", "chop", "jab", "thrust", "chop", "wave", "chop", "wave"];
/** Kinds with a shield on the left arm, held up to guard while fighting. */
const SHIELD = new Set([3, 4, 6]);

/**
 * A walker: a clone of the cached template for (kind, tribe, variant) and its pose function.
 * Every joint eases toward the mode's target pose, so idle → walk → fight → cheer blend.
 */
export function walkerModel(kind: number, tribe: number, variant: number, era = 0): Character {
    const key = `${kind}/${tribe}/${variant % 4}/${era}`;
    let tpl = templates.get(key);
    if (!tpl) templates.set(key, (tpl = buildTemplate(kind, tribe, variant, era)));
    const root = tpl.clone(true);
    const group = new THREE.Group();
    group.add(root);
    const get = (n: string) => root.getObjectByName(n)!;
    const [legL, legR, armL, armR, torso, head] = ["legL", "legR", "armL", "armR", "torso", "head"].map(get);
    const style = STYLE[kind];
    const shield = SHIELD.has(kind);
    // Per-walker offsets, so a crowd never moves in lockstep.
    const seed = (variant * 1.7) % 10;
    const fidget = 6 + (variant % 5);
    const pose = (s: PoseState) => {
        const k = blend(s.dt, 16);
        let l0 = 0,
            l1 = 0,
            a0 = 0.1,
            a1 = 0.1,
            lean = 0,
            twist = 0,
            sway = 0,
            bob = 0,
            reach = 0,
            look = 0,
            nod = 0,
            fall = 0;
        const t = s.t + seed;
        if (s.mode === "walk") {
            const w = Math.sin(s.phase);
            l0 = w * 0.8;
            l1 = -w * 0.8;
            a0 = -w * 0.8;
            a1 = w * 0.8;
            lean = kind === 6 ? -0.18 : -0.1;
            twist = w * 0.12; // shoulders counter the hips
            bob = Math.abs(Math.cos(s.phase)) * 0.6;
            nod = Math.cos(s.phase * 2) * 0.05;
            if (shield) a0 = 0.6 - w * 0.2; // the shield arm stays half raised on the march
        } else if (s.mode === "fight") {
            // A braced stance: front foot forward, back foot behind.
            l0 = 0.45;
            l1 = -0.35;
            if (shield) a0 = 1.3; // shield up
            const f = (t * (kind === 6 ? 1.6 : 2.2)) % 1;
            if (style === "chop") {
                // Wind up for 70% of the beat, then strike down fast.
                const strike = f < 0.7 ? f / 0.7 : 1 - (f - 0.7) / 0.3;
                a1 = 0.3 + strike * 2.6;
                lean = -0.1 - (1 - strike) * 0.2;
                twist = (strike - 0.5) * 0.4;
            } else if (style === "jab") {
                const j = Math.sin(t * 12);
                a0 = 1.5 + Math.max(0, j) * 0.3;
                a1 = 1.5 + Math.max(0, -j) * 0.3;
                twist = j * 0.3;
                bob = Math.abs(Math.sin(t * 6)) * 0.4;
            } else if (style === "thrust") {
                const th = Math.max(0, Math.sin(t * 9));
                a1 = 1.55;
                reach = th * 2.5;
                lean = -0.1 - th * 0.15;
            } else {
                a1 = 2.6 + Math.sin(t * 7) * 0.4;
                a0 = 0.6;
                twist = Math.sin(t * 7) * 0.2;
            }
        } else if (s.mode === "cheer") {
            const f = Math.sin(t * 8);
            a0 = a1 = 2.8 + f * 0.2;
            bob = Math.max(0, f) * 1.4;
            l0 = l1 = Math.max(0, f) * 0.3;
            nod = -0.15;
        } else if (s.mode === "dance") {
            const f = Math.sin(t * 5);
            a0 = 2.2 + f * 0.6;
            a1 = 2.2 - f * 0.6;
            l0 = Math.max(0, f) * 0.7;
            l1 = Math.max(0, -f) * 0.7;
            bob = Math.abs(f) * 0.8;
            sway = f * 0.15;
        } else if (s.mode === "die") {
            const u = Math.min(1, s.u ?? 1);
            const e = 1 - (1 - u) * (1 - u);
            fall = e * 1.45;
            a0 = a1 = 0.6 + e * 2;
            l0 = e * 0.4;
            l1 = -e * 0.2;
            nod = -e * 0.3;
        } else {
            // Idle: breathe, shift weight, look about; now and then scratch the head or stretch.
            const b = Math.sin(t * 2.2);
            bob = b * 0.15;
            sway = Math.sin(t * 0.8) * 0.05;
            look = Math.sin(t * 0.7) * 0.5 + Math.sin(t * 1.9) * 0.15;
            const cycle = t % fidget;
            if (cycle < 1.2) {
                const g = Math.sin((cycle / 1.2) * Math.PI);
                if (variant % 2)
                    a1 = 0.1 + g * 2.9; // scratch / wave
                else ((a0 = a1 = 0.1 + g * 0.6), (lean = 0.12 * g)); // stretch back
            }
            if (shield) a0 = 0.4;
        }
        legL.rotation.z += (l0 - legL.rotation.z) * k;
        legR.rotation.z += (l1 - legR.rotation.z) * k;
        armL.rotation.z += (a0 - armL.rotation.z) * k;
        armR.rotation.z += (a1 - armR.rotation.z) * k;
        armR.position.x += (reach * VOX - armR.position.x) * k;
        torso.rotation.z += (lean - torso.rotation.z) * k;
        torso.rotation.y += (twist - torso.rotation.y) * k;
        torso.rotation.x += (sway - torso.rotation.x) * k;
        torso.position.y += ((5 + bob) * VOX - torso.position.y) * k;
        head.rotation.y += (look - head.rotation.y) * blend(s.dt, 4);
        head.rotation.z += (nod - head.rotation.z) * k;
        // Topple backwards on death (the view sinks and removes the model).
        root.rotation.z += (fall - root.rotation.z) * blend(s.dt, 10);
        if (s.mode === "dance") root.rotation.y = t * 1.2;
    };
    return { group, pose };
}
