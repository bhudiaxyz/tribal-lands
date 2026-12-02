/**
 * Terrain — the island as chunked micro-voxel meshes: terraced columns, tiled tops, strata.
 *
 * Purpose
 *   Turns a World's heightmap into geometry that reads like the chunky tiles of the era, in 3D
 *   and at fine voxel detail. A cell is one macro column; its faces are built from MICRO × MICRO
 *   micro-voxel tiles (a level is MICRO / 2 tiles tall), each jittered in colour, with a cell's
 *   own shade under that (the same two-level model as render/voxel.ts). A few micro-voxels
 *   stand proud of the tops as tufts and pebbles. Exposed sides show bands of turf, earth and
 *   stone level by level; the island's outer wall falls to a strata-banded underside, so it
 *   floats in the sky like a diorama.
 *
 * Operations
 *   - terrainChunk(w, p, cx, cy): geometry for the CHUNK × CHUNK cells of chunk (cx, cy), in
 *     world units: cell (x, y) spans [x - N/2, x - N/2 + 1] × [y - N/2, ...], a level is STEP tall.
 *   - dirtyChunks(prev, w): which chunks changed since the snapshot `prev` (heights, decor, sea),
 *     including neighbours whose side faces depend on a changed cell. snapshot(w) takes one.
 *   - undersideGeometry(p): the island's flat underside.
 *   - cellX / cellZ: world x / z of a cell centre.
 *   - setTerrainDetail(micro): the tier's micro tiles per cell (render/tier.ts), before meshing.
 *
 * Highlights
 *   - Only dirty chunks rebuild, so raising land stays smooth even at micro-voxel detail.
 *   - Water columns draw their seabed; the water itself is a separate box (view.ts).
 *
 * See also: core/world.ts, core/palette.ts, render/view.ts; CONTRIBUTING.md "9. Look and feel".
 */
import * as THREE from "three";
import { shadeHex as shade, topColor, type BiomePalette } from "../core/palette";
import { DECO_SWAMP, idx, inside, N, type World } from "../core/world";
import { voxelHash } from "./voxel";

export const STEP = 0.5;
/**
 * Micro-voxel tiles per cell edge (a micro-voxel is 1 / MICRO world units): 4 on capable tiers,
 * 2 on old devices (render/tier.ts). Set once at boot, before any terrain is meshed.
 */
export let MICRO = 4;
let M = 1 / MICRO;
let ROWS = Math.round(STEP * MICRO);
/** Micro relief: a tuft or pebble one half-micro-voxel proud of the top. */
let RELIEF = 0.5 * M;
export function setTerrainDetail(micro: number) {
    MICRO = Math.max(2, Math.round(micro));
    M = 1 / MICRO;
    ROWS = Math.round(STEP * MICRO);
    RELIEF = 0.5 * M;
}
/** Levels of rock below sea level 0 to the island's underside. */
export const BASE = 6;
export const CHUNK = 8;
export const CHUNKS = N / CHUNK;
/** Half the island (world units): cell (x, y) sits at world (x - H0 + 0.5, ·, y - H0 + 0.5). */
export const H0 = N / 2;

export const cellX = (x: number) => x - H0 + 0.5;
export const cellZ = (y: number) => y - H0 + 0.5;

export interface Snapshot {
    h: Uint8Array;
    deco: Uint8Array;
    sea: number;
}
export const snapshot = (w: World): Snapshot => ({ h: w.h.slice(), deco: w.deco.slice(), sea: w.sea });

export function dirtyChunks(prev: Snapshot, w: World): Set<number> {
    const out = new Set<number>();
    if (prev.sea !== w.sea) {
        for (let i = 0; i < CHUNKS * CHUNKS; i++) out.add(i);
        return out;
    }
    for (let i = 0; i < N * N; i++) {
        if (prev.h[i] === w.h[i] && prev.deco[i] === w.deco[i]) continue;
        const x = i % N,
            y = (i / N) | 0;
        for (const [dx, dy] of [
            [0, 0],
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
        ])
            if (inside(x + dx, y + dy)) out.add((((y + dy) / CHUNK) | 0) * CHUNKS + (((x + dx) / CHUNK) | 0));
    }
    return out;
}

const DIRS = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
];

class Buf {
    pos: number[] = [];
    nrm: number[] = [];
    col: number[] = [];
    private c = new THREE.Color();
    /** A quad from corner o along edges u and v (counter-clockwise seen from the normal side). */
    quad(o: number[], u: number[], v: number[], n: number[], hex: number, k: number) {
        this.c.setHex(hex).multiplyScalar(k);
        const p = [
            o,
            [o[0] + u[0], o[1] + u[1], o[2] + u[2]],
            [o[0] + u[0] + v[0], o[1] + u[1] + v[1], o[2] + u[2] + v[2]],
            [o[0] + v[0], o[1] + v[1], o[2] + v[2]],
        ];
        for (const i of [0, 1, 2, 0, 2, 3]) {
            this.pos.push(p[i][0], p[i][1], p[i][2]);
            this.nrm.push(n[0], n[1], n[2]);
            this.col.push(this.c.r, this.c.g, this.c.b);
        }
    }
    geometry() {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
        g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nrm, 3));
        g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
        g.computeBoundingSphere();
        return g;
    }
}

export function terrainChunk(w: World, p: BiomePalette, cx: number, cy: number) {
    const b = new Buf();
    for (let y = cy * CHUNK; y < (cy + 1) * CHUNK; y++)
        for (let x = cx * CHUNK; x < (cx + 1) * CHUNK; x++) column(b, w, p, x, y);
    return b.geometry();
}

function column(b: Buf, w: World, p: BiomePalette, x: number, y: number) {
    const i = idx(x, y);
    const h = w.h[i];
    const top = h * STEP;
    const x0 = x - H0,
        z0 = y - H0;
    const land = h > w.sea;
    const base = w.deco[i] === DECO_SWAMP ? p.swamp : topColor(p, h, w.sea);
    const cell = 0.92 + 0.1 * voxelHash(x, h, y);
    // Top: MICRO × MICRO micro-voxel tiles; a few stand proud as tufts (lighter) or pebbles.
    for (let sy = 0; sy < MICRO; sy++)
        for (let sx = 0; sx < MICRO; sx++) {
            const mx = x * MICRO + sx,
                mz = y * MICRO + sy;
            const j = cell * (0.9 + 0.16 * voxelHash(mx, h * 7, mz));
            const ax = x0 + sx * M,
                az = z0 + sy * M;
            const r = voxelHash(mz, 91, mx);
            if (land && r < 0.045 && w.deco[i] !== DECO_SWAMP) {
                const t = top + RELIEF;
                const hex = r < 0.035 ? shade(base, 1.12) : shade(base, 0.8);
                b.quad([ax, t, az], [0, 0, M], [M, 0, 0], [0, 1, 0], hex, j);
                b.quad([ax + M, top, az], [0, RELIEF, 0], [0, 0, M], [1, 0, 0], hex, j * 0.85);
                b.quad([ax, top, az + M], [0, RELIEF, 0], [0, 0, -M], [-1, 0, 0], hex, j * 0.85);
                b.quad([ax + M, top, az + M], [0, RELIEF, 0], [-M, 0, 0], [0, 0, 1], hex, j * 0.75);
                b.quad([ax, top, az], [0, RELIEF, 0], [M, 0, 0], [0, 0, -1], hex, j * 0.75);
            } else b.quad([ax, top, az], [0, 0, M], [M, 0, 0], [0, 1, 0], base, j);
        }
    // Sides: per exposed level, MICRO × ROWS micro-voxel tiles.
    for (const [dx, dy] of DIRS) {
        const nx = x + dx,
            ny = y + dy;
        const nh = inside(nx, ny) ? w.h[idx(nx, ny)] : -BASE;
        if (nh >= h) continue;
        // Origin and the along-face direction for this side (wound to face outward).
        let o: number[], u: number[];
        if (dx === 1) ((o = [x0 + 1, 0, z0 + 1]), (u = [0, 0, -1]));
        else if (dx === -1) ((o = [x0, 0, z0]), (u = [0, 0, 1]));
        else if (dy === 1) ((o = [x0, 0, z0 + 1]), (u = [1, 0, 0]));
        else ((o = [x0 + 1, 0, z0]), (u = [-1, 0, 0]));
        const face = dx ? 0.92 : 0.8;
        for (let l = nh; l < h; l++) {
            let hex: number;
            if (l === h - 1 && land) hex = shade(base, 0.82);
            else if (l >= h - 3 && l >= 0) hex = p.dirt;
            else if (l >= 0) hex = p.stone;
            else hex = l % 2 ? shade(p.stone, 0.8) : shade(p.dirt, 0.7);
            const lv = 0.9 + 0.12 * voxelHash(x * 3 + dx, l, y * 3 + dy);
            for (let row = 0; row < ROWS; row++) {
                // Turf lip: the top micro row of the top level keeps the top colour.
                const rowHex = l === h - 1 && land && row === ROWS - 1 ? base : hex;
                for (let s = 0; s < MICRO; s++) {
                    const j =
                        face *
                        lv *
                        (0.9 + 0.16 * voxelHash(x * 5 + s * dy + dx * 3, l * ROWS + row, y * 5 + s * dx + dy * 3));
                    b.quad(
                        [o[0] + u[0] * s * M, (l * ROWS + row) * M, o[2] + u[2] * s * M],
                        [u[0] * M, 0, u[2] * M],
                        [0, M, 0],
                        [dx, 0, dy],
                        rowHex,
                        j
                    );
                }
            }
        }
    }
}

export function undersideGeometry(p: BiomePalette) {
    const b = new Buf();
    b.quad([-H0, -BASE * STEP, -H0], [N, 0, 0], [0, 0, N], [0, -1, 0], shade(p.stone, 0.5), 1);
    return b.geometry();
}
