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
 *   - terrainChunk(w, p, cx, cy, prev?, t0?): geometry for the CHUNK × CHUNK cells of chunk (cx, cy), in
 *     world units: cell (x, y) spans [x - N/2, x - N/2 + 1] × [y - N/2, ...], a level is STEP tall.
 *   - dirtyChunks(prev, w): which chunks changed since the snapshot `prev` (heights, decor, sea),
 *     including neighbours whose side faces depend on a changed cell. snapshot(w) takes one.
 *   - undersideGeometry(p): the island's underside, rock hanging deepest in the middle.
 *   - terrainMaterial(): the land's shader: edits pop in column by column (prev, t0), quakes ripple
 *     and crack the micro tiles (TERRAIN_QUAKES), a volcano's crater glows (TERRAIN_HOT), and
 *     cloud shadows drift over it (TERRAIN_CLOUD).
 *   - cellX / cellZ: world x / z of a cell centre.
 *
 * Highlights
 *   - Only dirty chunks rebuild, so raising land stays smooth even at micro-voxel detail.
 *   - Water columns draw their seabed; the water itself is a separate box (view.ts).
 *
 * See also: core/world.ts, core/palette.ts, render/view.ts; CONTRIBUTING.md "9. Look and feel".
 */
import * as THREE from "three";
import { EMBER } from "../core/colors";
import { shadeHex as shade, topColor, type BiomePalette } from "../core/palette";
import { DECO_SWAMP, idx, inside, N, type World, xOf, yOf } from "../core/world";
import { AO, FLAT, faceSetGeometry, MICRO, quadTriangles, SWAY_UNIFORMS, voxelHash, type FaceSet } from "./voxel";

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
        const x = xOf(i),
            y = yOf(i);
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
    /**
     * Per vertex: how far its column moved (world units, old − new), when, and the column's own
     * random 0..1 (terrainMaterial). Columns move whole, so their walls never part from their tops.
     */
    rise: number[] = [];
    /** Per vertex: its micro tile's own random 0..1 (the same on all its corners), for per-tile shading. */
    tile: number[] = [];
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
        const seed = voxelHash(Math.round(o[0] * 64), Math.round(o[1] * 64), Math.round(o[2] * 64) + n[1] * 7);
        for (const i of quadTriangles(ao)) {
            this.tile.push(seed);
            this.pos.push(p[i][0], p[i][1], p[i][2]);
            this.nrm.push(n[0], n[1], n[2]);
            this.col.push(this.c.r * ao[i], this.c.g * ao[i], this.c.b * ao[i]);
        }
    }
    geometry() {
        const g = faceSetGeometry(this);
        if (this.rise.length) g.setAttribute("rise", new THREE.Float32BufferAttribute(this.rise, 3));
        g.setAttribute("tile", new THREE.Float32BufferAttribute(this.tile, 1));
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
            column(b, w, p, x, y, moves ? prev.h : undefined);
            const i = idx(x, y);
            const dy = moves ? (prev.h[i] - w.h[i]) * STEP : 0;
            const seed = voxelHash(x, y, 91);
            for (let k = from; k < b.pos.length / 3; k++) b.rise.push(dy, t0, seed);
        }
    return b.geometry();
}

/** Seconds a raised or lowered column takes to ease into place. */
const RISE_S = 0.22;
/** The view's clock (seconds), for the columns easing into place. */
export const TERRAIN_NOW = { value: 0 };
/** Cloud shadows' strength on the land (0 = none; render/daylight.ts scales it by the light). */
export const TERRAIN_CLOUD = { value: 0 };
/** Recent quakes the land judders round: (x, z, start time, radius) each, in world units (view.quakeAt). */
export const QUAKES = 4;
/** A start time long past: a quake or crater slot that shows nothing (on a new world too). */
export const NO_EVENT = -99;
export const TERRAIN_QUAKES = { value: Array.from({ length: QUAKES }, () => new THREE.Vector4(0, 0, NO_EVENT, 1)) };
/** The last volcano's crater, glowing as it cools: (x, z, start time, radius) (view.hotAt). */
export const TERRAIN_HOT = { value: new THREE.Vector4(0, 0, NO_EVENT, 1) };
/** Seconds a quake's judder and a crater's glow last; the most a column waits before rising. */
export const QUAKE_S = 1.2,
    HOT_S = 4;
const STAGGER_S = 0.14;
/** The most of a cell's top tiles a path wears through, so even the busiest way keeps some grass. */
const PATH_MAX = "0.8";
/** Quake judder (world units at the epicentre) and the crater's glow (linear RGB, bright enough to bloom). */
const QUAKE_AMP = "0.12";
const HOT_RGB = new THREE.Color(EMBER)
    .multiplyScalar(2.2)
    .toArray()
    .map((c) => c.toFixed(3))
    .join(", ");
/** Cloud shadows: noise cells per world unit, and their drift (units a second, downwind). */
const CLOUD_SCALE = "0.1",
    CLOUD_DRIFT = "0.012";
/**
 * Worn paths (tier extras): wear per cell, 0..1 in a texture's red (render/view.ts lays it from
 * where walkers go), turning that share of a cell's top micro tiles to TERRAIN_PATH.
 */
export const TERRAIN_WEAR: { value: THREE.Texture | null } = { value: null };
export const TERRAIN_PATH = { value: new THREE.Color() };

/**
 * The terrain's material: lit vertex colours, moved columns easing from their old height.
 * paths (tier extras): draw the worn paths too (TERRAIN_WEAR must be set before the first frame).
 */
export function terrainMaterial(paths = false) {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    m.onBeforeCompile = (sh) => {
        sh.uniforms.uWear = TERRAIN_WEAR;
        sh.uniforms.uPath = TERRAIN_PATH;
        sh.uniforms.uHalf = {
            get value() {
                return H0;
            },
        };
        sh.uniforms.uNow = TERRAIN_NOW;
        sh.uniforms.uCloud = TERRAIN_CLOUD;
        sh.uniforms.uWind = SWAY_UNIFORMS.uWind;
        sh.uniforms.uQuake = TERRAIN_QUAKES;
        sh.uniforms.uHot = TERRAIN_HOT;
        sh.vertexShader = sh.vertexShader
            .replace(
                "#include <common>",
                `#include <common>
                attribute vec3 rise;
                attribute float tile;
                uniform float uNow;
                uniform vec4 uQuake[${QUAKES}];
                uniform vec4 uHot;
                varying vec2 vCloudXZ;
                varying float vHot;
                varying float vShake;
                varying float vTile;
                varying float vUp;`
            )
            .replace(
                "#include <begin_vertex>",
                /* glsl */ `#include <begin_vertex>
                // Each column waits its own moment, then pops into place with a small overshoot.
                float tr = clamp((uNow - rise.y - rise.z * ${STAGGER_S.toFixed(2)}) / ${RISE_S.toFixed(2)}, 0.0, 1.0) - 1.0;
                float ease = 1.0 + 2.70158 * tr * tr * tr + 1.70158 * tr * tr;
                transformed.y += rise.x * (1.0 - ease);
                vec2 wxz = (modelMatrix * vec4(transformed, 1.0)).xz;
                // Quakes: a ripple runs out from the epicentre, dying away. It depends only on where a vertex
                // is, so shared corners move together and the land never parts; vShake cracks the micro tiles' shading.
                vShake = 0.0;
                for (int k = 0; k < ${QUAKES}; k++) {
                    float age = uNow - uQuake[k].z;
                    if (age < 0.0 || age > ${QUAKE_S.toFixed(2)}) continue;
                    float fall = max(0.0, 1.0 - distance(wxz, uQuake[k].xy) / uQuake[k].w);
                    float s = fall * (1.0 - age / ${QUAKE_S.toFixed(2)});
                    float d = distance(wxz, uQuake[k].xy);
                    transformed.y += ${QUAKE_AMP} * s * sin(age * 30.0 - d * 3.5);
                    vShake = max(vShake, s);
                }
                vTile = tile;
                vUp = normal.y;
                vCloudXZ = wxz;
                float hAge = uNow - uHot.z;
                vHot = hAge >= 0.0 && hAge < ${HOT_S.toFixed(1)}
                    ? max(0.0, 1.0 - distance(wxz, uHot.xy) / uHot.w) * (1.0 - hAge / ${HOT_S.toFixed(1)}) * (0.6 + 0.4 * tile)
                    : 0.0;`
            );
        // Cloud shadows drifting downwind: value noise sampled once per micro tile, so their edges
        // keep the land's micro-voxel grid.
        sh.fragmentShader = sh.fragmentShader
            .replace(
                "#include <common>",
                `#include <common>
                uniform float uNow;
                uniform float uCloud;
                uniform vec2 uWind;
                varying vec2 vCloudXZ;
                varying float vHot;
                varying float vShake;
                varying float vTile;
                varying float vUp;
                uniform sampler2D uWear;
                uniform vec3 uPath;
                uniform float uHalf;
                float cloudHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
                float cloudNoise(vec2 p) {
                    vec2 i = floor(p), f = fract(p);
                    f = f * f * (3.0 - 2.0 * f);
                    return mix(mix(cloudHash(i), cloudHash(i + vec2(1.0, 0.0)), f.x),
                               mix(cloudHash(i + vec2(0.0, 1.0)), cloudHash(i + vec2(1.0, 1.0)), f.x), f.y);
                }`
            )
            .replace(
                "#include <color_fragment>",
                `#include <color_fragment>
                ${
                    paths
                        ? `// Worn paths: that share of a cell's top micro tiles trodden to dirt.
                float wear = texture2D(uWear, (vCloudXZ + uHalf) / (2.0 * uHalf)).r * step(0.5, vUp);
                diffuseColor.rgb = mix(diffuseColor.rgb, uPath * (0.9 + 0.2 * vTile), float(vTile < wear * ${PATH_MAX}));`
                        : ""
                }
                vec2 cq = floor(vCloudXZ * ${MICRO.toFixed(1)}) / ${MICRO.toFixed(1)};
                vec2 cp = cq * ${CLOUD_SCALE} - uWind * uNow * ${CLOUD_DRIFT};
                float cn = cloudNoise(cp) * 0.65 + cloudNoise(cp * 2.1 + 7.3) * 0.35;
                diffuseColor.rgb *= 1.0 - uCloud * smoothstep(0.5, 0.66, cn);
                // A quake cracks the land: some micro tiles darken, flickering as it shakes.
                diffuseColor.rgb *= 1.0 - 0.45 * vShake * step(0.6, fract(vTile * 7.0 + uNow * 9.0));`
            )
            .replace(
                "#include <emissivemap_fragment>",
                `#include <emissivemap_fragment>
                totalEmissiveRadiance += vec3(${HOT_RGB}) * vHot;`
            );
    };
    m.customProgramCacheKey = () => (paths ? "terrain-rise-paths" : "terrain-rise");
    return m;
}

/**
 * One cell's column. With prevH (the heights before an edit, while it animates), walls reach down
 * far enough to cover every neighbour's old height too, and this column's own drop, so no gap
 * opens while the columns ease into place at their own pace.
 */
function column(b: Buf, w: World, p: BiomePalette, x: number, y: number, prevH?: Uint8Array) {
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
        let nh = inside(nx, ny) ? w.h[idx(nx, ny)] : -BASE;
        if (prevH && inside(nx, ny))
            nh = Math.max(-BASE, Math.min(nh, prevH[idx(nx, ny)]) - Math.max(0, prevH[idx(x, y)] - h));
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
