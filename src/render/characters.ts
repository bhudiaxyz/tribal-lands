/**
 * Characters — the tribespeople, built from voxel cubes and rigged for animation.
 *
 * Purpose
 *   Every walker is a small hierarchy of voxel parts (legs, torso, head, arms, gear) hung from
 *   named joints, so a pose only rotates joints. One humanoid rig wears many outfits: the kind
 *   of walker grows with the settlement it came from, like the eras of a civilisation.
 *
 * Operations
 *   - voxelFaces(boxes) / partMesh(): mayhem-miner's voxel mesher: fill a grid from boxes (later
 *     boxes paint over earlier ones) at SUB × resolution, emit only faces exposed to air, with
 *     brightness jitter per sub-voxel and a separate glowing set (HDR, blooms).
 *   - KINDS: forager, farmer, hunter, spearman, knight, lord, champion (+ the totem's shaman).
 *   - walkerModel(kind, tribe, variant): clones a cached template (geometry and materials are
 *     shared; only the joint transforms are per walker) and returns { group, pose }.
 *   - pose(s): idle / walk / fight / cheer / dance, eased by dt (frozen when dt is 0).
 *
 * Highlights
 *   - Models stand on the origin and face +x; z runs across the body.
 *   - One voxel is VOX world units: a walker is ~16 voxels (about half a cell) tall.
 *   - Skin and hair vary per walker (SKINS × HAIRS), clothes take the tribe's colours.
 *
 * See also: render/models.ts (buildings, trees, totem), render/view.ts; CONTRIBUTING.md "10. Characters".
 */
import * as THREE from "three";
import { HAIRS, shadeHex as shade, SKINS, TRIBES } from "../core/palette";

export const VOX = 1 / 28;
/**
 * The micro-voxel model: micro-voxels per (macro) model voxel along each axis. Boxes are
 * designed in macro voxels (the chunky shape); each is meshed as SUB³ micro-voxels. A macro
 * voxel keeps its own shade and its micro-voxels add a finer jitter on top, so models read as
 * chunky blocks made of finely-cut stone, wood and cloth.
 */
export const SUB = 3;

/** [x, y, z, w, h, d, colour, glow?] in voxels. */
export type Box = [number, number, number, number, number, number, number, number?];

export interface FaceSet {
    pos: number[];
    nrm: number[];
    col: number[];
}

const FACES = [0, 1, 2].flatMap((ax) =>
    [1, -1].map((s) => {
        const u = (ax + 1) % 3,
            v = (ax + 2) % 3;
        const corner = (a: number, b: number) => {
            const p = [0, 0, 0];
            p[ax] = s > 0 ? 1 : 0;
            p[u] = a;
            p[v] = b;
            return p;
        };
        const quad = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
        const n = [0, 0, 0];
        n[ax] = s;
        return { n, quad: s > 0 ? quad : quad.reverse() };
    })
);

const key = (x: number, y: number, z: number) => `${x},${y},${z}`;

export function voxelHash(x: number, y: number, z: number) {
    const h = Math.imul(x + 101, 73856093) ^ Math.imul(y + 211, 19349663) ^ Math.imul(z + 307, 83492791);
    return ((h >>> 0) % 997) / 997;
}

/** Faces of the boxes at SUB × resolution, in sub-voxel units (faceGeometry scales them back). */
export function voxelFaces(boxes: Box[]): { solid: FaceSet; glow: FaceSet } {
    const grid = new Map<string, { x: number; y: number; z: number; c: number; g: number }>();
    for (const [bx, by, bz, bw, bh, bd, c, g = 0] of boxes) {
        const x0 = Math.round(bx * SUB),
            y0 = Math.round(by * SUB),
            z0 = Math.round(bz * SUB);
        for (let x = x0; x < x0 + bw * SUB; x++)
            for (let y = y0; y < y0 + bh * SUB; y++)
                for (let z = z0; z < z0 + bd * SUB; z++) grid.set(key(x, y, z), { x, y, z, c, g });
    }
    const solid: FaceSet = { pos: [], nrm: [], col: [] };
    const glow: FaceSet = { pos: [], nrm: [], col: [] };
    const rgb = new THREE.Color();
    for (const { x, y, z, c, g } of grid.values()) {
        const macro = voxelHash(Math.floor(x / SUB), Math.floor(y / SUB), Math.floor(z / SUB));
        const j = (0.88 + 0.16 * macro) * (0.93 + 0.12 * voxelHash(x, y, z));
        rgb.setHex(c).multiplyScalar(g > 0 ? g : j);
        const set = g > 0 ? glow : solid;
        for (const { n, quad } of FACES) {
            if (grid.has(key(x + n[0], y + n[1], z + n[2]))) continue;
            for (const i of [0, 1, 2, 0, 2, 3]) {
                const q = quad[i];
                set.pos.push(x + q[0], y + q[1], z + q[2]);
                set.nrm.push(n[0], n[1], n[2]);
                set.col.push(rgb.r, rgb.g, rgb.b);
            }
        }
    }
    return { solid, glow };
}

export function faceGeometry(f: FaceSet, scale: number) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(f.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(f.nrm, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(f.col, 3));
    g.scale(scale / SUB, scale / SUB, scale / SUB);
    return g;
}

/** Shared by every voxel model: one lit and one glowing material, so the shader count stays tiny. */
export const SOLID = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
export const GLOW = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

/** Lit + glow meshes for a set of boxes, at voxel size `scale`, shifted by `offset` voxels. */
export function partMesh(boxes: Box[], scale: number, offset: number[] = [0, 0, 0]) {
    const g = new THREE.Group();
    const { solid, glow } = voxelFaces(boxes);
    for (const [f, mat] of [
        [solid, SOLID],
        [glow, GLOW],
    ] as const) {
        if (!f.pos.length) continue;
        const m = new THREE.Mesh(faceGeometry(f, scale), mat);
        m.position.set(offset[0] * scale, offset[1] * scale, offset[2] * scale);
        m.castShadow = mat === SOLID;
        g.add(m);
    }
    return g;
}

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

const STEEL = 0x9aa2ae,
    WOOD = 0x7a4e2a,
    GOLD = 0xf2c23a,
    DARK = 0x1a1418;

/** Boxes per part for each kind. Torso 4 × 5 × 4 at the hip joint, head 4 × 4 × 4. */
function outfit(kind: number, l: Look) {
    const { p, a, skin, hair } = l;
    const pd = shade(p, 0.7);
    const legC = kind >= 4 ? STEEL : kind === 0 ? skin : shade(p, 0.55);
    const boots = kind >= 3 ? DARK : 0x5a3a22;
    const leg: Box[] = [
        [0, 0, 0, 2, 2, 2, boots],
        [0, 2, 0, 2, 3, 2, legC],
    ];
    const torso: Box[] = [
        [0, 0, 0, 4, 5, 4, p],
        [0, 0, 0, 4, 1, 4, kind >= 3 ? 0x4a3020 : pd],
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
        torso.push([0, 0, 0, 4, 2, 4, 0x8a6a3a], [1, 3, 0, 2, 2, 4, skin]);
    } else if (kind === 1) {
        head.push([-1, 4, -1, 6, 1, 7, 0xe8c860], [0, 5, 0, 4, 1, 5, 0xd8b048]);
        gearR.push([0, -6, 0, 1, 10, 1, WOOD], [1, -6, 0, 2, 1, 1, STEEL]);
    } else if (kind === 2) {
        head.push([0, 3, -1, 4, 3, 7, 0x8a6a48], [1, 6, 1, 2, 1, 3, 0x6a4a30]);
        torso.push([-1, 1, 1, 1, 5, 2, WOOD], [-1, 5, 0, 1, 1, 1, WOOD], [-1, 0, 3, 1, 1, 1, WOOD]);
    } else if (kind === 3) {
        head.push([0, 3, 0, 4, 2, 5, 0x6a4a2a]);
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
        gearR.push([0, -1, 0, 1, 2, 1, WOOD], [0, 1, 0, 1, 7, 1, 0xd8dce4]);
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
            [3, 2, 1, 1, 1, 3, 0xffe080, 2.5],
            [1, 5, -1, 1, 3, 1, 0xf4ead8],
            [1, 5, 5, 1, 3, 1, 0xf4ead8]
        );
        gearR.push([0, -1, 0, 1, 2, 1, WOOD], [0, 1, 0, 1, 9, 1, 0xfff0a0, 2.4]);
        gearL.push([-1, -2, -1, 4, 5, 1, GOLD], [0, -1, -2, 2, 3, 1, p]);
    } else if (kind === SHAMAN) {
        torso.push([0, 0, 0, 4, 2, 4, 0x8a6a3a], [3, 2, 1, 1, 2, 2, 0xe8e0c8]);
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

function buildTemplate(kind: number, tribe: number, variant: number) {
    const t = TRIBES[tribe];
    const look: Look = {
        p: kind === SHAMAN ? 0x8a5a3a : t.primary,
        a: t.accent,
        skin: SKINS[variant % SKINS.length],
        hair: HAIRS[(variant * 7 + kind) % HAIRS.length],
    };
    const o = outfit(kind, look);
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
    if (kind === HERO_KIND) root.scale.setScalar(1.35);
    return root;
}
const HERO_KIND = 6;

const templates = new Map<string, THREE.Group>();

export type Mode = "idle" | "walk" | "fight" | "cheer" | "dance";
export interface PoseState {
    dt: number;
    t: number;
    /** Walk cycle in radians, from distance walked. */
    phase: number;
    mode: Mode;
}
export interface Character {
    group: THREE.Group;
    pose(s: PoseState): void;
}

const blend = (dt: number, rate: number) => 1 - Math.exp(-Math.max(0, dt) * rate);

export function walkerModel(kind: number, tribe: number, variant: number): Character {
    const k = `${kind}/${tribe}/${variant % 4}`;
    let tpl = templates.get(k);
    if (!tpl) templates.set(k, (tpl = buildTemplate(kind, tribe, variant)));
    const root = tpl.clone(true);
    const group = new THREE.Group();
    group.add(root);
    const get = (n: string) => root.getObjectByName(n)!;
    const [legL, legR, armL, armR, torso, head] = ["legL", "legR", "armL", "armR", "torso", "head"].map(get);
    const seed = variant * 1.7;
    const pose = (s: PoseState) => {
        const k = blend(s.dt, 16);
        let l0 = 0,
            l1 = 0,
            a0 = 0.1,
            a1 = 0.1,
            lean = 0,
            bob = 0,
            look = 0,
            spin = 0;
        const t = s.t + seed;
        if (s.mode === "walk") {
            const w = Math.sin(s.phase);
            l0 = w * 0.8;
            l1 = -w * 0.8;
            a0 = -w * 0.8;
            a1 = w * 0.8;
            lean = -0.1;
            bob = Math.abs(Math.cos(s.phase)) * 0.6;
        } else if (s.mode === "fight") {
            const f = Math.sin(t * 14);
            a1 = 1.6 + f * 1.1;
            a0 = 0.9;
            lean = -0.25 - f * 0.08;
            l0 = 0.5;
            l1 = -0.4;
        } else if (s.mode === "cheer") {
            const f = Math.sin(t * 8);
            a0 = a1 = 2.8 + f * 0.2;
            bob = Math.max(0, f) * 1.2;
        } else if (s.mode === "dance") {
            const f = Math.sin(t * 5);
            a0 = 2.2 + f * 0.6;
            a1 = 2.2 - f * 0.6;
            l0 = Math.max(0, f) * 0.7;
            l1 = Math.max(0, -f) * 0.7;
            bob = Math.abs(f) * 0.8;
            spin = t * 1.2;
        } else {
            const b = Math.sin(t * 2.2);
            bob = b * 0.15;
            look = Math.sin(t * 0.7) * 0.4;
        }
        legL.rotation.z += (l0 - legL.rotation.z) * k;
        legR.rotation.z += (l1 - legR.rotation.z) * k;
        armL.rotation.z += (a0 - armL.rotation.z) * k;
        armR.rotation.z += (a1 - armR.rotation.z) * k;
        torso.rotation.z += (lean - torso.rotation.z) * k;
        torso.position.y += ((5 + bob) * VOX - torso.position.y) * k;
        head.rotation.y += (look - head.rotation.y) * blend(s.dt, 4);
        if (s.mode === "dance") root.rotation.y = spin;
    };
    return { group, pose };
}
