/**
 * Terrain — the island as chunked micro-voxel meshes: terraced columns, tiled tops, strata.
 *
 * Purpose
 *   Turns a World's heightmap into geometry that reads like the chunky tiles of the era, in 3D
 *   and at fine voxel detail. A cell is one macro column; its faces are built from MICRO × MICRO
 *   micro-voxel tiles (a level is MICRO / 2 tiles tall), each jittered in colour, with a cell's
 *   own shade under that (the same two-level model as render/voxel.ts; MICRO is set there). Tops
 *   shade into the foot of higher neighbours' walls, and walls into the ground (render/voxel.ts AO). A few micro-voxels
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
import { AO, FLAT, faceSetGeometry, MICRO, quadTriangles, voxelHash, type FaceSet } from "./voxel";

export const STEP = 0.5;
/** Levels of rock below sea level 0 to the island's underside. */
export const BASE = 6;
export const CHUNK = 8;
/** Chunks along each side of the current world (the last may be partial). */
export let CHUNKS = Math.ceil(N / CHUNK);
/** Half the island (world units): cell (x, y) sits at world (x - H0 + 0.5, ·, y - H0 + 0.5). */
export let H0 = N / 2;
/** Re-derive CHUNKS and H0 for a new world's size (core/world.ts N); the view calls it first. */
export function fitTerrain() {
    CHUNKS = Math.ceil(N / CHUNK);
    H0 = N / 2;
}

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

const FOOT = [AO[1], AO[1], 1, 1];

const DIRS = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
];

class Buf implements FaceSet {
    pos: number[] = [];
    nrm: number[] = [];
    col: number[] = [];
    /** Per vertex: how far its column moved (world units, old − new) and when (terrainMaterial). */
    rise: number[] = [];
    private c = new THREE.Color();
    /**
     * A quad from corner o along edges u and v (counter-clockwise seen from the normal side).
     * ao: per-corner shade (o, o + u, o + u + v, o + v), split along the brighter diagonal.
     */
    quad(o: number[], u: number[], v: number[], n: number[], hex: number, k: number, ao = FLAT) {
        this.c.setHex(hex).multiplyScalar(k);
        const p = [
            o,
            [o[0] + u[0], o[1] + u[1], o[2] + u[2]],
            [o[0] + u[0] + v[0], o[1] + u[1] + v[1], o[2] + u[2] + v[2]],
            [o[0] + v[0], o[1] + v[1], o[2] + v[2]],
        ];
        for (const i of quadTriangles(ao)) {
            this.pos.push(p[i][0], p[i][1], p[i][2]);
            this.nrm.push(n[0], n[1], n[2]);
            this.col.push(this.c.r * ao[i], this.c.g * ao[i], this.c.b * ao[i]);
        }
    }
    geometry() {
        const g = faceSetGeometry(this);
        if (this.rise.length) g.setAttribute("rise", new THREE.Float32BufferAttribute(this.rise, 2));
        g.computeBoundingSphere();
        return g;
    }
}

/**
 * The chunk's geometry. With `prev` (the terrain before an edit) and the time `t0`, every column
 * that moved starts at its old height and eases to its new one (terrainMaterial); a sea change
 * moves nothing.
 */
export function terrainChunk(w: World, p: BiomePalette, cx: number, cy: number, prev?: Snapshot, t0 = 0) {
    const b = new Buf();
    const moves = !!prev && prev.sea === w.sea;
    for (let y = cy * CHUNK; y < Math.min(N, (cy + 1) * CHUNK); y++)
        for (let x = cx * CHUNK; x < Math.min(N, (cx + 1) * CHUNK); x++) {
            const from = b.pos.length / 3;
            column(b, w, p, x, y);
            const i = idx(x, y);
            const dy = moves ? (prev.h[i] - w.h[i]) * STEP : 0;
            for (let k = from; k < b.pos.length / 3; k++) b.rise.push(dy, t0);
        }
    return b.geometry();
}

/** Seconds a raised or lowered column takes to ease into place. */
const RISE_S = 0.22;
/** The view's clock (seconds), for the columns easing into place. */
export const TERRAIN_NOW = { value: 0 };
/** The terrain's material: lit vertex colours, moved columns easing from their old height. */
export function terrainMaterial() {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    m.onBeforeCompile = (sh) => {
        sh.uniforms.uNow = TERRAIN_NOW;
        sh.vertexShader = sh.vertexShader
            .replace("#include <common>", "#include <common>\nattribute vec2 rise;\nuniform float uNow;")
            .replace(
                "#include <begin_vertex>",
                `#include <begin_vertex>
                transformed.y += rise.x * (1.0 - smoothstep(0.0, 1.0, (uNow - rise.y) / ${RISE_S.toFixed(2)}));`
            );
    };
    m.customProgramCacheKey = () => "terrain-rise";
    return m;
}

function column(b: Buf, w: World, p: BiomePalette, x: number, y: number) {
    // Micro-voxel size, rows per level, and the relief of a tuft or pebble (half a micro voxel).
    const M = 1 / MICRO,
        ROWS = Math.round(STEP * MICRO),
        RELIEF = 0.5 * M;
    const i = idx(x, y);
    const h = w.h[i];
    const top = h * STEP;
    const x0 = x - H0,
        z0 = y - H0;
    const land = h > w.sea;
    const base = w.deco[i] === DECO_SWAMP ? p.swamp : topColor(p, h, w.sea);
    const cell = 0.92 + 0.1 * voxelHash(x, h, y);
    // Corner shading where the top meets a higher neighbour's wall (render/voxel.ts AO).
    const up = (dx: number, dy: number) => inside(x + dx, y + dy) && w.h[idx(x + dx, y + dy)] > h;
    const W = up(-1, 0),
        E = up(1, 0),
        S = up(0, -1),
        Nn = up(0, 1);
    const shaded = W || E || S || Nn || up(-1, -1) || up(1, -1) || up(-1, 1) || up(1, 1);
    /** The shade of a top corner at micro position (a, c) of the cell, 0..MICRO each. */
    const occ = (a: number, c: number) => {
        const ex = a === 0 ? -1 : a === MICRO ? 1 : 0,
            ez = c === 0 ? -1 : c === MICRO ? 1 : 0;
        const s1 = ex < 0 ? W : ex > 0 && E,
            s2 = ez < 0 ? S : ez > 0 && Nn;
        return AO[s1 && s2 ? 3 : +s1 + +s2 + +(!!ex && !!ez && up(ex, ez))];
    };
    const ao = [1, 1, 1, 1];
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
            } else if (shaded) {
                ao[0] = occ(sx, sy);
                ao[1] = occ(sx, sy + 1);
                ao[2] = occ(sx + 1, sy + 1);
                ao[3] = occ(sx + 1, sy);
                b.quad([ax, top, az], [0, 0, M], [M, 0, 0], [0, 1, 0], base, j, ao);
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
                        j,
                        // The foot of a wall standing on lower ground shades into the crease.
                        row === 0 && l === nh && nh > -BASE ? FOOT : FLAT
                    );
                }
            }
        }
    }
}

/** The island's underside hangs UNDER_D levels deep at its middle, tapering to nothing at the rim. */
const UNDER_D = 10;
/**
 * The underside: a column of rock under every cell, deepest in the middle and ragged (a hash per
 * cell), so the island reads as a lump of earth torn from the ground. Darker the deeper it hangs.
 */
export function undersideGeometry(p: BiomePalette) {
    const b = new Buf();
    const top = -BASE * STEP;
    const depth = new Float32Array(N * N);
    for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
            const r = Math.hypot(x + 0.5 - N / 2, y + 0.5 - N / 2) / (N / 2);
            // Flat-topped profile: deep almost to the rim, so it shows below the edges at a low tilt.
            const k = Math.max(0, 1 - r ** 4);
            depth[x + y * N] = Math.round(UNDER_D * k * (0.55 + 0.45 * voxelHash(x, y, 41))) * STEP;
        }
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= N || y >= N ? 0 : depth[x + y * N]);
    for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
            const d = depth[x + y * N],
                X = x - H0,
                Z = y - H0,
                bot = top - d;
            b.quad(
                [X, bot, Z],
                [1, 0, 0],
                [0, 0, 1],
                [0, -1, 0],
                shade(p.stone, 0.5),
                0.75 - 0.35 * (d / (UNDER_D * STEP))
            );
            // Sides only where the neighbour hangs shorter; quad's u × v is the face normal.
            const side = (nd: number, o: number[], v: number[], n: number[]) => {
                if (nd < d) b.quad(o, [0, d - nd, 0], v, n, shade(p.stone, 0.5), 0.6);
            };
            side(at(x, y - 1), [X, bot, Z], [1, 0, 0], [0, 0, -1]);
            side(at(x, y + 1), [X + 1, bot, Z + 1], [-1, 0, 0], [0, 0, 1]);
            side(at(x - 1, y), [X, bot, Z + 1], [0, 0, -1], [-1, 0, 0]);
            side(at(x + 1, y), [X + 1, bot, Z], [0, 0, 1], [1, 0, 0]);
        }
    return b.geometry();
}
