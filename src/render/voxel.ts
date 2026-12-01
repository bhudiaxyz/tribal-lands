/**
 * Voxel — the macro / micro voxel model every object in the world is built with.
 *
 * Purpose
 *   One mesher and one set of materials for walkers, buildings, trees, rocks, the totem, the
 *   cursor and the birds (and the same two-level rule, re-implemented for speed, in the terrain,
 *   water, clouds and sparks). Shapes are designed in MACRO voxels: the chunky silhouette. Each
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
 *
 * Highlights
 *   - Macro / micro sizes in world units (CONTRIBUTING.md "9. Look and feel" has the table):
 *     terrain 1 cell / 1/4 (terrain.ts MICRO); water and lava 1 cell / 1/4 texels (view.ts);
 *     buildings, trees, rocks, totem and cursor 1/12 / 1/36 (models.ts BV); walkers 1/28 / 1/84
 *     (characters.ts VOX); birds 0.14 / 0.047 before flock scale (fx/birds.ts); clouds 0.48 /
 *     0.16 (fx/clouds.ts, shader-sampled); sparks are loose 1/8 chips (fx/effects.ts).
 *
 * See also: render/characters.ts, render/models.ts, render/terrain.ts; CONTRIBUTING.md "9. Look and feel".
 */
import * as THREE from "three";

/** Micro voxels per macro voxel along each axis. */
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
