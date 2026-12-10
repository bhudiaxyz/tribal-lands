/**
 * Surfaces — the view's stand-alone pieces: the materials, textures, tiles and passes View
 * assembles a world from, none of which hold per-game state.
 *
 * Operations
 *   - instanced(geo, cap, solid?, glow?), propGroup(geo): instanced and single models (lit + glow).
 *   - DIORAMA, GRADE: the miniature-look pass (tilt-shift, saturation, each land's grade, vignette).
 *   - layShore(world, shore), shoreWater(material, shore, extras): the shallows and foam texture,
 *     and the water material that reads it (cache key "water-shore-" + extras): with tier extras,
 *     sun glints, and at 2 rain rings, driven by WATER_FX (the view sets them each frame).
 *   - waterTexture(lava), WATER_CELLS, skyTexture(colours): the sea / lava surface and the sky.
 *   - FOG_MATERIAL, fogTile() (and FOG_H / FOG_LOW / FOG_VARY / FOG_FADE / FOG_NEAR), iceTile(),
 *     overlayMesh(), previewMesh() (PREVIEW_R, PREVIEW_A), cursorGeometry(), blobGeometry(), EMPTY.
 *
 * Highlights
 *   - Every tile is macro voxels meshed as micro voxels (render/voxel.ts), like the rest of the world.
 *   - Fog and ice tiles are built once and shared across worlds.
 *
 * See also: render/view.ts (which owns their state), render/voxel.ts, render/terrain.ts;
 * CONTRIBUTING.md "8. Rendering".
 */
import * as THREE from "three";
import { idx, N, type World, xOf, yOf } from "../core/world";
import { cssHex } from "../core/palette";
import { BV, faceGeometry, GLOW, MICRO, SOLID, voxelFaces, voxelHash, type Box, type Geo } from "./voxel";
import { H0, TERRAIN_NOW } from "./terrain";
import { CLOUD, ICE, WHITE } from "../core/colors";

export function instanced(g: Geo, cap: number, solid: THREE.Material = SOLID, glow: THREE.Material = GLOW) {
    const out: THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material>[] = [
        new THREE.InstancedMesh(g.solid, solid, cap),
    ];
    if (g.glow) out.push(new THREE.InstancedMesh(g.glow, glow, cap));
    out[0].castShadow = true;
    out[0].receiveShadow = true;
    for (const m of out) m.count = 0;
    return out;
}

/** A prop's meshes (lit + glow) in a group, casting shadows. */
export function propGroup(g: Geo) {
    const grp = new THREE.Group();
    const m = new THREE.Mesh(g.solid, SOLID);
    m.castShadow = true;
    grp.add(m);
    if (g.glow) grp.add(new THREE.Mesh(g.glow, GLOW));
    return grp;
}

/** Each land's colour grade: a gain on red, green and blue (warm meadows and dunes, cool frost, red embers). */
export const GRADE: Record<World["biome"], [number, number, number]> = {
    meadow: [1.03, 1.01, 0.96],
    dunes: [1.07, 1.0, 0.9],
    frost: [0.95, 1.0, 1.07],
    ember: [1.08, 0.95, 0.92],
};
/**
 * The miniature look, before the output pass (linear HDR): a two-axis blur that grows above and
 * below a clear band across the middle of the screen (tilt-shift, so the island reads as a model),
 * a little extra saturation, the land's grade and a soft vignette.
 */
/** How much the corners darken (at the corner: half this). */
const VIGNETTE = "0.45";
export const DIORAMA = {
    uniforms: {
        tDiffuse: { value: null },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uGrade: { value: new THREE.Vector3(1, 1, 1) },
    },
    vertexShader: /* glsl */ `varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform sampler2D tDiffuse;
        uniform vec2 uTexel;
        uniform vec3 uGrade;
        varying vec2 vUv;
        void main() {
            float blur = smoothstep(0.22, 0.5, abs(vUv.y - 0.5)) * 3.0;
            vec4 c = texture2D(tDiffuse, vUv);
            if (blur > 0.01) {
                vec4 sum = c;
                for (int i = 1; i <= 3; i++) {
                    vec2 o = uTexel * blur * float(i);
                    sum += texture2D(tDiffuse, vUv + vec2(o.x, 0.0)) + texture2D(tDiffuse, vUv - vec2(o.x, 0.0));
                    sum += texture2D(tDiffuse, vUv + vec2(0.0, o.y)) + texture2D(tDiffuse, vUv - vec2(0.0, o.y));
                }
                c = sum / 13.0;
            }
            float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
            vec2 d = vUv - 0.5;
            c.rgb = mix(vec3(l), c.rgb, 1.08) * uGrade * (1.0 - ${VIGNETTE} * dot(d, d));
            gl_FragColor = c;
        }`,
};

/** Cells from the shore at which the water reaches its deepest shade. */
const DEEP = 4;
/**
 * The shallows and the foam, over the whole island at one texel per micro voxel: red is how far
 * a cell lies from land (light shallows to dark depths, a shade per cell, jittered per texel),
 * green marks foam texels along each shore edge (their value sets the shimmer's phase).
 */
export function layShore(w: World, shore: { tex: THREE.DataTexture; size: number }) {
    const S = N * MICRO;
    if (shore.size !== S) {
        shore.tex.dispose();
        shore.tex = new THREE.DataTexture(new Uint8Array(S * S * 4), S, S);
        shore.tex.magFilter = shore.tex.minFilter = THREE.NearestFilter;
        shore.size = S;
    }
    // Distance from land, a breadth-first spread over the sea cells (capped at DEEP).
    const dist = new Uint8Array(N * N).fill(DEEP);
    let front: number[] = [];
    for (let i = 0; i < N * N; i++) if (w.h[i] > w.sea) ((dist[i] = 0), front.push(i));
    for (let d = 1; d < DEEP && front.length; d++) {
        const next: number[] = [];
        for (const i of front)
            for (const [dx, dy] of DIRS4) {
                const x = xOf(i) + dx,
                    y = yOf(i) + dy;
                if (x >= 0 && y >= 0 && x < N && y < N && dist[idx(x, y)] > d)
                    ((dist[idx(x, y)] = d), next.push(idx(x, y)));
            }
        front = next;
    }
    const data = shore.tex.image.data as Uint8Array;
    const land = (x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N && w.h[idx(x, y)] > w.sea;
    for (let ty = 0; ty < S; ty++)
        for (let tx = 0; tx < S; tx++) {
            const x = (tx / MICRO) | 0,
                y = (ty / MICRO) | 0,
                sx = tx % MICRO,
                sy = ty % MICRO;
            const o = (ty * S + tx) * 4;
            const d = dist[idx(x, y)];
            data[o] = Math.min(255, Math.round(((d - 1 + voxelHash(tx, 3, ty) * 0.5) / (DEEP - 1)) * 255));
            // Foam: the micro voxels of a sea cell touching land, most of them.
            const edge =
                d === 1 &&
                ((sx === 0 && land(x - 1, y)) ||
                    (sx === MICRO - 1 && land(x + 1, y)) ||
                    (sy === 0 && land(x, y - 1)) ||
                    (sy === MICRO - 1 && land(x, y + 1)));
            const r = voxelHash(tx, 17, ty);
            data[o + 1] = edge && r < 0.75 ? 128 + Math.round(r * 127) : 0;
        }
    shore.tex.needsUpdate = true;
}
const DIRS4 = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
];

/** The sea's top above its level (levels): the water box, the falls off the edge and sea ice. */
export const SEA_TOP = 0.62;

/**
 * The water's extras, set by the view every frame: glint is the sun's sparkle on single micro
 * texels (daylight, 0..1), rain how hard rain is falling (0..1) for rings spreading on the sea.
 */
export const WATER_FX = { glint: { value: 0 }, rain: { value: 0 } };

/**
 * The water's material, lighter in the shallows, darker in the deep, with foam on the shore.
 * extras (render/tier.ts): 1 adds sun glints and the sky mirrored at a low tilt, 2 rain rings too;
 * glints and rings are emissive, so they bloom.
 */
export function shoreWater(m: THREE.MeshStandardMaterial, shore: { tex: THREE.DataTexture }, extras = 0) {
    m.onBeforeCompile = (sh) => {
        sh.uniforms.uGlint = WATER_FX.glint;
        sh.uniforms.uRain = WATER_FX.rain;
        sh.uniforms.uShore = {
            get value() {
                return shore.tex;
            },
        };
        sh.uniforms.uHalf = {
            get value() {
                return H0;
            },
        };
        sh.uniforms.uTime = TERRAIN_NOW;
        sh.vertexShader = sh.vertexShader
            .replace("#include <common>", "#include <common>\nvarying vec2 vWorldXZ;")
            .replace(
                "#include <begin_vertex>",
                "#include <begin_vertex>\nvWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;"
            );
        sh.fragmentShader = sh.fragmentShader
            .replace(
                "#include <common>",
                "#include <common>\nvarying vec2 vWorldXZ;\nuniform sampler2D uShore;\nuniform float uHalf;\nuniform float uTime;\nuniform float uGlint;\nuniform float uRain;"
            )
            .replace(
                "#include <map_fragment>",
                `#include <map_fragment>
                vec4 sd = texture2D(uShore, (vWorldXZ + uHalf) / (2.0 * uHalf));
                diffuseColor.rgb *= mix(1.3, 0.72, sd.r);
                float foam = sd.g > 0.0 ? 0.55 + 0.45 * sin(uTime * 1.8 + sd.g * 40.0) : 0.0;
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.94, 0.97, 1.0), foam * 0.75);
                diffuseColor.a = mix(diffuseColor.a, 1.0, foam * 0.6);`
            )
            .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${waterExtras(extras)}`);
    };
    m.customProgramCacheKey = () => `water-shore-${extras}`;
    return m;
}

/** A walker's contact shadow: a rounded patch of dark macro voxels, meshed as micro voxels. */
export function blobGeometry() {
    const D = 0x000000;
    return faceGeometry(
        voxelFaces([
            [1, 0, 0, 3, 1, 5, D],
            [0, 0, 1, 5, 1, 3, D],
        ]).solid,
        BV
    ).translate(-2.5 * BV, -BV + 0.005, -2.5 * BV);
}

/** Geometry for a mesh with nothing to draw (a model without glowing parts). */
export const EMPTY = new THREE.BufferGeometry();

/** Cast preview: the widest reach drawn (cells round the cursor), and its tiles' opacity. */
export const PREVIEW_R = 4,
    PREVIEW_A = 0.28;
/** The cast preview's tiles: one thin macro-voxel tile per cell, meshed as micro voxels, tinted like the cursor. */
export function previewMesh(cap = (2 * PREVIEW_R + 1) ** 2) {
    const tile = faceGeometry(voxelFaces([[0, 0, 0, 10, 1, 10, WHITE]]).solid, BV).translate(-5 * BV, 0, -5 * BV);
    const m = new THREE.InstancedMesh(
        tile,
        new THREE.MeshBasicMaterial({ transparent: true, opacity: PREVIEW_A, depthWrite: false, vertexColors: true }),
        cap
    );
    m.frustumCulled = false;
    m.renderOrder = 5;
    m.visible = false;
    return m;
}

/** Fog banks: a cell-wide macro-voxel column FOG_H voxels tall, scaled FOG_LOW .. FOG_LOW + FOG_VARY per cell. */
export const FOG_H = 16,
    FOG_LOW = 0.9,
    FOG_VARY = 0.2;
/** Cells over which the fog thickens from FOG_NEAR opacity (beside explored land) to opaque. */
export const FOG_FADE = 5,
    FOG_NEAR = 0.25;
/** The fog's material: lit like the land (so it follows the day), each instance's opacity from aFog. */
export const FOG_MATERIAL = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    transparent: true,
    depthWrite: false,
});
FOG_MATERIAL.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aFog;\nvarying float vFog;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFog = aFog;");
    sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vFog;")
        .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= vFog;");
};
FOG_MATERIAL.customProgramCacheKey = () => "fog-fade";
let fogGeo: THREE.BufferGeometry | null = null;
export function fogTile() {
    return (fogGeo ??= faceGeometry(voxelFaces([[0, 0, 0, 12, FOG_H, 12, CLOUD]]).solid, BV).translate(
        -6 * BV,
        0,
        -6 * BV
    ));
}

let iceGeo: THREE.BufferGeometry | null = null;
/** A cell of sea ice: one thin macro-voxel slab, meshed as micro voxels with their own jitter. */
export function iceTile() {
    return (iceGeo ??= faceGeometry(voxelFaces([[0, 0, 0, 12, 1, 12, ICE]]).solid, BV).translate(
        -6 * BV,
        -BV,
        -6 * BV
    ));
}

/**
 * The planning overlay: one thin macro-voxel tile per cell (meshed as micro voxels, so it keeps
 * the grid's look), translucent, tinted per instance.
 */
export function overlayMesh() {
    const tile = faceGeometry(voxelFaces([[0, 0, 0, 11, 1, 11, WHITE]]).solid, BV).translate(-5.5 * BV, 0, -5.5 * BV);
    const m = new THREE.InstancedMesh(
        tile,
        new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.7, depthWrite: false }),
        N * N
    );
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N * N * 3), 3);
    m.frustumCulled = false;
    m.renderOrder = 4;
    m.visible = false;
    return m;
}

/** The cursor: a rim of macro voxels round a cell with taller corner posts, meshed as micro voxels. */
export function cursorGeometry() {
    const c = WHITE;
    const boxes: Box[] = [
        [0, 0, 0, 12, 1, 1, c],
        [0, 0, 11, 12, 1, 1, c],
        [0, 0, 1, 1, 1, 10, c],
        [11, 0, 1, 1, 1, 10, c],
        ...[0, 11].flatMap((x): Box[] => [0, 11].map((z): Box => [x, 1, z, 1, 2, 1, c])),
    ];
    return faceGeometry(voxelFaces(boxes).solid, BV).translate(-6 * BV, 0, -6 * BV);
}

/** A vertical sky gradient as the scene background. */
export function skyTexture([top, horizon]: [number, number]) {
    const c = document.createElement("canvas");
    c.width = 2;
    c.height = 256;
    const x = c.getContext("2d")!;
    const gr = x.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, cssHex(top));
    gr.addColorStop(0.7, cssHex(horizon));
    gr.addColorStop(1, cssHex(horizon));
    x.fillStyle = gr;
    x.fillRect(0, 0, 2, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
}

/**
 * The sea's surface on the terrain's macro / micro grid: one texel per terrain micro-voxel
 * (1 / MICRO of a cell), each MICRO × MICRO block (one cell) sharing a macro shade. Water gets
 * scattered bright crests; lava a dark crust per cell with glowing micro seams along cell edges
 * and random vents. A tile spans WATER_CELLS cells; nearest filtering keeps every micro-voxel crisp.
 */
export const WATER_CELLS = 8;
export function waterTexture(lava: boolean) {
    const S = WATER_CELLS * MICRO;
    const c = document.createElement("canvas");
    c.width = c.height = S;
    const x = c.getContext("2d")!;
    for (let y = 0; y < S; y++)
        for (let i = 0; i < S; i++) {
            const macro = voxelHash(Math.floor(i / MICRO), Math.floor(y / MICRO), lava ? 13 : 77);
            const micro = voxelHash(i, y, lava ? 9 : 5);
            if (lava) {
                const edge = i % MICRO === 0 || y % MICRO === 0;
                const hot = (edge && micro > 0.45) || micro > 0.94;
                const k = hot ? 255 : Math.floor(40 + macro * 30 + micro * 20);
                x.fillStyle = `rgb(${k},${Math.floor(k * 0.7)},${Math.floor(k * 0.5)})`;
            } else {
                const k = micro > 0.95 ? 255 : Math.floor(170 + macro * 45 + micro * 30);
                x.fillStyle = `rgb(${k},${k},${k})`;
            }
            x.fillRect(i, y, 1, 1);
        }
    const t = new THREE.CanvasTexture(c);
    t.magFilter = THREE.NearestFilter;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(N / WATER_CELLS, N / WATER_CELLS);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
}

/** Share of the sea's micro texels that glint; rain rings: their pace (per second) and width (cells). */
const GLINT_SHARE = "0.008",
    RING_RATE = "0.7",
    RING_W = "0.07";
/** The sky in the sea (extras): how sharply it rises towards a grazing view, how much of the sky it mirrors, how much it dims the water's own colour. */
const SKY_POW = "3.0",
    SKY_MIRROR = "0.75",
    SKY_DIM = "0.5";

/** The glint and rain-ring shader (shoreWater), on the micro texel grid so they keep the voxel look. */
function waterExtras(extras: number) {
    if (extras < 1) return "";
    const m = MICRO.toFixed(1);
    const glint = /* glsl */ `
    vec2 tx = floor(vWorldXZ * ${m});
    float th = fract(sin(dot(tx, vec2(12.9898, 78.233))) * 43758.5453);
    float tw = fract(th * 17.0 + uTime * 0.5);
    totalEmissiveRadiance += vec3(1.1, 1.05, 0.95) * uGlint * step(1.0 - ${GLINT_SHARE}, th)
        * smoothstep(0.0, 0.15, tw) * smoothstep(0.6, 0.3, tw);
    #ifdef USE_FOG
    // Seen low across it the sea mirrors the sky (the fog's colour is the horizon's, by the hour)
    // and turns opaque; seen from above it stays deep. Before the lights, so the dimmed diffuse counts.
    // The top only: the water box's sides, seen edge-on at the island's rim, would glare white.
    float fr = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), ${SKY_POW})
        * step(0.5, dot(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
    diffuseColor.rgb *= 1.0 - ${SKY_DIM} * fr;
    diffuseColor.a = mix(diffuseColor.a, 1.0, fr);
    totalEmissiveRadiance += fogColor * fr * ${SKY_MIRROR};
    #endif`;
    if (extras < 2) return glint;
    return /* glsl */ `${glint}
    vec2 cell = floor(vWorldXZ);
    vec2 f = (tx + 0.5) / ${m} - cell - 0.5;
    float ch = fract(sin(dot(cell, vec2(39.35, 11.73))) * 9631.17);
    float ph = fract(uTime * ${RING_RATE} + ch);
    float ring = step(abs(length(f) - ph * 0.5), ${RING_W}) * (1.0 - ph) * step(0.45, ch);
    totalEmissiveRadiance += vec3(0.35, 0.4, 0.45) * uRain * ring;`;
}
