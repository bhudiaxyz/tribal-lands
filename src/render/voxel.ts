/**
 * Voxel — the macro / micro voxel model every object in the world is built with.
 *
 * Purpose
 *   The code every voxel object shares: one mesher and one set of materials for walkers,
 *   buildings, trees, rocks, the totem, the cursor and the birds (the same two-level rule is
 *   re-implemented, for speed, in the terrain, water, clouds and chips). Shapes are designed in MACRO voxels: the chunky silhouette. Each
 *   macro voxel is meshed as SUB × SUB × SUB MICRO voxels. A macro voxel keeps its own shade and
 *   every micro voxel adds a finer jitter on top, so things read as chunky blocks made of
 *   finely cut stone, wood and cloth.
 *
 * Operations
 *   - voxelFaces(boxes): fills a micro grid from macro boxes (later boxes paint over earlier
 *     ones), emits only faces exposed to air with per-macro and per-micro brightness jitter,
 *     split into a lit set and a glowing set (HDR, blooms). From mayhem-miner's mesher.
 *   - faceGeometry(f, scale): a BufferGeometry at `scale` world units per macro voxel.
 *   - partMesh(boxes, scale, offset): lit + glow meshes in a Group.
 *   - voxelHash(x, y, z): the stable lattice hash all jitter uses.
 *   - SOLID / GLOW: the two shared materials.
 *   - setVoxelDetail(sub): the tier's micro voxels per macro voxel (render/tier.ts), before meshing.
 *   - Prop builders (buildings.ts, nature.ts, food.ts, the cursor): BV, Geo, geo(boxes), pyramid /
 *     gable / ring shapes. Their colours are in core/colors.ts, era palettes in render/materials.ts.
 *
 * Highlights
 *   - Macro / micro sizes in world units (CONTRIBUTING.md "9. Look and feel" has the table):
 *     terrain 1 cell / 1/4 (terrain.ts MICRO); water and lava 1 cell / 1/4 texels (view.ts);
 *     buildings, trees, rocks, totem and cursor 1/12 / 1/36 (BV, below); walkers 1/28 / 1/84
 *     (characters.ts VOX); birds 0.14 / 0.047 before flock scale (fx/birds.ts); clouds 0.48 /
 *     0.16 (fx/clouds.ts, shader-sampled); sparks are loose 1/8 chips (fx/effects.ts).
 *
 * See also: render/characters.ts (people), render/buildings.ts, render/nature.ts, render/terrain.ts;
 * CONTRIBUTING.md "9. Look and feel".
 */
import * as THREE from "three";

/**
 * Micro voxels per macro voxel along each axis: 3 on capable tiers, fewer on old devices
 * (render/tier.ts; 1 = macro voxels only). Set once at boot, before anything is meshed, because
 * every model's geometry is cached.
 */
export let SUB = 3;
export function setVoxelDetail(sub: number) {
    SUB = Math.max(1, Math.round(sub));
}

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

/** Grid key: a number, not a string (meshing every model at boot is dominated by these lookups). */
const key = (x: number, y: number, z: number) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);

/**
 * Surface relief, so a macro voxel's faces read as hewn rather than flat. NOTCH: share of micro
 * voxels on an outside edge knocked off (from SUB 3: at SUB 2 a micro voxel is a quarter of the
 * face, too big a bite). BUMP: share of upward faces with one micro voxel standing proud (from
 * SUB 2). Glowing voxels (eyes, windows, embers) keep their exact shape.
 */
const NOTCH = 0.22,
    BUMP = 0.05;

export function voxelHash(x: number, y: number, z: number) {
    const h = Math.imul(x + 101, 73856093) ^ Math.imul(y + 211, 19349663) ^ Math.imul(z + 307, 83492791);
    return ((h >>> 0) % 997) / 997;
}

/** Faces of the boxes at SUB × resolution, in sub-voxel units (faceGeometry scales them back). */
export function voxelFaces(boxes: Box[]): { solid: FaceSet; glow: FaceSet } {
    type Cell = { x: number; y: number; z: number; c: number; g: number };
    const grid = new Map<number, Cell>();
    for (const [bx, by, bz, bw, bh, bd, c, g = 0] of boxes) {
        const x0 = Math.round(bx * SUB),
            y0 = Math.round(by * SUB),
            z0 = Math.round(bz * SUB);
        for (let x = x0; x < x0 + bw * SUB; x++)
            for (let y = y0; y < y0 + bh * SUB; y++)
                for (let z = z0; z < z0 + bd * SUB; z++) grid.set(key(x, y, z), { x, y, z, c, g });
    }
    if (SUB >= 2) {
        const has = (x: number, y: number, z: number) => grid.has(key(x, y, z));
        const notch: number[] = [];
        const bumps: Cell[] = [];
        for (const v of grid.values()) {
            if (v.g > 0) continue;
            const { x, y, z } = v;
            const ex = !has(x + 1, y, z) || !has(x - 1, y, z),
                ey = !has(x, y + 1, z) || !has(x, y - 1, z),
                ez = !has(x, y, z + 1) || !has(x, y, z - 1);
            // An edge (open on two axes) of something at least a block thick: three or more solid
            // neighbours, so one-micro-voxel lines (ropes, staffs) never break up.
            const solid =
                +has(x + 1, y, z) +
                +has(x - 1, y, z) +
                +has(x, y + 1, z) +
                +has(x, y - 1, z) +
                +has(x, y, z + 1) +
                +has(x, y, z - 1);
            if (SUB >= 3 && +ex + +ey + +ez >= 2 && solid >= 3 && voxelHash(x * 3 + 1, y * 5 + 2, z * 7 + 3) < NOTCH)
                notch.push(key(x, y, z));
            else if (!has(x, y + 1, z) && voxelHash(x * 5 + 4, y * 3 + 1, z * 11 + 2) < BUMP)
                bumps.push({ ...v, y: y + 1 });
        }
        for (const k of notch) grid.delete(k);
        for (const b of bumps) if (grid.has(key(b.x, b.y - 1, b.z))) grid.set(key(b.x, b.y, b.z), b);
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

// ---- Shared builders for props (buildings, nature, totem, cursor) ----------------------------------

/** Building, prop and cursor macro-voxel size in world units: twelve macro voxels per cell. */
export const BV = 1 / 12;

/** A prop's geometry: lit voxels and (optionally) glowing ones, sharing SOLID / GLOW. */
export interface Geo {
    solid: THREE.BufferGeometry;
    glow?: THREE.BufferGeometry;
}

/** Mesh macro boxes (BV scale) into a Geo centred on (cx, cz) voxels, standing on y = 0. */
export function geo(boxes: Box[], cx = 6, cz = 6): Geo {
    const { solid, glow } = voxelFaces(boxes);
    const make = (f: FaceSet) => faceGeometry(f, BV).translate(-cx * BV, 0, -cz * BV);
    return { solid: make(solid), glow: glow.pos.length ? make(glow) : undefined };
}

/** Square layers shrinking by one voxel each side: a hipped roof, a cone, a canopy. */
export function pyramid(
    x: number,
    y: number,
    z: number,
    w: number,
    layers: number,
    c: number,
    alt = c,
    step = 1
): Box[] {
    const out: Box[] = [];
    for (let i = 0; i < layers && w - 2 * i > 0; i++)
        out.push([x + i, y + i * step, z + i, w - 2 * i, step, w - 2 * i, i % 2 ? alt : c]);
    return out;
}

/** A gabled roof running along x: layers shrinking in z. */
export function gable(x: number, y: number, z: number, w: number, d: number, c: number, alt = c): Box[] {
    const out: Box[] = [];
    for (let i = 0; 2 * i < d; i++) out.push([x, y + i, z + i, w, 1, d - 2 * i, i % 2 ? alt : c]);
    return out;
}

/** Four walls of a hollow square, w across. */
export function ring(x: number, y: number, z: number, w: number, h: number, c: number): Box[] {
    return [
        [x, y, z, w, h, 1, c],
        [x, y, z + w - 1, w, h, 1, c],
        [x, y, z, 1, h, w, c],
        [x + w - 1, y, z, 1, h, w, c],
    ];
}
