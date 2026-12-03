/**
 * Weather — rain, snow, ash and blowing sand over the island, and waterfalls (or lavafalls)
 * pouring off its edge. Every drop is a loose micro voxel moved entirely on the GPU.
 *
 * Purpose
 *   Weather that suits each land at almost no cost: one instanced cube per drop, its motion a
 *   function of time and a per-drop seed in the vertex shader, so the CPU does nothing per frame
 *   but set a few uniforms.
 *
 * Operations
 *   - createWeather(scene, max): the drops (max: render/tier.ts weather, 0 = none).
 *     weather.set(kind, colour, glow?): rain, snow, ash or sand, in its colours (ash: some embers glow).
 *     weather.update(t, centre, amount, light, wind): drops follow the camera's target (they wrap
 *     around it, anchored to the world, so nothing pops); amount 0..1 shows that share of them;
 *     light dims them at night.
 *   - createFalls(scene, perCell): waterfalls. falls.set(edges, colour, glow): edges are
 *     [x, top, z, nx, nz] per edge cell (the outward normal); falls.update(t, light).
 *
 * Highlights
 *   - Drops are cubes (stretched for rain), never sprites: the world's macro / micro voxel rule.
 *   - Fog applies, so distant drops fade with the land.
 *
 * See also: render/view.ts (owner: the weather cycle, the island's edges), render/tier.ts;
 * CONTRIBUTING.md "9. Look and feel".
 */
import * as THREE from "three";

export type WeatherKind = "rain" | "snow" | "ash" | "sand";

/** Drop box around the camera target: width (world units), and the band of heights they fall through. */
const BOX = 50,
    Y0 = -3,
    HEIGHT = 17;
/** Per kind: fall speed, wind drift speed, sideways wobble, and the drop's edge (x, y, z). */
const KINDS: Record<WeatherKind, { fall: number; drift: number; wobble: number; size: [number, number, number] }> = {
    rain: { fall: 11, drift: 1.2, wobble: 0, size: [0.04, 0.34, 0.04] },
    snow: { fall: 1.1, drift: 0.8, wobble: 0.5, size: [0.08, 0.08, 0.08] },
    ash: { fall: 0.6, drift: 0.6, wobble: 0.7, size: [0.05, 0.05, 0.05] },
    sand: { fall: 0.5, drift: 5, wobble: 0.25, size: [0.035, 0.035, 0.035] },
};
/** Share of ash drops that are glowing embers. */
const EMBERS = 0.08;
/** Waterfalls: seconds a drop takes to fall, the fall (world units), and the outward throw. */
const FALL_S = 2.2,
    FALL = 16,
    THROW = 0.9;

/** A basic material whose vertices are placed by `body` (GLSL that sets `transformed`). */
function shaderMaterial(attrs: string, uniforms: Record<string, THREE.IUniform>, body: string, glow: boolean) {
    const m = new THREE.MeshBasicMaterial({ toneMapped: !glow, fog: true });
    // Each body is its own program: the default cache key is this function's source, the same for all.
    m.customProgramCacheKey = () => body;
    m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, uniforms);
        sh.vertexShader = sh.vertexShader
            .replace(
                "#include <common>",
                `#include <common>\n${attrs}\nuniform float uTime;\nuniform float uLight;\nvarying vec3 vTint;`
            )
            .replace("#include <begin_vertex>", body);
        sh.fragmentShader = sh.fragmentShader
            .replace("#include <common>", "#include <common>\nvarying vec3 vTint;")
            .replace("vec4 diffuseColor = vec4( diffuse, opacity );", "vec4 diffuseColor = vec4( vTint, opacity );");
    };
    return m;
}

function cubes(count: number, attrs: Record<string, THREE.InstancedBufferAttribute>) {
    const g = new THREE.InstancedBufferGeometry().copy(new THREE.BoxGeometry(1, 1, 1) as never);
    for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a);
    g.instanceCount = count;
    return g;
}

export function createWeather(scene: THREE.Scene, max: number) {
    const uniforms = {
        uTime: { value: 0 },
        uLight: { value: 1 },
        uAmount: { value: 0 },
        uCentre: { value: new THREE.Vector3() },
        uWind: { value: new THREE.Vector2(1, 0) },
        uMotion: { value: new THREE.Vector3() },
        uSize: { value: new THREE.Vector3() },
        uColor: { value: new THREE.Color() },
        uGlow: { value: new THREE.Color() },
        uEmbers: { value: 0 },
    };
    const seed = new Float32Array(max * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    const geo = cubes(max, { aSeed: new THREE.InstancedBufferAttribute(seed, 4) });
    const body = /* glsl */ `
        // x, z: place in the box; y: phase of the fall; w: which share of the drops shows.
        vec3 fall = uMotion; // fall speed, drift speed, wobble
        float y = ${Y0.toFixed(1)} + ${HEIGHT.toFixed(1)} * (1.0 - fract(aSeed.y + uTime * fall.x / ${HEIGHT.toFixed(1)}));
        vec2 p = (aSeed.xz - 0.5) * ${BOX.toFixed(1)} + uWind * uTime * fall.y;
        p += fall.z * vec2(sin(uTime * 1.3 + aSeed.w * 40.0), cos(uTime * 1.1 + aSeed.x * 40.0));
        // Wrap around the centre, anchored to the world.
        p = mod(p - uCentre.xz + ${(BOX / 2).toFixed(1)}, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)} + uCentre.xz;
        float on = step(aSeed.w, uAmount);
        vec3 transformed = position * uSize * on + vec3(p.x, y, p.y);
        bool ember = fract(aSeed.w * 7.31) < uEmbers;
        vTint = (ember ? uGlow : uColor * uLight) * (0.85 + 0.3 * fract(aSeed.x * 13.7));
    `;
    const mat = shaderMaterial(
        "attribute vec4 aSeed;\nuniform float uAmount;\nuniform vec3 uCentre;\nuniform vec2 uWind;\nuniform vec3 uMotion;\nuniform vec3 uSize;\nuniform vec3 uColor;\nuniform vec3 uGlow;\nuniform float uEmbers;",
        uniforms,
        body,
        true
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    // Always drawn (clear skies show no drops), so its shader compiles at warm-up, not mid-game.
    if (max > 0) scene.add(mesh);
    return {
        set(kind: WeatherKind, colour: THREE.Color, glow?: THREE.Color) {
            const k = KINDS[kind];
            uniforms.uMotion.value.set(k.fall, k.drift, k.wobble);
            uniforms.uSize.value.set(...k.size);
            uniforms.uColor.value.copy(colour);
            uniforms.uGlow.value.copy(glow ?? colour);
            uniforms.uEmbers.value = glow ? EMBERS : 0;
        },
        update(t: number, centre: THREE.Vector3, amount: number, light: number, wind: THREE.Vector2) {
            uniforms.uTime.value = t;
            uniforms.uCentre.value.copy(centre);
            uniforms.uAmount.value = amount;
            uniforms.uLight.value = light;
            uniforms.uWind.value.copy(wind);
        },
    };
}

export function createFalls(scene: THREE.Scene, perCell: number) {
    const uniforms = { uTime: { value: 0 }, uLight: { value: 1 }, uColor: { value: new THREE.Color() } };
    let mesh: THREE.Mesh | null = null;
    const body = /* glsl */ `
        // aEdge: cell centre x, water top, z, outward normal. aSeed: along the edge, phase, size.
        float s = fract(aSeed.y + uTime / ${FALL_S.toFixed(1)});
        vec2 n = aDir.xy;
        vec2 along = vec2(-n.y, n.x) * (aSeed.x - 0.5) * 0.96;
        float out_ = 0.5 + ${THROW.toFixed(2)} * s + 0.15 * aSeed.z;
        float y = aEdge.y - ${FALL.toFixed(1)} * s * s;
        float k = (1.0 - s) * (0.7 + 0.6 * aSeed.z);
        vec3 transformed = position * 0.13 * k + vec3(aEdge.x + n.x * out_ + along.x, y, aEdge.z + n.y * out_ + along.y);
        vTint = mix(uColor, vec3(1.0), 0.45 * fract(aSeed.z * 9.1)) * uLight;
    `;
    // One material per look (water, lava), kept across rebuilds so editing the land never recompiles.
    const mats = new Map<boolean, THREE.Material>();
    const mat = (glow: boolean) =>
        mats.get(glow) ??
        mats
            .set(
                glow,
                shaderMaterial(
                    "attribute vec3 aEdge;\nattribute vec2 aDir;\nattribute vec3 aSeed;\nuniform vec3 uColor;",
                    uniforms,
                    body,
                    glow
                )
            )
            .get(glow)!;
    return {
        /** edges: [x, top, z, nx, nz] per edge cell with water at the brink. */
        set(edges: number[][], colour: THREE.Color, glow: boolean) {
            if (mesh) {
                scene.remove(mesh);
                mesh.geometry.dispose();
            }
            const n = edges.length * perCell;
            if (!n) return void (mesh = null);
            const edge = new Float32Array(n * 3),
                dir = new Float32Array(n * 2),
                seed = new Float32Array(n * 3);
            edges.forEach(([x, top, z, nx, nz], e) => {
                for (let j = 0; j < perCell; j++) {
                    const i = e * perCell + j;
                    edge.set([x, top, z], i * 3);
                    dir.set([nx, nz], i * 2);
                    seed.set([Math.random(), Math.random(), Math.random()], i * 3);
                }
            });
            uniforms.uColor.value.copy(colour);
            mesh = new THREE.Mesh(
                cubes(n, {
                    aEdge: new THREE.InstancedBufferAttribute(edge, 3),
                    aDir: new THREE.InstancedBufferAttribute(dir, 2),
                    aSeed: new THREE.InstancedBufferAttribute(seed, 3),
                }),
                mat(glow)
            );
            mesh.frustumCulled = false;
            scene.add(mesh);
        },
        update(t: number, light: number) {
            uniforms.uTime.value = t;
            uniforms.uLight.value = light;
        },
    };
}
