/**
 * View — the three.js scene: the floating voxel island, its water, decor, settlements, walkers,
 * totems, sky, clouds and birds, the cursor, and the god's-eye camera. Reads the Game, never writes it.
 *
 * Purpose
 *   Draws a Game every frame as a diorama: a terraced micro-voxel island hanging in the sky over
 *   a drifting cloud sea (voxel-planet's clouds), seen by an orbiting camera that sways gently
 *   so the land always feels three-dimensional.
 *
 * Operations
 *   - new View(host, tier): renderer (ACES, sRGB), composer (RenderPass → UnrealBloomPass →
 *     OutputPass on a HalfFloat multisampled target, after mayhem-miner), hemisphere + sun
 *     (shadows on capable tiers), micro-voxel chips (fx/effects.ts), clouds and birds (fx/, from
 *     voxel-planet).
 *   - sync(game, dt, cursor, cursorOk, attract): builds the world on a new Game; rebuilds only dirty terrain chunks
 *     and the decor instances when World.version changes; poses buildings (instanced per level and
 *     tribe and era, created on first use), walkers (rigged voxel models in their era's gear,
 *     interpolated between ticks; see syncWalkers), totems with their dancing shamans (the sun
 *     disc shows alignment), war banners, wonders by construction stage, the cursor (a glowing
 *     voxel rim) and the god's hand above it, the planning overlay; moves the camera; renders.
 *   - Camera: pan(dx, dy) in screen-aligned ground units, rotate(da), tilt(da) (PITCH_MIN ..
 *     PITCH_MAX, from low across the land to nearly top-down), zoom(k), focus(x, y), and
 *     resetView(), which eases turn, tilt and zoom back to the defaults (the shortest way round);
 *     glideTo(x, y) eases the camera over to a cell (the tutorial), until the player pans.
 *     attract mode orbits slowly. shake(s) for earthquakes and volcanoes.
 *   - pick(clientX, clientY): the cell under a screen point (raycast on the terrain), or -1.
 *   - burst(x, y, color, n): glowing chips at a cell position; fx (render/fx.ts): the particle
 *     presets (fx.play(kind, x, y) on game events, from main.ts), and on its own digging, rubble
 *     and splash particles from every terrain change, and farming pollen.
 *   - strike() / setFist(on): the hand-of-god cursor slams down on a cast, clenches while sculpting.
 *   - setOverlay(colors): the planning overlay (main.ts builds the colours from the game's maps).
 *   - fall(id): the walker died (main.ts, on die / drown / sink), so its model topples and sinks.
 *   - warmup(), degrade() (Governor: resolution, diorama, bloom, lighter then no shadows), resize();
 *     programs compile in the background (compile(): frames skip, never stall).
 *
 * Highlights
 *   - Day and night (daylight): the sun's arc, dusk, a rising moon light and cooler sky light,
 *     the sky, fog and clouds dimmed by the hour; torches at every building lit at night; smoke
 *     from chimneys (SMOKE_AT); weather per biome (WEATHER, fx/weather.ts) and waterfalls off the
 *     island's edge (layFalls); trees and undergrowth sway (render/voxel.ts SWAY).
 *   - Cell (x, y) → world (x - N/2 + 0.5, h * STEP, y - N/2 + 0.5).
 *   - Lava seas (ember biome) are HDR, so they bloom; so do windows, the totem's sun and champions.
 *   - Water and lava are textured on the terrain's micro grid (one texel per micro voxel, a shade
 *     per cell) and drift in whole micro-voxel steps.
 *   - Walker models come from cached templates (characters.ts): geometry is shared, so a new
 *     walker only costs a clone of joint transforms. Each walker pops in at its doorway, faces
 *     where it walks (or its foe in a fight), hops between terrace levels, and when it falls,
 *     topples and sinks into the ground before the model goes.
 *
 * See also: render/voxel.ts, render/terrain.ts, render/buildings.ts, render/nature.ts, render/characters.ts, fx/;
 * CONTRIBUTING.md "8. Rendering".
 */
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import type { Game } from "../core/game";
import {
    ALIGN_ON,
    HERO,
    MAX_WALKERS,
    WEATHER,
    WONDER_GOAL,
    type Walker,
    type WeatherKind,
    PLAYER,
} from "../core/rules";
import { BIOME_PALETTES, type BiomePalette } from "../core/palette";
import {
    DECO_FLORA,
    DECO_FOOD,
    DECO_ROCK,
    DECO_TREE,
    idx,
    MAX_N,
    N,
    QUAKE_R,
    VOLCANO_RISE,
    type World,
} from "../core/world";
import { createBirds } from "../fx/birds";
import { createClouds } from "../fx/clouds";
import { createFalls, createWeather } from "../fx/weather";
import { Effects } from "../fx/effects";
import { SHAMAN, walkerModel, type Character } from "./characters";
import {
    BV,
    faceGeometry,
    GLOW,
    MICRO,
    SOLID,
    SWAY,
    SWAY_GLOW,
    SWAY_UNIFORMS,
    voxelFaces,
    voxelHash,
    type Box,
    type Geo,
} from "./voxel";
import {
    bannerGeo,
    buildingGeo,
    buildingModel,
    handGeo,
    SMOKE_AT,
    TORCH_AT,
    torchGeo,
    scaffoldGeo,
    siteGeo,
    totemGeo,
    WONDER_STAGES,
    wonderGeo,
} from "./buildings";
import { foodGeos } from "./food";
import { WorldFx } from "./fx";
import { natureGeos, wildlifeGeo } from "./nature";
import {
    CHUNKS,
    cellX,
    cellZ,
    H0,
    dirtyChunks,
    fitTerrain,
    snapshot,
    STEP,
    terrainChunk,
    terrainMaterial,
    TERRAIN_CLOUD,
    TERRAIN_HOT,
    TERRAIN_NOW,
    TERRAIN_QUAKES,
    undersideGeometry,
    type Snapshot,
} from "./terrain";
import type { TierSettings } from "./tier";
import { CLOUD, EMBER, GREYSTONE, GLOW_GOLD, ICE, REFUSE, SNOW, WHITE } from "../core/colors";

const FOV = 38;
/** Camera tilt above the horizon (radians): the default, and the range the player can tilt through. */
const PITCH = 0.92,
    PITCH_MIN = 0.32,
    PITCH_MAX = 1.42;
const YAW = 0.7,
    DIST = 28;
const DIST_MIN = 10,
    DIST_MAX = 62;
const BLOOM_STRENGTH = 0.5;
const REDUCED_MOTION = matchMedia("(prefers-reduced-motion: reduce)").matches;
/**
 * Per-instance colour shift on trees and undergrowth (layDecor), so a wood of one species isn't
 * one green: brightness ±TINT_BRIGHT / 2, and warmer (yellower) or cooler by up to TINT_WARM / 2.
 */
const TINT_BRIGHT = 0.18,
    TINT_WARM = 0.2;
/** Instances per building kind (level × tribe). */
const BUILD_CAP = 220;
/** Torches: at most this many (one per building). */
const TORCH_CAP = 800;
/** Wisps of smoke per second from each smoking building (SMOKE_AT). */
const SMOKE_RATE = 0.45;
/** Light intensities at noon. */
const SUN_I = 2.4,
    HEMI_I = 1.4;

/**
 * Day and night (game seconds): a day lasts DAY_S; a world starts DAWN_AT of the way through one
 * (mid-morning). Daylight fades as the sun's height (sin of the day's angle) falls from DUSK_FROM
 * to DUSK_TO, so nights are short and day dominates. At full night the sun keeps NIGHT_SUN of its
 * strength, the sky NIGHT_HEMI / NIGHT_SKY, and unlit things (dust, rain, falls) NIGHT_LIT.
 * Moonlight (MOON_I, from MOON_AT, opposite the sun, no shadows) rises from MOONRISE, as the sun
 * gets low, to full at DUSK_TO, and the sky's ambient light cools with it.
 */
const DAY_S = 240,
    DAWN_AT = 0.1,
    DUSK_FROM = -0.3,
    DUSK_TO = -0.72;
const MOONRISE = -0.05,
    MOON_I = 0.9,
    MOON_AT: [number, number, number] = [24, 36, -12];
const NIGHT_SUN = 0.06,
    NIGHT_HEMI = 0.42,
    NIGHT_SKY = 0.12,
    NIGHT_LIT = 0.4;
/** Moonlight, the night sky's tint, and the low sun's glow at dusk and dawn. */
const MOON = 0x8494d0,
    NIGHT_TINT = 0x22305a,
    DUSK_TINT = 0xff9a5a;
/** The sea's top above its level (levels): the water box and the falls off the edge. */
const SEA_TOP = 0.62;

/** How much each weather dims the sun at full strength (when and how strong: core/rules.ts WEATHER). */
const OVERCAST: Record<WeatherKind, number> = { rain: 0.4, sand: 0.15, snow: 0.3, ash: 0.15 };
const RAIN = 0x9ab4d0;
const DECO_CAP = MAX_N * MAX_N;

interface WalkerView {
    c: Character;
    kind: number;
    y: number;
    face: number;
    lastWalked: number;
    /** Seconds since the model appeared (the pop-in). */
    age: number;
    /** Frame it was last seen in the game. */
    seen: number;
}
/** Seconds a fallen walker topples, then sinks into the ground. */
const DIE_S = 0.5,
    SINK_S = 0.6;
/** Seconds a walker who settles, goes home or merges takes to shrink away. */
const SHRINK_S = 0.3;

export class View {
    readonly renderer: THREE.WebGLRenderer;
    private scene = new THREE.Scene();
    private camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 400);
    private composer: EffectComposer;
    private bloom?: UnrealBloomPass;
    /** Holy sites' standing stones (siteGeo), one per world.sites. */
    private sites: { mesh: THREE.Group; owner: number }[] = [];
    /** Contact shadows under walkers while there is no shadow map (blobGeometry; the Governor can turn it off). */
    private blobs: THREE.InstancedMesh;
    /** The miniature look (tier diorama): tilt-shift and the land's colour grade. */
    private diorama?: ShaderPass;
    private effects: Effects;
    /** Particle presets over the pool (render/fx.ts): main.ts plays them on game events. */
    readonly fx: WorldFx;
    private clouds: ReturnType<typeof createClouds>;
    private birds: ReturnType<typeof createBirds>;
    private hemi = new THREE.HemisphereLight(WHITE, 0x404040, HEMI_I);
    /** Lava light: a warm glow from below on ember worlds, flickering, strongest at night. */
    private lavaLight = new THREE.HemisphereLight(0x000000, EMBER, 0);
    private lavaOn = false;
    private seasons = false;
    private sun = new THREE.DirectionalLight(WHITE, SUN_I);
    private moon = new THREE.DirectionalLight(MOON, 0);
    private terrainMat = terrainMaterial();
    private world: World | null = null;
    private game: Game | null = null;
    private pal!: BiomePalette;
    private snap!: Snapshot;
    private seenVersion = -1;
    private land = new THREE.Group();
    private chunks: THREE.Mesh[] = [];
    private water!: THREE.Mesh;
    /** Shallows and foam over the water (layShore), one texel per micro voxel of sea. */
    private shore = { tex: new THREE.DataTexture(new Uint8Array(4), 1, 1), size: 1 };
    private waterTex: THREE.CanvasTexture;
    private lavaTex: THREE.CanvasTexture;
    /** Decor meshes (each kind's solid, then its glow if any); decoStart[kind] is its first index. */
    private deco: THREE.InstancedMesh[] = [];
    private decoStart: number[] = [];
    private decoParts: number[] = [];
    /** Decor variety ranges in decoStart: trees, then rocks, then undergrowth, then food. */
    private decoKinds = { trees: 0, rocks: 0, flora: 0 };
    /**
     * Building meshes per "model/tribe/era" (solid, then glow if any), created the first time a
     * building needs them, and this frame's instance counts.
     */
    private buildings = new Map<string, THREE.InstancedMesh[]>();
    private buildCounts = new Map<string, number>();
    /** Per tribe: the war banner, the wonder (and its shown stage), the totem's shown mood. */
    private banners: THREE.Group[] = [];
    private wonders: { group: THREE.Group; stage: number }[] = [];
    private moods = [-1, -1];
    /** The hand-of-god cursor: open and clenched meshes, its eased height and its strike timer. */
    private hand = new THREE.Group();
    private handOpen = new THREE.Group();
    private handFist = new THREE.Group();
    private handY = 0;
    private handHit = 0;
    private fist = false;
    /** Planning overlay: one micro-voxel tile per cell, tinted per cell; null mode = hidden. */
    private overlay!: THREE.InstancedMesh;
    /** Sea ice on a frozen shore (Game.ice), rebuilt when it freezes or melts. */
    private ice!: THREE.InstancedMesh;
    private iceVersion = -1;
    /** Wildlife (render/nature.ts WILDLIFE): a few animals wandering the land, scenery only. */
    private wild: THREE.InstancedMesh[] = [];
    private animals: { x: number; y: number; tx: number; ty: number; wait: number; yaw: number; hop: number }[] = [];
    /** Cast preview: a tile on every cell the selected power reaches round the cursor (castArea). */
    private preview = previewMesh();
    private previewR = 0;
    /** Miracle impact rings (impact()): a square of tiles sweeping out to the area hit, fading. */
    private rings = previewMesh(RING_CAP);
    private impacts: { x: number; y: number; r: number; t: number; col: THREE.Color }[] = [];
    /** Scaffolding round settlements that just grew a level (scaffold()): cell and seconds left. */
    private scaffolds = new THREE.InstancedMesh(scaffoldGeo().solid, SOLID, SCAFFOLD_CAP);
    private building: { i: number; t: number }[] = [];
    /** Fog of war: a bank of cloud over every cell the player hasn't explored (Game.explored). */
    private fog!: THREE.InstancedMesh;
    private fogVersion = -1;
    private overlayColors: Float32Array | null = null;
    private overlayDirty = true;
    private walkers = new Map<number, WalkerView>();
    /** Models leaving the scene: fallen ones topple and sink, the rest shrink away. */
    private dying: { c: Character; t: number; fell: boolean }[] = [];
    private fallen = new Set<number>();
    private byId = new Map<number, Walker>();
    private frame = 0;
    private totems: { mesh: THREE.Group; shaman: Character }[] = [];
    private cursor: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    private dprScale = 1;
    private lost = false;
    /** Programs are compiling in the background (compile()): frames are skipped, not stalled. */
    private compiling = false;
    private unblock = () => {};
    private shadowEvery: number;
    private shadowFrame = 0;
    private pickAt = new THREE.Vector2();
    private m4 = new THREE.Matrix4();
    private c = new THREE.Color();
    private q = new THREE.Quaternion();
    private v = new THREE.Vector3();
    private s = new THREE.Vector3(1, 1, 1);
    private ray = new THREE.Raycaster();
    private wind = SWAY_UNIFORMS.uWind.value;
    private weather: ReturnType<typeof createWeather>;
    private falls: ReturnType<typeof createFalls>;
    private fallsKey = "";
    private torches: THREE.InstancedMesh[];
    private torchFlame = GLOW.clone();
    /** The world's own sky, fog, light and cloud colours, which the day cycle dims and tints. */
    private sky = {
        fog: new THREE.Color(),
        sun: new THREE.Color(),
        hemi: new THREE.Color(),
        lit: new THREE.Color(),
        shade: new THREE.Color(),
    };
    private c2 = new THREE.Color();
    private v2 = new THREE.Vector3();
    private origin = new THREE.Vector3(0, 0.001, 0);
    // Camera state.
    private target = new THREE.Vector3();
    private yaw = YAW;
    private pitch = PITCH;
    private dist = DIST;
    /** Easing back to the default view (resetView) until it gets there. */
    private resetting = false;
    private shakeAmt = 0;
    private camT = 0;
    private glide = new THREE.Vector3();
    private gliding = false;
    onContextLost = () => {};

    constructor(
        host: HTMLElement,
        private ts: TierSettings
    ) {
        this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
        // Reading shader logs after every compile blocks on the driver (no parallel compile): dev only.
        this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.05;
        this.renderer.shadowMap.enabled = ts.shadowMap > 0;
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
        this.shadowEvery = ts.shadowEvery;
        this.renderer.shadowMap.autoUpdate = ts.shadowEvery <= 1;
        host.append(this.renderer.domElement);
        const el = this.renderer.domElement;
        el.addEventListener("webglcontextlost", (e) => {
            e.preventDefault();
            this.lost = true;
            // three.js's compileAsync never settles on a lost context.
            this.unblock();
            this.onContextLost();
        });
        el.addEventListener("webglcontextrestored", () => (this.lost = false));

        if (ts.shadowMap) {
            this.sun.castShadow = true;
            this.sun.shadow.mapSize.set(ts.shadowMap, ts.shadowMap);
            const c = this.sun.shadow.camera;
            c.left = c.bottom = -36;
            c.right = c.top = 36;
            c.near = 5;
            c.far = 110;
            this.sun.shadow.bias = -0.0006;
            this.sun.shadow.normalBias = 0.03;
            if (ts.softShadows) this.sun.shadow.radius = 2;
        }
        this.moon.position.set(...MOON_AT);
        this.scene.add(this.preview, this.rings);
        this.rings.material.opacity = 0.6;
        this.scaffolds.count = 0;
        this.scaffolds.castShadow = true;
        this.scaffolds.frustumCulled = false;
        this.scene.add(this.hemi, this.lavaLight, this.sun, this.sun.target, this.moon, this.land);
        this.scene.fog = new THREE.Fog(WHITE, 80, 190);
        this.effects = new Effects(this.scene, ts.particles);
        this.fx = new WorldFx(this.effects);
        this.clouds = createClouds(this.scene, ts.clouds, 7, 0.24, -30);
        this.birds = createBirds(this.scene, ts.birds, 3, 0.13);
        this.weather = createWeather(this.scene, ts.weather);
        this.falls = createFalls(this.scene, ts.falls);
        if (REDUCED_MOTION) SWAY_UNIFORMS.uSway.value = 0;
        const tg = torchGeo();
        this.torches = [
            new THREE.InstancedMesh(tg.solid, SOLID, TORCH_CAP),
            new THREE.InstancedMesh(tg.glow!, this.torchFlame, TORCH_CAP),
        ];
        for (const m of this.torches) ((m.count = 0), (m.frustumCulled = false), this.scene.add(m));
        this.torches[0].castShadow = true;
        this.waterTex = waterTexture(false);
        this.lavaTex = waterTexture(true);

        this.cursor = new THREE.Mesh(
            cursorGeometry(),
            new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })
        );
        this.cursor.renderOrder = 5;
        this.scene.add(this.cursor);
        for (const [grp, fist] of [
            [this.handOpen, false],
            [this.handFist, true],
        ] as const) {
            const hg = handGeo(fist);
            grp.add(new THREE.Mesh(hg.solid, SOLID));
            if (hg.glow) grp.add(new THREE.Mesh(hg.glow, GLOW));
            grp.scale.setScalar(1.4);
            this.hand.add(grp);
        }
        this.handFist.visible = false;
        this.hand.visible = false;
        this.scene.add(this.hand);

        const ext = this.renderer.extensions;
        const hdrOk = ext.has("EXT_color_buffer_float") || ext.has("EXT_color_buffer_half_float");
        const target = new THREE.WebGLRenderTarget(1, 1, {
            type: hdrOk ? THREE.HalfFloatType : THREE.UnsignedByteType,
            samples: ts.msaa,
        });
        this.composer = new EffectComposer(this.renderer, target);
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        if (ts.bloom) {
            this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), BLOOM_STRENGTH, 0.4, 0.88);
            this.composer.addPass(this.bloom);
        }
        if (ts.diorama) this.composer.addPass((this.diorama = new ShaderPass(DIORAMA)));
        this.blobs = new THREE.InstancedMesh(
            blobGeometry(),
            new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.3, depthWrite: false }),
            BLOB_CAP
        );
        this.blobs.count = 0;
        this.blobs.frustumCulled = false;
        this.blobs.renderOrder = 3;
        this.blobs.visible = !ts.shadowMap;
        this.scene.add(this.blobs);
        this.composer.addPass(new OutputPass());
        this.resize();
        new ResizeObserver(() => this.resize()).observe(host);
    }

    resize() {
        const host = this.renderer.domElement.parentElement!;
        const w = Math.max(1, host.clientWidth),
            h = Math.max(1, host.clientHeight);
        const budget = Math.sqrt(this.ts.maxPixels / (w * h));
        this.renderer.setPixelRatio(Math.max(0.6, Math.min(devicePixelRatio, this.ts.dprCap, budget) * this.dprScale));
        this.renderer.setSize(w, h);
        this.composer.setPixelRatio(this.renderer.getPixelRatio());
        this.composer.setSize(w, h);
        this.diorama?.uniforms.uTexel.value.set(1 / w, 1 / h);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
    }

    /** Governor step: resolution first, then the miniature look, bloom, then shadows. */
    degrade(): boolean {
        const step = (what: string) => (console.info(`[tribal-lands] smoother frames: ${what}`), true);
        if (this.renderer.getPixelRatio() > 1.01) {
            this.dprScale *= 0.8;
            this.resize();
            return step(`resolution ×${this.renderer.getPixelRatio().toFixed(2)}`);
        }
        if (this.diorama?.enabled) return ((this.diorama.enabled = false), step("miniature look off"));
        if (this.bloom?.enabled) return ((this.bloom.enabled = false), step("bloom off"));
        if (this.renderer.shadowMap.enabled) {
            // Lighter shadows first: a smaller map, redrawn every other frame. Neither recompiles.
            const sh = this.sun.shadow;
            if (sh.mapSize.x > SHADOW_MIN) {
                sh.mapSize.multiplyScalar(0.5);
                sh.map?.dispose();
                sh.map = null;
                this.shadowEvery = Math.max(2, this.shadowEvery);
                this.renderer.shadowMap.autoUpdate = false;
                return step(`shadows ${sh.mapSize.x}px`);
            }
            // Off recompiles every lit material: in the background, so the page doesn't freeze.
            this.renderer.shadowMap.enabled = this.sun.castShadow = false;
            this.blobs.visible = true;
            this.scene.traverse((o) => {
                const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
                if (m) for (const mm of Array.isArray(m) ? m : [m]) mm.needsUpdate = true;
            });
            void this.compile();
            return step("shadows off");
        }
        return false;
    }

    /**
     * Compile every program the scene needs with parallel shader compile, skipping frames (not
     * blocking the page) until they are ready. Settles on a lost context too.
     */
    private compile() {
        this.compiling = true;
        return new Promise<void>((done) => {
            this.unblock = done;
            this.renderer.compileAsync(this.scene, this.camera).then(
                () => done(),
                () => done()
            );
        }).finally(() => (this.compiling = false));
    }

    async warmup() {
        this.effects.burst(new THREE.Vector3(0, -50, 0), new THREE.Color(0, 0, 0), { n: 4 });
        await this.compile();
        if (!this.lost) this.composer.render();
        this.effects.clear();
    }

    // ---- Camera --------------------------------------------------------------------------------

    pan(dx: number, dy: number) {
        if (dx || dy) this.gliding = false;
        const k = this.dist / 30;
        const c = Math.cos(this.yaw),
            s = Math.sin(this.yaw);
        this.target.x = clamp(this.target.x + (c * dx - s * dy) * k, -H0, H0);
        this.target.z = clamp(this.target.z + (-s * dx - c * dy) * k, -H0, H0);
    }
    // Real input (not the frame loop's zero motion) takes over from an eased reset.
    rotate(da: number) {
        if (da) this.resetting = false;
        this.yaw += da;
    }
    /** Tilt: + looks more from above (toward top-down), − more across the land. */
    tilt(da: number) {
        if (da) this.resetting = false;
        this.pitch = clamp(this.pitch + da, PITCH_MIN, PITCH_MAX);
    }
    /** Ease back to the normal view: default turn (the nearest way round), tilt and zoom. */
    resetView() {
        this.resetting = true;
        this.yaw = YAW + angleDiff(this.yaw, YAW);
    }
    zoom(k: number) {
        if (k !== 1) this.resetting = false;
        this.dist = clamp(this.dist * k, DIST_MIN, DIST_MAX);
    }
    focus(x: number, y: number) {
        this.target.x = cellX(x);
        this.target.z = cellZ(y);
        this.gliding = false;
    }
    /** Ease the camera over to look at cell (x, y) (the tutorial); panning takes over. */
    glideTo(x: number, y: number) {
        this.glide.set(cellX(x), 0, cellZ(y));
        this.gliding = true;
    }
    /** The cell the camera looks at. */
    centre(): [number, number] {
        return [this.target.x + H0, this.target.z + H0];
    }
    /** Mark a walker as fallen (die / drown / sink), so its model topples instead of shrinking. */
    fall(id: number) {
        this.fallen.add(id);
    }
    shake(s: number) {
        if (!REDUCED_MOTION) this.shakeAmt = Math.max(this.shakeAmt, s);
    }

    private placeCamera(dt: number, attract: boolean) {
        this.camT += dt;
        const t = this.camT;
        if (attract) {
            this.yaw += dt * 0.07;
            this.dist += (46 - this.dist) * Math.min(1, dt);
            this.pitch += (PITCH - this.pitch) * Math.min(1, dt);
            this.target.lerp(this.v.set(0, 0, 0), Math.min(1, dt * 0.5));
        } else if (this.gliding) {
            const k = 1 - Math.exp(-dt * 3);
            this.target.x += (this.glide.x - this.target.x) * k;
            this.target.z += (this.glide.z - this.target.z) * k;
            if (Math.abs(this.glide.x - this.target.x) + Math.abs(this.glide.z - this.target.z) < 0.02)
                this.gliding = false;
        }
        if (!attract && this.resetting) {
            const k = 1 - Math.exp(-dt * 5);
            this.yaw += (YAW - this.yaw) * k;
            this.pitch += (PITCH - this.pitch) * k;
            this.dist += (DIST - this.dist) * k;
            if (Math.abs(YAW - this.yaw) + Math.abs(PITCH - this.pitch) + Math.abs(DIST - this.dist) < 1e-3)
                this.resetting = false;
        }
        // The subtle sway: the god's view breathes a little, so the terraces always read in 3D.
        const sway = REDUCED_MOTION ? 0 : 1;
        const yaw = this.yaw + Math.sin(t * 0.13) * 0.05 * sway;
        const pitch = this.pitch + Math.sin(t * 0.09) * 0.035 * sway;
        const ty = this.world ? this.groundAt(this.target.x, this.target.z) : 0;
        const tx = this.target.x,
            tz = this.target.z;
        const d = this.dist;
        this.camera.position.set(
            tx + Math.sin(yaw) * Math.cos(pitch) * d,
            ty + Math.sin(pitch) * d,
            tz + Math.cos(yaw) * Math.cos(pitch) * d
        );
        if (this.shakeAmt > 0.001) {
            const a = this.shakeAmt;
            this.camera.position.x += (Math.random() - 0.5) * a;
            this.camera.position.y += (Math.random() - 0.5) * a;
            this.shakeAmt *= Math.exp(-dt * 3);
        }
        // Low tilts over high hills: never let the camera sink into the land beneath it.
        if (this.world) {
            const cp = this.camera.position;
            cp.y = Math.max(cp.y, this.groundAt(clamp(cp.x, -H0, H0 - 0.01), clamp(cp.z, -H0, H0 - 0.01)) + 1);
        }
        this.camera.lookAt(tx, ty, tz);
    }

    private groundAt(wx: number, wz: number) {
        const w = this.world!;
        const x = clamp(Math.floor(wx + H0), 0, N - 1),
            y = clamp(Math.floor(wz + H0), 0, N - 1);
        return Math.max(w.h[idx(x, y)], w.sea) * STEP;
    }

    // ---- Picking -------------------------------------------------------------------------------

    pick(clientX: number, clientY: number): number {
        const r = this.renderer.domElement.getBoundingClientRect();
        this.ray.setFromCamera(
            this.pickAt.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1),
            this.camera
        );
        const hit = this.ray.intersectObjects(this.chunks, false)[0];
        if (!hit?.face) return -1;
        const n = hit.face.normal;
        const x = Math.floor(hit.point.x - n.x * 0.01 + H0),
            y = Math.floor(hit.point.z - n.z * 0.01 + H0);
        return x >= 0 && y >= 0 && x < N && y < N ? idx(x, y) : -1;
    }

    /**
     * Where cell i's ground is on screen (client px) into `out`; false when it is behind the
     * camera or off screen (the tutorial's marker).
     */
    screenOf(i: number, out: { x: number; y: number }) {
        if (!this.world) return false;
        const x = i % N,
            y = (i / N) | 0;
        this.v.set(cellX(x), this.groundAt(cellX(x), cellZ(y)), cellZ(y)).project(this.camera);
        if (this.v.z > 1 || Math.abs(this.v.x) > 1 || Math.abs(this.v.y) > 1) return false;
        const r = this.renderer.domElement.getBoundingClientRect();
        out.x = r.left + ((this.v.x + 1) / 2) * r.width;
        out.y = r.top + ((1 - this.v.y) / 2) * r.height;
        return true;
    }

    burst(x: number, y: number, color: number, n: number, speed = 3) {
        this.fx.spark(x, y, color, n, speed);
    }

    // ---- World build ---------------------------------------------------------------------------

    private build(g: Game) {
        const w = g.world;
        // N is this world's size by now (makeWorld): terrain sizes and the water tiling follow it.
        fitTerrain();
        for (const t of [this.waterTex, this.lavaTex]) t.repeat.set(N / WATER_CELLS, N / WATER_CELLS);
        this.game = g;
        this.world = w;
        this.pal = BIOME_PALETTES[w.biome];
        const p = this.pal;
        // Free the previous world: its own geometry (chunks, underside, water), the water material
        // and the sky. Instanced and model geometry is shared from the model caches and stays.
        for (const o of [...this.land.children]) {
            this.land.remove(o);
            if (o === this.overlay) this.overlay.geometry.dispose(); // the only instanced geometry owned per world
            if (o instanceof THREE.InstancedMesh) o.dispose();
            else if (o instanceof THREE.Mesh) o.geometry.dispose();
        }
        if (this.water) (this.water.material as THREE.Material).dispose();
        (this.scene.background as THREE.Texture | null)?.dispose();
        for (const wv of this.walkers.values()) this.scene.remove(wv.c.group);
        for (const d of this.dying) this.scene.remove(d.c.group);
        this.walkers.clear();
        this.dying = [];
        this.fallen.clear();
        this.effects.clear();
        this.fx.setWorld(w, p);

        this.scene.background = skyTexture(p.sky);
        this.sky.fog.setHex(p.sky[1]);
        this.sky.hemi.setHex(p.hemiSky);
        this.hemi.groundColor.setHex(p.hemiGround);
        this.sky.sun.setHex(p.sun);
        this.diorama?.uniforms.uGrade.value.set(...GRADE[w.biome]);
        this.lavaOn = w.biome === "ember";
        this.lavaLight.intensity = 0;
        this.seasons = w.biome === "meadow";
        SWAY_UNIFORMS.uSeason.value.setRGB(1, 1, 1);
        this.sky.lit.setHex(w.biome === "ember" ? 0x8a5a5a : CLOUD);
        this.sky.shade.setHex(w.biome === "ember" ? 0x3a1a20 : 0xb3a6c4);
        const wx = WEATHER[w.biome];
        if (wx.kind === "ash")
            this.weather.set(
                "ash",
                new THREE.Color(GREYSTONE).multiplyScalar(0.7),
                new THREE.Color(EMBER).multiplyScalar(2)
            );
        else
            this.weather.set(
                wx.kind,
                new THREE.Color(wx.kind === "rain" ? RAIN : wx.kind === "snow" ? SNOW : p.sand).multiplyScalar(0.55)
            );
        this.fallsKey = "";

        this.chunks = [];
        for (let cy = 0; cy < CHUNKS; cy++)
            for (let cx = 0; cx < CHUNKS; cx++) {
                const m = new THREE.Mesh(terrainChunk(w, p, cx, cy), this.terrainMat);
                m.castShadow = m.receiveShadow = true;
                this.chunks.push(m);
                this.land.add(m);
            }
        this.land.add(new THREE.Mesh(undersideGeometry(p), this.terrainMat));

        // Water: a box over the whole island, its top at the sea, its sides showing at the edges.
        const water = new THREE.Mesh(
            new THREE.BoxGeometry(N, 1, N),
            p.glowSea
                ? new THREE.MeshBasicMaterial({
                      color: new THREE.Color(p.sea).multiplyScalar(1.5),
                      map: this.lavaTex,
                      toneMapped: false,
                  })
                : shoreWater(
                      new THREE.MeshStandardMaterial({
                          color: p.sea,
                          map: this.waterTex,
                          transparent: true,
                          opacity: 0.78,
                          roughness: 0.25,
                          metalness: 0.1,
                      }),
                      this.shore
                  )
        );
        layShore(w, this.shore);
        water.receiveShadow = !p.glowSea;
        this.water = water;
        this.land.add(water);

        // Decor: every tree, boulder and undergrowth variety, one InstancedMesh (+ glow) each.
        this.deco = [];
        this.decoStart = [];
        this.decoParts = [];
        const nat = natureGeos(w.biome, p.rock);
        this.decoKinds = { trees: nat.trees.length, rocks: nat.rocks.length, flora: nat.flora.length };
        // Food patches are their own models (render/food.ts), drawn with the decor.
        const all = [...nat.trees, ...nat.rocks, ...nat.flora, ...foodGeos(w.biome)];
        all.forEach((geo, k) => {
            // Trees and undergrowth sway in the wind and take a colour shift per instance (TINT_*).
            const rocksFrom = nat.trees.length,
                floraFrom = rocksFrom + nat.rocks.length;
            const plant = k < rocksFrom || (k >= floraFrom && k < floraFrom + nat.flora.length);
            const ms = plant ? instanced(geo, DECO_CAP, SWAY, SWAY_GLOW) : instanced(geo, DECO_CAP);
            if (plant)
                ms[0].instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(DECO_CAP * 3).fill(1), 3);
            this.decoStart.push(this.deco.length);
            this.decoParts.push(ms.length);
            this.deco.push(...ms);
        });
        for (const m of this.deco) this.land.add(m);

        // Buildings are instanced per model, tribe and era as they first appear (see sync).
        this.buildings.clear();
        this.moods = [-1, -1];
        this.banners = [0, 1].map((t) => {
            const grp = propGroup(bannerGeo(t));
            grp.visible = false;
            this.land.add(grp);
            return grp;
        });
        this.wonders = [0, 1].map(() => {
            const group = new THREE.Group();
            group.visible = false;
            this.land.add(group);
            return { group, stage: -1 };
        });
        this.overlay = overlayMesh();
        this.land.add(this.overlay);
        this.overlayDirty = true;
        this.ice = new THREE.InstancedMesh(iceTile(), SOLID, N * N);
        this.ice.count = 0;
        this.ice.receiveShadow = true;
        this.land.add(this.ice);
        this.iceVersion = -1;
        this.fog = new THREE.InstancedMesh(fogTile(), FOG_MATERIAL, N * N);
        this.fog.geometry.setAttribute("aFog", new THREE.InstancedBufferAttribute(new Float32Array(N * N), 1));
        this.fog.count = 0;
        this.fog.renderOrder = 3;
        this.land.add(this.fog);
        this.land.add(this.scaffolds);
        this.building = [];
        const wg = wildlifeGeo(w.biome);
        this.wild = [new THREE.InstancedMesh(wg.solid, SOLID, WILD_N)];
        if (wg.glow) this.wild.push(new THREE.InstancedMesh(wg.glow, GLOW, WILD_N));
        for (const m of this.wild) ((m.castShadow = true), (m.frustumCulled = false), this.land.add(m));
        this.animals = [];
        for (let k = 0; k < WILD_N * 8 && this.animals.length < WILD_N; k++) {
            const x = 1 + Math.random() * (N - 2),
                y = 1 + Math.random() * (N - 2);
            if (w.h[Math.floor(x) + Math.floor(y) * N] > w.sea)
                this.animals.push({ x, y, tx: x, ty: y, wait: Math.random() * 4, yaw: Math.random() * 6.3, hop: 0 });
        }
        this.fogVersion = -1;

        // Holy sites: one mesh pair each, its geometry swapped when the holder changes.
        this.sites = w.sites.map(() => {
            const mesh = new THREE.Group();
            mesh.add(new THREE.Mesh(undefined, SOLID), new THREE.Mesh(undefined, GLOW));
            mesh.children[0].castShadow = true;
            this.land.add(mesh);
            return { mesh, owner: -2 };
        });

        this.totems = [0, 1].map((t) => {
            const mesh = new THREE.Group();
            const tg = totemGeo(t);
            mesh.add(new THREE.Mesh(tg.solid, SOLID));
            if (tg.glow) mesh.add(new THREE.Mesh(tg.glow, GLOW));
            mesh.children[0].castShadow = true;
            const shaman = walkerModel(SHAMAN, t, t + 1);
            shaman.group.position.set(0.32, 0, 0.3);
            mesh.add(shaman.group);
            this.land.add(mesh);
            return { mesh, shaman };
        });

        this.snap = snapshot(w);
        this.seenVersion = w.version;
        this.layDecor();
        this.placeWater(0);
        this.layFalls();
        const s = w.starts[PLAYER];
        this.focus(s % N, (s / N) | 0);
        // This world's materials (another land's water, sky) compile off the main thread.
        void this.compile();
    }

    private layDecor() {
        const w = this.world!;
        const counts = new Array(this.deco.length).fill(0);
        const { trees, rocks, flora } = this.decoKinds;
        const foods = this.decoStart.length - trees - rocks - flora;
        for (let i = 0; i < N * N; i++) {
            const d = w.deco[i];
            if (d !== DECO_TREE && d !== DECO_ROCK && d !== DECO_FLORA && d !== DECO_FOOD) continue;
            // Old devices draw only part of the undergrowth (render/tier.ts flora).
            if (d === DECO_FLORA && voxelHash(i, 11, 3) >= this.ts.flora) continue;
            const x = i % N,
                y = (i / N) | 0;
            const hsh = voxelHash(x, 3, y);
            const kind =
                d === DECO_TREE
                    ? Math.floor(hsh * trees)
                    : d === DECO_ROCK
                      ? trees + Math.floor(hsh * rocks)
                      : d === DECO_FOOD
                        ? trees + rocks + flora + Math.floor(hsh * foods)
                        : trees + rocks + Math.floor(hsh * flora);
            this.q.setFromAxisAngle(this.v.set(0, 1, 0), Math.floor(hsh * 16) * (Math.PI / 2));
            const sc = (d === DECO_FLORA ? 0.6 : 0.8) + (d === DECO_FLORA ? 0.25 : 0.35) * voxelHash(y, 5, x);
            this.s.set(sc, sc, sc);
            // Undergrowth sits off-centre, on the micro-voxel grid.
            const off = (k: number) =>
                d === DECO_FLORA ? (Math.floor(voxelHash(x, k, y) * 5) - 2) * (1 / MICRO) * 0.5 : 0;
            this.m4.compose(this.v.set(cellX(x) + off(7), w.h[i] * STEP, cellZ(y) + off(8)), this.q, this.s);
            const at = this.decoStart[kind];
            if (this.deco[at].instanceColor) {
                const warm = (voxelHash(y, 23, x) - 0.5) * TINT_WARM;
                const b = 1 - TINT_BRIGHT / 2 + TINT_BRIGHT * voxelHash(x, 21, y);
                this.deco[at].setColorAt(counts[at], this.c.setRGB(b * (1 + warm), b, b * (1 - warm)));
            }
            for (let j = at; j < at + this.decoParts[kind]; j++) this.deco[j].setMatrixAt(counts[j]++, this.m4);
        }
        this.deco.forEach((m, k) => {
            m.count = counts[k];
            m.instanceMatrix.needsUpdate = true;
            if (m.instanceColor) m.instanceColor.needsUpdate = true;
            m.computeBoundingSphere();
        });
    }

    private placeWater(t: number) {
        const w = this.world!;
        const top = (w.sea + SEA_TOP) * STEP + Math.sin(t * 1.3) * 0.015;
        this.water.scale.y = top;
        this.water.position.y = top / 2 + 0.01;
        // Drift in whole micro-voxel steps, so the grid never smears between texels.
        const step = (v: number) => Math.floor(v * WATER_CELLS * MICRO) / (WATER_CELLS * MICRO);
        this.waterTex.offset.set(step(t * 0.02), step(t * 0.013));
        this.lavaTex.offset.set(step(t * 0.004), step(t * 0.003));
    }

    private refreshTerrain() {
        const w = this.world!;
        this.overlayDirty = true;
        this.fx.terrain(this.snap, w);
        if (!this.pal.glowSea) layShore(w, this.shore);
        for (const c of dirtyChunks(this.snap, w)) {
            const m = this.chunks[c];
            m.geometry.dispose();
            m.geometry = terrainChunk(
                w,
                this.pal,
                c % CHUNKS,
                Math.floor(c / CHUNKS),
                REDUCED_MOTION ? undefined : this.snap,
                this.camT
            );
        }
        this.snap = snapshot(w);
        this.seenVersion = w.version;
        this.layDecor();
        this.layFalls();
    }

    /** Waterfalls (or lavafalls) wherever the sea reaches the island's edge; rebuilt only when that changes. */
    private layFalls() {
        const w = this.world!;
        const edges: number[][] = [];
        const top = (w.sea + SEA_TOP) * STEP;
        for (let k = 0; k < N; k++)
            for (const [x, y, nx, nz] of [
                [k, 0, 0, -1],
                [k, N - 1, 0, 1],
                [0, k, -1, 0],
                [N - 1, k, 1, 0],
            ])
                if (w.h[idx(x, y)] <= w.sea) edges.push([cellX(x), top, cellZ(y), nx, nz]);
        const key = edges.map((e) => e.join()).join("|");
        if (key === this.fallsKey) return;
        this.fallsKey = key;
        const p = this.pal;
        this.falls.set(edges, new THREE.Color(p.sea).multiplyScalar(p.glowSea ? 1.6 : 1), !!p.glowSea);
    }

    /**
     * Day and night, and the weather: light, sky and fog by the hour, dimmed under cloud; the
     * torches' glow. Returns the light on unlit things (dust, drops, falls), 0..1.
     */
    private daylight(g: Game): number {
        const a = (g.time / DAY_S + DAWN_AT) * Math.PI * 2;
        const height = Math.sin(a);
        const day = THREE.MathUtils.smoothstep(height, DUSK_TO, DUSK_FROM);
        // The low sun's warm glow, strongest halfway through dusk (and dawn).
        const dusk = Math.max(0, 1 - Math.abs(height - (DUSK_FROM + DUSK_TO) / 2) * 2.2) * 0.45;
        const amount = g.weather;
        const sky = 1 - OVERCAST[WEATHER[g.world.biome].kind] * amount;
        const mix = (k: number, night: number) => night + (1 - night) * k;
        // The sun along its arc (never grazing the land, so shadows stay short), warm as it sets,
        // fading out; the moon rising opposite as the sun gets low.
        const moon = 1 - THREE.MathUtils.smoothstep(height, DUSK_TO, MOONRISE);
        this.sun.position.set(-Math.cos(a) * 30, Math.max(0.5, Math.abs(height)) * 40, 16);
        this.sun.intensity = SUN_I * mix(day, NIGHT_SUN) * sky;
        this.sun.color
            .copy(this.sky.sun)
            .lerp(this.c.setHex(MOON), (1 - day) * 0.5)
            .lerp(this.c.setHex(DUSK_TINT), dusk);
        this.moon.intensity = MOON_I * moon * (0.7 + 0.3 * sky);
        this.hemi.intensity = HEMI_I * mix(day, NIGHT_HEMI) * (0.85 + 0.15 * sky);
        this.hemi.color.copy(this.sky.hemi).lerp(this.c.setHex(NIGHT_TINT), moon * 0.6);
        const bg = mix(day, NIGHT_SKY) * (0.8 + 0.2 * sky);
        this.scene.backgroundIntensity = bg;
        (this.scene.fog as THREE.Fog).color
            .copy(this.sky.fog)
            .lerp(this.c.setHex(NIGHT_TINT), (1 - day) * 0.5)
            .lerp(this.c.setHex(DUSK_TINT), dusk * 0.4)
            .multiplyScalar(bg);
        this.clouds.setColors(
            this.c.copy(this.sky.lit).multiplyScalar(bg),
            this.c2.copy(this.sky.shade).multiplyScalar(bg),
            0.9
        );
        const lit = mix(day, NIGHT_LIT) * (0.85 + 0.15 * sky);
        this.weather.update(this.camT, this.target, amount, lit, this.wind);
        // Torches light up as the day goes, and flicker.
        const night = 1 - day;
        const t = this.camT;
        this.torchFlame.color.setScalar(night * (0.85 + 0.15 * Math.sin(t * 13) * Math.sin(t * 7.3)));
        this.torches[1].visible = night > 0.02;
        return lit;
    }

    // ---- Frame ---------------------------------------------------------------------------------

    sync(g: Game, dt: number, cursor: number, cursorOk: boolean, attract: boolean) {
        if (g !== this.game) this.build(g);
        const w = g.world;
        if (w.version !== this.seenVersion) this.refreshTerrain();
        const t = g.time;
        this.placeWater(this.camT);

        // Buildings, in their tribe's current era.
        const counts = this.buildCounts;
        for (const k of counts.keys()) counts.set(k, 0);
        this.s.set(1, 1, 1);
        let torches = 0;
        for (const b of g.buildings) {
            const model = buildingModel(b),
                era = g.tribes[b.tribe].era;
            const k = `${model}/${b.tribe}/${era}`;
            let ms = this.buildings.get(k);
            if (!ms) {
                // Skip frustum culling: they change every frame, so bounds would need recomputing.
                ms = instanced(buildingGeo(model, b.tribe, era), BUILD_CAP);
                for (const m of ms) ((m.frustumCulled = false), this.land.add(m));
                this.buildings.set(k, ms);
            }
            const n = counts.get(k) ?? 0;
            if (n >= BUILD_CAP) continue;
            counts.set(k, n + 1);
            this.q.setFromAxisAngle(this.v.set(0, 1, 0), Math.floor(voxelHash(b.x, 9, b.y) * 4) * (Math.PI / 2));
            this.m4.compose(this.v.set(cellX(b.x), w.h[b.i] * STEP, cellZ(b.y)), this.q, this.s);
            for (const m of ms) m.setMatrixAt(n, this.m4);
            // A torch at the front corner, and smoke from the chimney, turned with the building.
            const x0 = cellX(b.x),
                y0 = w.h[b.i] * STEP,
                z0 = cellZ(b.y);
            if (torches < TORCH_CAP) {
                this.v.set((TORCH_AT[0] - 6) * BV, 0, (TORCH_AT[1] - 6) * BV).applyQuaternion(this.q);
                this.m4.setPosition(x0 + this.v.x, y0, z0 + this.v.z);
                for (const m of this.torches) m.setMatrixAt(torches, this.m4);
                torches++;
            }
            const smoke = SMOKE_AT[model];
            if (smoke && Math.random() < dt * SMOKE_RATE) {
                this.v.set((smoke[0] - 6) * BV, smoke[1] * BV, (smoke[2] - 6) * BV).applyQuaternion(this.q);
                this.fx.chimney(this.v.add(this.v2.set(x0, y0, z0)));
            }
        }
        for (const m of this.torches) {
            m.count = torches;
            m.instanceMatrix.needsUpdate = true;
        }
        for (const [k, ms] of this.buildings)
            for (const m of ms) {
                m.count = counts.get(k) ?? 0;
                m.instanceMatrix.needsUpdate = true;
            }

        // War banners and wonders.
        g.tribes.forEach((tr, i) => {
            const bn = this.banners[i];
            bn.visible = tr.banner >= 0;
            if (bn.visible) bn.position.set(cellX(tr.banner % N), w.h[tr.banner] * STEP, cellZ((tr.banner / N) | 0));
            const wo = this.wonders[i];
            wo.group.visible = !!tr.wonder;
            if (!tr.wonder) return;
            const stage = Math.min(
                WONDER_STAGES - 1,
                Math.floor((tr.wonder.progress / WONDER_GOAL) * (WONDER_STAGES - 1))
            );
            if (stage !== wo.stage) {
                wo.stage = stage;
                wo.group.clear();
                wo.group.add(propGroup(wonderGeo(i, stage)));
            }
            wo.group.position.set(cellX(tr.wonder.x), w.h[tr.wonder.i] * STEP, cellZ(tr.wonder.y));
        });

        this.syncScaffolds(g, dt);
        this.syncWildlife(g, dt);

        // Holy sites: on their cell, the altar in the holder's colour.
        w.sites.forEach((s, k) => {
            const site = this.sites[k];
            if (site.owner !== g.siteOwner[k]) {
                site.owner = g.siteOwner[k];
                const sg = siteGeo(site.owner);
                (site.mesh.children[0] as THREE.Mesh).geometry = sg.solid;
                (site.mesh.children[1] as THREE.Mesh).geometry = sg.glow ?? EMPTY;
            }
            site.mesh.position.set(cellX(s % N), w.h[s] * STEP, cellZ((s / N) | 0));
        });

        // Totems and their shamans.
        g.tribes.forEach((tr, i) => {
            const tm = this.totems[i];
            // The sun disc shows the tribe's alignment.
            const mood = tr.align > ALIGN_ON ? 1 : tr.align < -ALIGN_ON ? 2 : 0;
            if (mood !== this.moods[i]) {
                this.moods[i] = mood;
                const tg = totemGeo(i, mood);
                (tm.mesh.children[0] as THREE.Mesh).geometry = tg.solid;
                if (tg.glow) (tm.mesh.children[1] as THREE.Mesh).geometry = tg.glow;
            }
            const x = tr.totem % N,
                y = (tr.totem / N) | 0;
            tm.mesh.position.set(cellX(x), w.h[tr.totem] * STEP, cellZ(y));
            tm.shaman.pose({ dt, t, phase: 0, mode: "dance" });
        });

        this.syncWalkers(g, dt, t);

        this.syncPreview(g, attract ? -1 : cursor, cursorOk);
        this.syncImpacts(g, dt);

        // Cursor over the hovered cell, and the god's hand above it.
        this.cursor.visible = cursor >= 0 && !attract;
        this.hand.visible = this.cursor.visible;
        if (this.cursor.visible) {
            const x = cursor % N,
                y = (cursor / N) | 0;
            const top = Math.max(w.h[cursor], w.sea) * STEP;
            this.cursor.position.set(cellX(x), top + 0.01, cellZ(y));
            this.cursor.material.color
                .setHex(cursorOk ? GLOW_GOLD : REFUSE)
                .multiplyScalar(1.6 + Math.sin(this.camT * 6) * 0.4);
            // Hover and bob; on a strike, slam down and spring back. Clenched while sculpting.
            this.handHit = Math.max(0, this.handHit - dt * 3);
            const strike = Math.sin(Math.min(1, this.handHit) * Math.PI);
            const goal = top + 1.4 + (REDUCED_MOTION ? 0 : Math.sin(this.camT * 2.2) * 0.08) - strike * 1.1;
            this.handY += (goal - this.handY) * (1 - Math.exp(-dt * 14));
            this.hand.position.set(cellX(x) + 0.15, this.handY, cellZ(y) + 0.15);
            this.hand.rotation.y = this.yaw + 0.4;
            this.handOpen.visible = !(this.fist || this.handHit > 0.3);
            this.handFist.visible = !this.handOpen.visible;
        }
        this.syncOverlay(g);
        this.syncIce(g);
        this.syncFog(g);

        if (!attract) this.fx.ambient(g, dt);
        const lit = this.daylight(g);
        TERRAIN_CLOUD.value = CLOUD_SHADE * lit;
        if (this.lavaOn) {
            const flicker = REDUCED_MOTION
                ? 1
                : 0.85 + 0.1 * Math.sin(this.camT * 1.3) + 0.05 * Math.sin(this.camT * 4.1);
            this.lavaLight.intensity = LAVA_I * flicker * (1.6 - 0.6 * lit);
        }
        if (this.seasons) seasonTint(g.time, SWAY_UNIFORMS.uSeason.value);
        this.effects.light = lit;
        this.falls.update(this.camT, lit);
        SWAY_UNIFORMS.uTime.value = TERRAIN_NOW.value = this.camT;
        this.effects.update(dt);
        this.clouds.update(dt, this.origin, this.wind);
        this.placeCamera(dt, attract);
        this.v.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
        this.birds.update(dt, this.origin, this.v, w.biome === "ember" ? 1 : 0);
        if (this.lost || this.compiling) return;
        if (this.shadowEvery > 1) this.renderer.shadowMap.needsUpdate = this.shadowFrame++ % this.shadowEvery === 0;
        this.composer.render();
    }

    // ---- Hand and overlay ----------------------------------------------------------------------

    /** The hand strikes the ground (a cast). */
    strike() {
        this.handHit = 1;
    }
    /** Clench the hand (while sculpting with a swipe). */
    setFist(on: boolean) {
        this.fist = on;
    }

    /**
     * Planning overlay. colors: an RGB triple per cell (0..1, negative red = no tile), or null to
     * hide it. The tiles follow the terrain; call again whenever the colours change.
     */
    setOverlay(colors: Float32Array | null) {
        this.overlayColors = colors;
        this.overlayDirty = true;
    }

    /**
     * Cloud over the unexplored cells, each sat on its ground. Thin and low beside explored land,
     * thickening to opaque FOG_FADE cells out (distance by a breadth-first pass from explored cells).
     */
    private syncFog(g: Game) {
        if (g.fogVersion === this.fogVersion) return;
        this.fogVersion = g.fogVersion;
        const w = g.world;
        const dist = new Uint8Array(N * N).fill(FOG_FADE);
        const queue: number[] = [];
        for (let i = 0; i < N * N; i++) if (g.explored[i]) ((dist[i] = 0), queue.push(i));
        for (let q = 0; q < queue.length; q++) {
            const i = queue[q],
                x = i % N,
                y = (i / N) | 0;
            if (dist[i] + 1 >= FOG_FADE) continue;
            for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++) {
                    const j = x + dx + (y + dy) * N;
                    if (x + dx < 0 || y + dy < 0 || x + dx >= N || y + dy >= N || dist[j] <= dist[i] + 1) continue;
                    dist[j] = dist[i] + 1;
                    queue.push(j);
                }
        }
        const alpha = this.fog.geometry.getAttribute("aFog") as THREE.InstancedBufferAttribute;
        let n = 0;
        this.q.identity();
        for (let i = 0; i < N * N; i++) {
            if (g.explored[i]) continue;
            const x = i % N,
                y = (i / N) | 0;
            const f = dist[i] / FOG_FADE;
            this.s.set(1, (FOG_LOW + FOG_VARY * (((x * 7 + y * 13) % 5) / 4)) * (0.4 + 0.6 * f), 1);
            alpha.setX(n, FOG_NEAR + (1 - FOG_NEAR) * f * f);
            this.fog.setMatrixAt(
                n++,
                this.m4.compose(this.v.set(cellX(x), Math.max(w.h[i], w.sea) * STEP, cellZ(y)), this.q, this.s)
            );
        }
        this.fog.count = n;
        this.fog.instanceMatrix.needsUpdate = true;
        alpha.needsUpdate = true;
    }

    /** Animals graze, then trot to a nearby land cell; they sit on the ground and hop as they go. */
    private syncWildlife(g: Game, dt: number) {
        const w = g.world;
        const land = (x: number, y: number) =>
            x >= 1 && y >= 1 && x < N - 1 && y < N - 1 && w.h[Math.floor(x) + Math.floor(y) * N] > w.sea;
        this.animals.forEach((a, n) => {
            const dx = a.tx - a.x,
                dy = a.ty - a.y,
                d = Math.hypot(dx, dy);
            if (d < 0.05) {
                a.hop = 0;
                if ((a.wait -= dt) < 0) {
                    const tx = a.x + (Math.random() - 0.5) * WILD_ROAM * 2,
                        ty = a.y + (Math.random() - 0.5) * WILD_ROAM * 2;
                    if (land(tx, ty)) ((a.tx = tx), (a.ty = ty), (a.wait = 2 + Math.random() * 6));
                }
            } else {
                const step = Math.min(d, WILD_SPEED * dt);
                if (!land(a.x + (dx / d) * step, a.y + (dy / d) * step)) ((a.tx = a.x), (a.ty = a.y));
                else ((a.x += (dx / d) * step), (a.y += (dy / d) * step));
                a.yaw = Math.atan2(-dy, dx);
                a.hop += dt * 9;
            }
            const i = Math.floor(a.x) + Math.floor(a.y) * N;
            const lift = REDUCED_MOTION ? 0 : Math.abs(Math.sin(a.hop)) * 0.08;
            this.q.setFromAxisAngle(UP, a.yaw);
            this.s.setScalar(1);
            this.m4.compose(
                this.v.set(cellX(a.x - 0.5), Math.max(w.h[i], w.sea) * STEP + lift, cellZ(a.y - 0.5)),
                this.q,
                this.s
            );
            for (const m of this.wild) m.setMatrixAt(n, this.m4);
        });
        for (const m of this.wild) ((m.count = this.animals.length), (m.instanceMatrix.needsUpdate = true));
    }

    /** A quake at cell (x, y): the land's micro tiles judder round it for QUAKE_S (off under reduced motion). */
    quakeAt(x: number, y: number) {
        if (REDUCED_MOTION) return;
        const q = TERRAIN_QUAKES.value.reduce((a, b) => (b.z < a.z ? b : a));
        q.set(cellX(x), cellZ(y), this.camT, QUAKE_R + 1);
    }
    /** A volcano at cell (x, y): its crater's tiles glow ember as they cool, for HOT_S. */
    hotAt(x: number, y: number) {
        TERRAIN_HOT.value.set(cellX(x), cellZ(y), this.camT, VOLCANO_RISE);
    }

    /** A miracle lands at cell (x, y): a ring of tiles in `color` sweeps out over its area (r cells). */
    impact(x: number, y: number, r: number, color: number) {
        if (r <= 0) return;
        if (this.impacts.length >= RING_MAX) this.impacts.shift();
        this.impacts.push({
            x: Math.floor(x),
            y: Math.floor(y),
            r: Math.min(r, PREVIEW_R),
            t: 0,
            col: new THREE.Color(color),
        });
    }

    private syncImpacts(g: Game, dt: number) {
        const m = this.rings;
        if (!this.impacts.length) return void (m.visible = false);
        m.visible = true;
        const w = g.world;
        let n = 0;
        this.q.identity();
        this.c.setRGB(0, 0, 0);
        for (const im of this.impacts) {
            im.t += dt / RING_S;
            // The ring sweeps out one Chebyshev step at a time, fading as it goes.
            const d = Math.min(im.r, Math.floor(im.t * (im.r + 1)));
            const fade = Math.max(0, 1 - im.t);
            this.s.setScalar(1);
            for (let dy = -d; dy <= d; dy++)
                for (let dx = -d; dx <= d; dx++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== d || n >= RING_CAP) continue;
                    const x = im.x + dx,
                        y = im.y + dy;
                    if (x < 0 || y < 0 || x >= N || y >= N) continue;
                    const i = x + y * N;
                    m.setMatrixAt(
                        n,
                        this.m4.compose(
                            this.v.set(cellX(x), Math.max(w.h[i], w.sea) * STEP + 0.03, cellZ(y)),
                            this.q,
                            this.s
                        )
                    );
                    m.setColorAt(n++, this.c.copy(im.col).multiplyScalar(fade));
                }
        }
        this.impacts = this.impacts.filter((im) => im.t < 1);
        m.count = n;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }

    /** The selected power's reach round the cursor, in cells (ui/hud.ts castRadius); ≤ 0 shows none. */
    castArea(r: number) {
        this.previewR = r;
    }

    private syncPreview(g: Game, cursor: number, ok: boolean) {
        const r = Math.min(this.previewR, PREVIEW_R);
        const p = this.preview;
        p.visible = cursor >= 0 && r > 0;
        if (!p.visible) return;
        const w = g.world,
            cx = cursor % N,
            cy = (cursor / N) | 0;
        let n = 0;
        this.q.identity();
        this.s.setScalar(1);
        for (let dy = -r; dy <= r; dy++)
            for (let dx = -r; dx <= r; dx++) {
                const x = cx + dx,
                    y = cy + dy;
                if ((!dx && !dy) || x < 0 || y < 0 || x >= N || y >= N) continue;
                const i = x + y * N;
                this.v.set(cellX(x), Math.max(w.h[i], w.sea) * STEP + 0.02, cellZ(y));
                p.setMatrixAt(n++, this.m4.compose(this.v, this.q, this.s));
            }
        p.count = n;
        p.instanceMatrix.needsUpdate = true;
        p.material.color.setHex(ok ? GLOW_GOLD : REFUSE);
        p.material.opacity = PREVIEW_A * (REDUCED_MOTION ? 1 : 0.8 + 0.2 * Math.sin(this.camT * 5));
    }

    /** A settlement grew a level: scaffolding goes up round it for a moment. */
    scaffold(x: number, y: number) {
        const i = Math.floor(x) + Math.floor(y) * N;
        const s = this.building.find((b) => b.i === i);
        if (s) s.t = SCAFFOLD_S;
        else if (this.building.length < SCAFFOLD_CAP) this.building.push({ i, t: SCAFFOLD_S });
    }

    private syncScaffolds(g: Game, dt: number) {
        if (!this.building.length && !this.scaffolds.count) return;
        this.building = this.building.filter((b) => (b.t -= dt) > 0);
        this.q.identity();
        this.building.forEach((b, n) => {
            // Rises fast, stands, sinks away at the end.
            const k = Math.min(1, (SCAFFOLD_S - b.t) / 0.25, b.t / 0.5);
            this.s.set(1, Math.max(0.01, k), 1);
            this.v.set(cellX(b.i % N), g.world.h[b.i] * STEP, cellZ((b.i / N) | 0));
            this.scaffolds.setMatrixAt(n, this.m4.compose(this.v, this.q, this.s));
        });
        this.scaffolds.count = this.building.length;
        this.scaffolds.instanceMatrix.needsUpdate = true;
    }

    private syncIce(g: Game) {
        if (g.iceVersion === this.iceVersion) return;
        this.iceVersion = g.iceVersion;
        const y = (g.world.sea + SEA_TOP) * STEP;
        let n = 0;
        this.q.identity();
        this.s.setScalar(1);
        for (let i = 0; i < N * N; i++)
            if (g.ice[i])
                this.ice.setMatrixAt(
                    n++,
                    this.m4.compose(this.v.set(cellX(i % N), y, cellZ((i / N) | 0)), this.q, this.s)
                );
        this.ice.count = n;
        this.ice.instanceMatrix.needsUpdate = true;
    }

    private syncOverlay(g: Game) {
        const o = this.overlay;
        o.visible = !!this.overlayColors;
        if (!o.visible || !this.overlayDirty) return;
        this.overlayDirty = false;
        const w = g.world,
            c = this.overlayColors!,
            col = new THREE.Color();
        this.q.identity();
        for (let i = 0; i < N * N; i++) {
            const show = c[i * 3] >= 0;
            this.s.setScalar(show ? 1 : 0);
            this.m4.compose(
                this.v.set(cellX(i % N), Math.max(w.h[i], w.sea) * STEP + 0.03, cellZ((i / N) | 0)),
                this.q,
                this.s
            );
            o.setMatrixAt(i, this.m4);
            if (show) o.setColorAt(i, col.setRGB(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]));
        }
        o.instanceMatrix.needsUpdate = true;
        if (o.instanceColor) o.instanceColor.needsUpdate = true;
    }

    private syncWalkers(g: Game, dt: number, t: number) {
        const w = g.world;
        this.frame++;
        const byId = this.byId;
        byId.clear();
        for (const k of g.walkers) byId.set(k.id, k);
        this.blobs.count = 0;
        const blobs = this.blobs.visible ? this.blobs : undefined;
        this.q.identity();
        this.s.setScalar(1);
        for (const k of g.walkers) {
            let wv = this.walkers.get(k.id);
            if (wv && wv.kind !== k.kind) {
                this.scene.remove(wv.c.group);
                wv = undefined;
            }
            if (!wv) {
                const c = walkerModel(k.kind, k.tribe, k.id, g.tribes[k.tribe].era);
                wv = { c, kind: k.kind, y: this.cellTop(w, k), face: 0, lastWalked: k.walked, age: 0, seen: 0 };
                this.scene.add(c.group);
                this.walkers.set(k.id, wv);
            }
            wv.seen = this.frame;
            wv.age += dt;
            const a = g.alpha;
            const x = k.px + (k.x - k.px) * a,
                z = k.py + (k.y - k.py) * a;
            // Ease onto the column underfoot, with a little hop while the step closes.
            const ground = this.cellTop(w, k);
            wv.y += (ground - wv.y) * (1 - Math.exp(-dt * 12));
            const hop = Math.min(0.5, Math.abs(ground - wv.y)) * 0.6;
            wv.c.group.position.set(x - H0, wv.y + hop, z - H0);
            if (blobs && blobs.count < BLOB_CAP) {
                blobs.setMatrixAt(
                    blobs.count++,
                    this.m4.compose(this.v.set(x - H0, ground + 0.01, z - H0), this.q, this.s)
                );
                blobs.instanceMatrix.needsUpdate = true;
            }
            // Face the way they walk; in a fight, face the foe.
            const foe = k.foe ? byId.get(k.foe) : undefined;
            const mx = foe ? foe.x - k.x : k.x - k.px,
                mz = foe ? foe.y - k.y : k.y - k.py;
            if (Math.abs(mx) + Math.abs(mz) > 1e-4) wv.face = Math.atan2(-mz, mx);
            const r = wv.c.group.rotation;
            r.y += angleDiff(wv.face, r.y) * (1 - Math.exp(-dt * 10));
            const moving = k.walked !== wv.lastWalked;
            wv.lastWalked = k.walked;
            const atTotem = g.tribes[k.tribe].behaviour === "gather" && !moving;
            wv.c.pose({
                dt,
                t,
                phase: k.walked * 9,
                mode: k.foe ? "fight" : moving ? "walk" : atTotem ? "cheer" : "idle",
            });
            // Stronger walkers stand a little taller; new ones pop out of their doorway.
            const s = (k.kind === HERO ? 1 : 0.92 + Math.min(0.5, k.str / 120)) * Math.min(1, 0.3 + wv.age * 3);
            wv.c.group.scale.setScalar(s);
        }
        // Gone from the game. Fallen walkers topple, then sink into the ground; walkers who
        // settled, went home or merged shrink away into the doorway or the crowd.
        for (const [id, wv] of this.walkers)
            if (wv.seen !== this.frame) {
                this.walkers.delete(id);
                this.dying.push({ c: wv.c, t: 0, fell: this.fallen.delete(id) });
            }
        this.dying = this.dying.filter((d) => {
            d.t += dt;
            if (d.fell) {
                d.c.pose({ dt, t, phase: 0, mode: "die", u: d.t / DIE_S });
                if (d.t > DIE_S) d.c.group.position.y -= dt * 0.8;
            } else d.c.group.scale.multiplyScalar(Math.exp(-dt * 12));
            if (d.t < (d.fell ? DIE_S + SINK_S : SHRINK_S)) return true;
            this.scene.remove(d.c.group);
            return false;
        });
        this.fallen.clear();
    }

    private cellTop(w: World, k: Walker) {
        return w.h[idx(Math.floor(k.x), Math.floor(k.y))] * STEP;
    }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const angleDiff = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

function instanced(g: Geo, cap: number, solid: THREE.Material = SOLID, glow: THREE.Material = GLOW) {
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
function propGroup(g: Geo) {
    const grp = new THREE.Group();
    const m = new THREE.Mesh(g.solid, SOLID);
    m.castShadow = true;
    grp.add(m);
    if (g.glow) grp.add(new THREE.Mesh(g.glow, GLOW));
    return grp;
}

/** Each land's colour grade: a gain on red, green and blue (warm meadows and dunes, cool frost, red embers). */
const GRADE: Record<World["biome"], [number, number, number]> = {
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
const DIORAMA = {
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
function layShore(w: World, shore: { tex: THREE.DataTexture; size: number }) {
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
                const x = (i % N) + dx,
                    y = ((i / N) | 0) + dy;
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

/** The water's material, lighter in the shallows, darker in the deep, with foam on the shore. */
function shoreWater(m: THREE.MeshStandardMaterial, shore: { tex: THREE.DataTexture }) {
    m.onBeforeCompile = (sh) => {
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
                "#include <common>\nvarying vec2 vWorldXZ;\nuniform sampler2D uShore;\nuniform float uHalf;\nuniform float uTime;"
            )
            .replace(
                "#include <map_fragment>",
                `#include <map_fragment>
                vec4 sd = texture2D(uShore, (vWorldXZ + uHalf) / (2.0 * uHalf));
                diffuseColor.rgb *= mix(1.3, 0.72, sd.r);
                float foam = sd.g > 0.0 ? 0.55 + 0.45 * sin(uTime * 1.8 + sd.g * 40.0) : 0.0;
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.94, 0.97, 1.0), foam * 0.75);
                diffuseColor.a = mix(diffuseColor.a, 1.0, foam * 0.6);`
            );
    };
    m.customProgramCacheKey = () => "water-shore";
    return m;
}

/** Contact shadows drawn at most (both tribes' walkers). */
const BLOB_CAP = 2 * MAX_WALKERS;
/** The smallest shadow map the Governor steps down to before turning shadows off. */
const SHADOW_MIN = 512;
/** A walker's contact shadow: a rounded patch of dark macro voxels, meshed as micro voxels. */
function blobGeometry() {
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
const EMPTY = new THREE.BufferGeometry();

const UP = new THREE.Vector3(0, 1, 0);
/** Impact rings: seconds one takes to sweep out and fade, how many at once, and their tiles' cap. */
const RING_S = 0.7,
    RING_MAX = 4,
    RING_CAP = RING_MAX * 8 * 4;
/** Cast preview: the widest reach drawn (cells round the cursor), and its tiles' opacity. */
const PREVIEW_R = 4,
    PREVIEW_A = 0.28;
/** The cast preview's tiles: one thin macro-voxel tile per cell, meshed as micro voxels, tinted like the cursor. */
function previewMesh(cap = (2 * PREVIEW_R + 1) ** 2) {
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

/** Wildlife: animals per world, cells they roam per trot, and their speed (cells a second). */
const WILD_N = 8,
    WILD_ROAM = 3,
    WILD_SPEED = 1.1;
/** Scaffolding: seconds it stands round a settlement that grew, and how many at once. */
const SCAFFOLD_S = 3,
    SCAFFOLD_CAP = 24;
/** Cloud shadows' darkening of the land in full daylight (render/terrain.ts TERRAIN_CLOUD). */
const CLOUD_SHADE = 0.35;
/** Lava light's strength from below (ember worlds), before the flicker and the night boost. */
const LAVA_I = 0.55;
/** A year: four seasons over SEASON_DAYS days (meadows only), as tints on swaying plants. */
const SEASON_DAYS = 4;
const SEASON_TINTS: [number, number, number][] = [
    [1, 1, 1], // spring
    [1.04, 1, 0.82], // summer: drier
    [1.3, 0.82, 0.5], // autumn: russet
    [0.92, 0.96, 1.04], // winter: frosted
];
function seasonTint(time: number, out: THREE.Color) {
    const y = ((time / (DAY_S * SEASON_DAYS)) % 1) * SEASON_TINTS.length;
    const a = SEASON_TINTS[Math.floor(y)],
        b = SEASON_TINTS[(Math.floor(y) + 1) % SEASON_TINTS.length];
    // Each season holds, then turns quickly into the next.
    const t = THREE.MathUtils.smoothstep(y % 1, 0.75, 1);
    out.setRGB(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}

/** Fog banks: a cell-wide macro-voxel column FOG_H voxels tall, scaled FOG_LOW .. FOG_LOW + FOG_VARY per cell. */
const FOG_H = 16,
    FOG_LOW = 0.9,
    FOG_VARY = 0.2;
/** Cells over which the fog thickens from FOG_NEAR opacity (beside explored land) to opaque. */
const FOG_FADE = 5,
    FOG_NEAR = 0.25;
/** The fog's material: lit like the land (so it follows the day), each instance's opacity from aFog. */
const FOG_MATERIAL = new THREE.MeshStandardMaterial({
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
function fogTile() {
    return (fogGeo ??= faceGeometry(voxelFaces([[0, 0, 0, 12, FOG_H, 12, CLOUD]]).solid, BV).translate(
        -6 * BV,
        0,
        -6 * BV
    ));
}

let iceGeo: THREE.BufferGeometry | null = null;
/** A cell of sea ice: one thin macro-voxel slab, meshed as micro voxels with their own jitter. */
function iceTile() {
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
function overlayMesh() {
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
function cursorGeometry() {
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
function skyTexture([top, horizon]: [number, number]) {
    const c = document.createElement("canvas");
    c.width = 2;
    c.height = 256;
    const x = c.getContext("2d")!;
    const gr = x.createLinearGradient(0, 0, 0, 256);
    const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
    gr.addColorStop(0, hex(top));
    gr.addColorStop(0.7, hex(horizon));
    gr.addColorStop(1, hex(horizon));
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
const WATER_CELLS = 8;
function waterTexture(lava: boolean) {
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
