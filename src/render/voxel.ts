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
 *     ones), emits only faces exposed to air with per-macro and per-micro brightness jitter and
 *     corner shading (AO),
 *     split into a lit set and a glowing set (HDR, blooms). From mayhem-miner's mesher.
 *   - faceGeometry(f, scale): a BufferGeometry at `scale` world units per macro voxel.
 *   - partMesh(boxes, scale, offset): lit + glow meshes in a Group.
 *   - voxelHash(x, y, z): the stable lattice hash all jitter uses.
 *   - SOLID / GLOW: the two shared materials; SWAY / SWAY_GLOW the same, bending in the wind
 *     (SWAY_UNIFORMS: time, strength, direction), for trees and undergrowth.
 *   - setVoxelDetail(sub) / SUB: the tier's micro voxels per macro voxel on models;
 *     setTerrainDetail(micro) / MICRO: micro tiles per terrain cell (render/tier.ts), before meshing.
 *   - AO, quadTriangles(ao), FLAT: corner shading and the quad split, shared with the terrain.
 *   - faceSetGeometry(f): pos / normal / colour arrays as BufferGeometry (the terrain's too).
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

/**
 * Micro-voxel tiles per terrain cell edge (a micro voxel is 1 / MICRO world units; the water's
 * texels and the decor's offsets use the same grid): 4 on capable tiers, 2 on old devices
 * (render/tier.ts). Set once at boot, before any terrain is meshed.
 */
export let MICRO = 4;
export function setTerrainDetail(micro: number) {
    MICRO = Math.max(2, Math.round(micro));
}

/** [x, y, z, w, h, d, colour, glow?] in voxels. */
export type Box = [number, number, number, number, number, number, number, number?];

export interface FaceSet {
    pos: number[];
    nrm: number[];
    col: number[];
}

/**
 * The six faces: normal, corners, and per corner the three cells in front of the face that
 * shade it (the two edge neighbours and the diagonal), for the corner occlusion (AO).
 */
const FACES = [0, 1, 2].flatMap((ax) =>
    [1, -1].map((s) => {
        const u = (ax + 1) % 3,
            v = (ax + 2) % 3;
        const n = [0, 0, 0];
        n[ax] = s;
        const corner = (a: number, b: number) => {
            const p = [0, 0, 0];
            p[ax] = s > 0 ? 1 : 0;
            p[u] = a;
            p[v] = b;
            const side = (du: number, dv: number) => {
                const o = [...n];
                o[u] += du;
                o[v] += dv;
                return o;
            };
            const du = a ? 1 : -1,
                dv = b ? 1 : -1;
            return { p, probe: [side(du, 0), side(0, dv), side(du, dv)] };
        };
        const quad = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
        return { n, quad: s > 0 ? quad : quad.reverse() };
    })
);

/**
 * Corner shading (ambient occlusion) by how many of a corner's three neighbours in front of the
 * face are solid: inside corners and creases darken, so shapes read without extra geometry.
 */
export const AO = [1, 0.82, 0.68, 0.56];
/** Every corner unshaded. */
export const FLAT = [1, 1, 1, 1];
const TRI_A = [0, 1, 2, 0, 2, 3],
    TRI_B = [1, 2, 3, 1, 3, 0];
/**
 * A quad's two triangles (corner indices 0..3, same winding either way), split along the brighter
 * diagonal of its corner shades, so the shading doesn't streak across the quad.
 */
export const quadTriangles = (ao: number[]) => (ao[0] + ao[2] >= ao[1] + ao[3] ? TRI_A : TRI_B);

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
    const ao = [1, 1, 1, 1];
    const solidAt = (x: number, y: number, z: number) => {
        const v = grid.get(key(x, y, z));
        return v !== undefined && !(v.g > 0);
    };
    for (const { x, y, z, c, g } of grid.values()) {
        const macro = voxelHash(Math.floor(x / SUB), Math.floor(y / SUB), Math.floor(z / SUB));
        const j = (0.88 + 0.16 * macro) * (0.93 + 0.12 * voxelHash(x, y, z));
        rgb.setHex(c).multiplyScalar(g > 0 ? g : j);
        const set = g > 0 ? glow : solid;
        for (const { n, quad } of FACES) {
            if (grid.has(key(x + n[0], y + n[1], z + n[2]))) continue;
            // Glowing voxels stay evenly lit; lit ones darken into the corners they sit in.
            for (let k = 0; k < 4; k++) {
                const [a, b, d] = quad[k].probe;
                const sa = g <= 0 && solidAt(x + a[0], y + a[1], z + a[2]),
                    sb = g <= 0 && solidAt(x + b[0], y + b[1], z + b[2]);
                ao[k] = g > 0 ? 1 : AO[sa && sb ? 3 : +sa + +sb + +solidAt(x + d[0], y + d[1], z + d[2])];
            }
            for (const i of quadTriangles(ao)) {
                const q = quad[i].p;
                set.pos.push(x + q[0], y + q[1], z + q[2]);
                set.nrm.push(n[0], n[1], n[2]);
                set.col.push(rgb.r * ao[i], rgb.g * ao[i], rgb.b * ao[i]);
            }
        }
    }
    return { solid, glow };
}

/** A face set as BufferGeometry, positions as they are. */
export function faceSetGeometry(f: FaceSet) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(f.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(f.nrm, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(f.col, 3));
    return g;
}

export function faceGeometry(f: FaceSet, scale: number) {
    return faceSetGeometry(f).scale(scale / SUB, scale / SUB, scale / SUB);
}

/** Shared by every voxel model: one lit and one glowing material, so the shader count stays tiny. */
export const SOLID = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
export const GLOW = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

/**
 * Wind on trees and undergrowth: the same materials, bending each instance from its foot by the
 * square of the height, in gusts that roll across the island. uSway: tip lean per unit height²
 * (0 under reduced motion); uTime: seconds; uWind: the world-space direction.
 */
export const SWAY_UNIFORMS = {
    uTime: { value: 0 },
    uSway: { value: 0.022 },
    uWind: { value: new THREE.Vector2(1, 0.3).normalize() },
    /** Seasons: a tint on swaying plants (render/view.ts sets it per frame; white = none). */
    uSeason: { value: new THREE.Color(1, 1, 1) },
};
function swaying<M extends THREE.Material>(m: M, season = false): M {
    m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, SWAY_UNIFORMS);
        // The season tints lit plants only; glowing parts keep their colour.
        if (season)
            sh.fragmentShader = sh.fragmentShader
                .replace("#include <common>", "#include <common>\nuniform vec3 uSeason;")
                .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= uSeason;");
        sh.vertexShader = sh.vertexShader
            .replace(
                "#include <common>",
                "#include <common>\nuniform float uTime;\nuniform float uSway;\nuniform vec2 uWind;"
            )
            .replace(
                "#include <begin_vertex>",
                /* glsl */ `#include <begin_vertex>
                #ifdef USE_INSTANCING
                    vec2 root = instanceMatrix[3].xz;
                    float h = max(position.y, 0.0);
                    float gust = 0.55 + 0.45 * sin(uTime * 0.4 - dot(root, uWind) * 0.12);
                    float ph = uTime * 1.7 + root.x * 0.37 + root.y * 0.23;
                    float lean = uSway * h * h * gust * (0.6 + 0.4 * sin(ph) + 0.15 * sin(ph * 2.7));
                    // Lean in world space: undo the instance's turn and scale.
                    mat3 r = mat3(instanceMatrix);
                    transformed += transpose(r) * vec3(uWind.x, 0.0, uWind.y) * lean / dot(r[0], r[0]);
                #endif`
            );
    };
    return m;
}
export const SWAY = swaying(SOLID.clone(), true);
export const SWAY_GLOW = swaying(GLOW.clone());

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
