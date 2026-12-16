/**
 * Clouds — drifting voxel clouds in the island's sky, carved from noise.
 *
 * Purpose
 *   Keeps the sky around and below the floating island populated: a few billowy voxel clouds of
 *   distinct shapes that drift with the wind and take the time of day's colours.
 *
 * Usage
 *   render/view.ts: createClouds(scene, tier.clouds, seed, scale, lift); each frame
 *   clouds.update(dt, origin, wind); render/daylight.ts tints them with clouds.setColors(lit,
 *   shade, opacity).
 *
 * Highlights
 *   - Shapes from cellular-life: each is carved from 3D fractal noise (lib/noise.ts) inside a
 *     flat-bottomed dome, so the puffs are rounded and no two match; the same noise shades it in
 *     billows, lighter towards the top, with a fringe of loose micro-voxel wisps.
 *   - Macro voxels meshed as micro voxels by voxelFaces at the tier's detail (render/voxel.ts SUB).
 *   - The vertex colour carries shade, not colour: red is the shade between setColors' shade and
 *     lit colours, green over red the opacity (soft rims, faint wisps), so one mesh serves any sky.
 *   - A few shapes, instanced: the vertex shader drifts each cloud on a wrapped disc around the
 *     island and fades it out near the rim instead of popping.
 *
 * See also: render/voxel.ts, lib/noise.ts, render/daylight.ts, render/view.ts; CONTRIBUTING.md
 * "8. Sky".
 */
import * as THREE from "three";
import { CLOUD } from "../lib/colors";
import { clamp, rng } from "../lib/math";
import { fbm, noise3, type Fractal } from "../lib/noise";
import { faceGeometry, SUB, voxelFaces, type Box } from "./voxel";

/** Disc radius around the island, and the layer's height band (world units, before `scale`). */
const RADIUS = 180,
    HEIGHT_MIN = 70,
    HEIGHT_MAX = 110;
/** Distinct shapes, instanced between them. */
const SHAPES = 4;
/** A macro voxel's edge (world units, before `scale` and each cloud's own size). */
const VOXEL = 2;
/** Each cloud's size multiplier: the least and the extra. */
const MIN_SIZE = 1.3,
    EXTRA_SIZE = 1.4;
/** Drift speed along the wind (world units per second, before `scale`). */
const DRIFT = 2.2;
/** The shadow colour until the day cycle sets one (linear). */
const SHADOW = 0xb3a6bc;
/** A cloud's extent in macro voxels: width and depth (least and extra), and height. */
const MIN_WIDE = 7,
    EXTRA_WIDE = 7,
    MIN_TALL = 3,
    EXTRA_TALL = 3;
/** Carving: noise frequency per macro voxel, its weight against the dome, and the keep threshold. */
const SHAPE_FREQ = 0.32,
    SHAPE_NOISE = 0.55,
    KEEP = 0.3;
/**
 * Fractal noise: the shape takes three octaves with a rough gain, so the rims fray into small puffs;
 * the billows two smoother ones. Lacunarity is off 2, so value noise's grid never shows.
 */
const SHAPE_FRACTAL: Fractal = { octaves: 3, lacunarity: 2.17, gain: 0.55 },
    BILLOW_FRACTAL: Fractal = { octaves: 2, lacunarity: 2.31, gain: 0.45 };
/** Billows: noise frequency, shade spread, and the extra lightness at the top of a cloud. */
const BILLOW_FREQ = 0.45,
    BILLOW_SHADE = 0.22,
    TOP_LIFT = 0.25;
/** Soft rims: macro voxels within RIM_FADE of the keep threshold thin towards RIM_ALPHA. */
const RIM_FADE = 0.25,
    RIM_ALPHA = 0.55;
/**
 * Wisps: in the WISP_BAND just outside the body, loose micro voxels are dithered in, up to
 * WISP_DENSITY of them next to the body and thinning to none at the band's outer edge.
 */
const WISP_BAND = 0.22,
    WISP_DENSITY = 0.35;

const VERT = /* glsl */ `
  #include <common>
  #include <fog_pars_vertex>
  attribute vec3 aCloud;   // (x, y) on the disc, z = height
  attribute vec2 aShape;   // (scale, yaw)
  uniform vec2 uDrift;     // accumulated wind drift on the disc
  uniform float uRadius;
  varying float vShade;
  varying float vAlpha;
  void main() {
    // Wrap the drifting position back onto the disc (a torus wrap of the square that contains
    // it), then fade clouds out near the rim instead of popping.
    vec2 xy = mod(aCloud.xy + uDrift + uRadius, 2.0 * uRadius) - uRadius;
    float edge = 1.0 - smoothstep(0.78, 1.0, length(xy) / uRadius);
    float c = cos(aShape.y), s = sin(aShape.y);
    vec3 p = position * aShape.x;
    p = vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
    // Top faces bright, sides mid, undersides shaded; red is the baked shade, green over red the opacity.
    float face = normal.y > 0.5 ? 1.0 : normal.y < -0.5 ? 0.74 : 0.88;
    vShade = face * color.r;
    vAlpha = edge * color.g / max(color.r, 0.01);
    // The disc's y runs along world -z (as the wind does in the vegetation sway); the shape itself
    // isn't mirrored, so its faces keep their winding.
    vec4 mv = viewMatrix * vec4(xy.x + p.x, aCloud.z + p.y, p.z - xy.y, 1.0);
    gl_Position = projectionMatrix * mv;
    #ifdef USE_FOG
      vFogDepth = -mv.z;
    #endif
  }
`;

const FRAG = /* glsl */ `
  #include <common>
  #include <fog_pars_fragment>
  uniform vec3 uColor, uShadow;
  uniform float uOpacity;
  varying float vShade;
  varying float vAlpha;
  void main() {
    gl_FragColor = vec4(mix(uShadow, uColor, clamp(vShade * 1.15, 0.0, 1.1)), uOpacity * vAlpha);
    #include <fog_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** A grey-green vertex colour carrying a shade (red) and opacity × shade (green). */
const tone = (shade: number, alpha: number) => (Math.round(shade * 255) << 16) | (Math.round(shade * alpha * 255) << 8);

/**
 * One cloud's voxels: macro voxels carved from noise inside a flat-bottomed dome, shaded in billows
 * and thinned at the rims, then a dithered fringe of loose micro voxels around them.
 */
function cloudBoxes(rnd: () => number, noise: (x: number, y: number, z: number) => number) {
    const w = MIN_WIDE + Math.floor(rnd() * EXTRA_WIDE),
        d = MIN_WIDE + Math.floor(rnd() * EXTRA_WIDE),
        h = MIN_TALL + Math.floor(rnd() * EXTRA_TALL);
    const ox = rnd() * 1000,
        oz = rnd() * 1000,
        micro = 1 / SUB;
    const boxes: Box[] = [];
    // One macro voxel beyond the dome on every open side, so wisps can trail past it.
    for (let x = -1; x <= w; x++)
        for (let y = 0; y <= h; y++)
            for (let z = -1; z <= d; z++) {
                // Dome: 1 at the bottom centre, falling to 0 at the rim and the top.
                const dx = (x + 0.5) / (w / 2) - 1,
                    dz = (z + 0.5) / (d / 2) - 1,
                    dy = (y + 0.5) / h;
                const dome = 1 - (dx * dx + dz * dz + dy * dy * 1.3);
                const shape = fbm(noise, [(x + ox) * SHAPE_FREQ, y * SHAPE_FREQ, (z + oz) * SHAPE_FREQ], SHAPE_FRACTAL);
                const density = dome + SHAPE_NOISE * shape;
                if (density < KEEP - WISP_BAND) continue;
                const billow = fbm(
                    noise,
                    [(x + ox) * BILLOW_FREQ, y * BILLOW_FREQ + 50, (z + oz) * BILLOW_FREQ],
                    BILLOW_FRACTAL
                );
                const shade =
                    ((1 - TOP_LIFT + TOP_LIFT * Math.min(dy, 1)) * (1 + BILLOW_SHADE * billow)) / (1 + BILLOW_SHADE);
                const rim = clamp((density - KEEP) / RIM_FADE, 0, 1);
                const c = tone(shade, RIM_ALPHA + (1 - RIM_ALPHA) * rim),
                    bx = x - Math.floor(w / 2),
                    bz = z - Math.floor(d / 2);
                if (density >= KEEP) {
                    boxes.push([bx, y, bz, 1, 1, 1, c]);
                    continue;
                }
                // Wisp band: dither loose micro voxels, denser the nearer the body.
                const chance = (WISP_DENSITY * (density - (KEEP - WISP_BAND))) / WISP_BAND;
                for (let i = 0; i < SUB; i++)
                    for (let j = 0; j < SUB; j++)
                        for (let k = 0; k < SUB; k++)
                            if (rnd() < chance)
                                boxes.push([bx + i * micro, y + j * micro, bz + k * micro, micro, micro, micro, c]);
            }
    return boxes;
}

/**
 * `count` clouds drifting around the island. `scale` shrinks the whole field (disc, heights,
 * puffs) to island size and `lift` offsets the layer, so the clouds can drift below the island.
 */
export function createClouds(scene: THREE.Scene, count: number, seed = 7, scale = 1, lift = 0) {
    if (count <= 0) return { update() {}, setColors() {}, dispose() {} };
    const rnd = rng(seed),
        noise = noise3(seed);
    const shapes = Array.from({ length: SHAPES }, () =>
        faceGeometry(voxelFaces(cloudBoxes(rnd, noise)).solid, VOXEL * scale)
    );
    const uniforms = THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
            uDrift: { value: new THREE.Vector2() },
            uRadius: { value: RADIUS * scale },
            uColor: { value: new THREE.Color(CLOUD) },
            uShadow: { value: new THREE.Color(SHADOW) },
            uOpacity: { value: 0.92 },
        },
    ]);
    const mat = new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms,
        vertexColors: true,
        fog: true,
        transparent: true,
        depthWrite: false,
    });

    const group = new THREE.Group();
    group.name = "clouds";
    group.matrixAutoUpdate = false;
    const per = Math.ceil(count / shapes.length);
    for (const shape of shapes) {
        const geo = new THREE.InstancedBufferGeometry();
        for (const name of ["position", "normal", "color"]) geo.setAttribute(name, shape.attributes[name]);
        const c = new Float32Array(per * 3),
            sh = new Float32Array(per * 2);
        for (let i = 0; i < per; i++) {
            c[i * 3] = (rnd() * 2 - 1) * RADIUS * scale;
            c[i * 3 + 1] = (rnd() * 2 - 1) * RADIUS * scale;
            c[i * 3 + 2] = (HEIGHT_MIN + rnd() * (HEIGHT_MAX - HEIGHT_MIN)) * scale + lift;
            sh[i * 2] = MIN_SIZE + rnd() * EXTRA_SIZE;
            sh[i * 2 + 1] = rnd() * Math.PI * 2;
        }
        geo.setAttribute("aCloud", new THREE.InstancedBufferAttribute(c, 3));
        geo.setAttribute("aShape", new THREE.InstancedBufferAttribute(sh, 2));
        geo.instanceCount = per;
        const mesh = new THREE.Mesh(geo, mat);
        // The shader places every instance, so the bounds can't be computed: never cull.
        mesh.frustumCulled = false;
        mesh.renderOrder = 1;
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
    }
    scene.add(group);

    return {
        /** Drifts the field along `wind` (a 2D direction shared with the vegetation sway). */
        update(dt: number, wind: THREE.Vector2) {
            uniforms.uDrift.value.addScaledVector(wind, dt * DRIFT * scale);
        },
        /** Tints by time of day: lit colour, shadow colour (linear) and opacity. */
        setColors(lit: THREE.Color, shade: THREE.Color, opacity = 0.92) {
            uniforms.uColor.value.copy(lit);
            uniforms.uShadow.value.copy(shade);
            uniforms.uOpacity.value = opacity;
        },
        /** Removes the clouds and releases their geometry and material. */
        dispose() {
            scene.remove(group);
            for (const m of group.children as THREE.Mesh[]) m.geometry.dispose();
            for (const g of shapes) g.dispose();
            mat.dispose();
        },
    };
}
