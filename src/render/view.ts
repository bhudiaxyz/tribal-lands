/**
 * View — the three.js scene: the floating voxel island, its water, decor and wildlife, the cursor
 * and the god's hand, composed with the view's parts below. Reads the Game, never writes it.
 *
 * Purpose
 *   Draws a Game every frame as a diorama: a terraced micro-voxel island hanging in the sky over
 *   a drifting cloud sea (voxel-planet's clouds), seen by an orbiting camera that sways gently
 *   so the land always feels three-dimensional.
 *
 * Operations
 *   - new View(host, tier): renderer (ACES, sRGB), composer (RenderPass → UnrealBloomPass →
 *     diorama → OutputPass on a HalfFloat multisampled target, after mayhem-miner), shadows on
 *     capable tiers, micro-voxel chips (fx/effects.ts), clouds and birds (fx/, from voxel-planet).
 *   - sync(game, dt, cursor, cursorOk, attract): builds the world on a new Game; rebuilds only
 *     dirty terrain chunks and the decor instances when World.version changes; syncs every part;
 *     places the cursor (a glowing voxel rim) and the hand above it; moves the camera; renders.
 *   - cam: the god's-eye camera (render/camera.ts); input, the tutorial and main.ts drive it.
 *   - daylight: the day and night cycle (render/daylight.ts; its onThunder for main.ts).
 *   - pick(clientX, clientY): the cell under a screen point (raycast on the terrain), or -1;
 *     screenOf(i, out): a cell's ground on screen (the tutorial's marker).
 *   - burst(x, y, color, n) and fx (render/fx.ts): particles on game events; terrain changes make
 *     their own digging, rubble and splash particles, and farms their pollen.
 *   - strike() / setFist(on): the hand-of-god cursor slams down on a cast, clenches while sculpting.
 *   - setOverlay(colors), castArea(r), impact(x, y, r, colour): render/tiles.ts; scaffold(x, y):
 *     render/settlements.ts; fall(id): render/walkers.ts; quakeAt / hotAt: the terrain shader.
 *   - settling: particles, rings, falling models or a flash still playing (main.ts runs the loop
 *     on after a world ends until they finish).
 *   - warmup(), degrade() (Governor: resolution, diorama, bloom, lighter then no shadows), resize();
 *     programs compile in the background (compile(): frames skip, never stall).
 *
 * Highlights
 *   - Its parts: render/camera.ts, render/daylight.ts (lights, sky, lightning), render/settlements.ts
 *     (buildings, torches, smoke, banners, Wonders, sites, totems, scaffolding), render/walkers.ts
 *     (models, falls, contact shadows), render/tiles.ts (overlay, cast preview, impact rings, ice,
 *     fog of war), render/territory.ts (borders, worn paths), render/surfaces.ts (materials,
 *     textures, tiles, passes).
 *   - Weather drops per biome (WEATHER, fx/weather.ts) and waterfalls off the island's edge
 *     (layFalls); trees and undergrowth sway (render/voxel.ts SWAY); with tier extras, night motes
 *     and footfall puffs.
 *   - Shadows fit to the view (fitShadow): zoomed in, the sun's shadow box shrinks to the ground
 *     on screen, so the same map draws sharper shadows.
 *   - A new world (build) clears everything the last one left playing: particles, rings, shake,
 *     quakes, craters, the flash, the follow cam. pick and screenOf read the canvas box cached on
 *     resize.
 *   - Cell (x, y) → world (x - N/2 + 0.5, h * STEP, y - N/2 + 0.5).
 *   - Lava seas (ember biome) are HDR, so they bloom; so do windows, the totem's sun and champions.
 *   - Water and lava are textured on the terrain's micro grid (one texel per micro voxel, a shade
 *     per cell) and drift in whole micro-voxel steps.
 *
 * See also: the parts above, render/voxel.ts, render/terrain.ts, render/buildings.ts,
 * render/nature.ts, render/characters.ts, fx/; CONTRIBUTING.md "8. Rendering".
 */
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import type { Game } from "../core/game";
import { WEATHER, PLAYER } from "../core/rules";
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
    xOf,
    yOf,
    cellAt,
} from "../core/world";
import { createBirds } from "../fx/birds";
import { createClouds } from "../fx/clouds";
import { createFalls, createWeather } from "../fx/weather";
import { Effects } from "../fx/effects";
import { GLOW, MICRO, SOLID, SWAY, SWAY_GLOW, SWAY_UNIFORMS, voxelHash } from "./voxel";
import { handGeo } from "./buildings";
import { foodGeos } from "./food";
import { WorldFx } from "./fx";
import { natureGeos, wildlifeGeo } from "./nature";
import {
    CHUNKS,
    cellX,
    cellZ,
    H0,
    dirtyChunks,
    NO_EVENT,
    fitTerrain,
    snapshot,
    STEP,
    terrainChunk,
    terrainMaterial,
    TERRAIN_HOT,
    TERRAIN_NOW,
    TERRAIN_QUAKES,
    undersideGeometry,
    type Snapshot,
} from "./terrain";
import type { TierSettings } from "./tier";
import {
    instanced,
    GRADE,
    DIORAMA,
    layShore,
    shoreWater,
    cursorGeometry,
    skyTexture,
    WATER_CELLS,
    waterTexture,
    SEA_TOP,
} from "./surfaces";
import { Territory } from "./territory";
import { Daylight } from "./daylight";
import { Walkers } from "./walkers";
import { Tiles } from "./tiles";
import { GodCamera } from "./camera";
import { Settlements } from "./settlements";
import { REDUCED_MOTION } from "../player/device";
import { EMBER, GREYSTONE, GLOW_GOLD, REFUSE, SNOW, WHITE } from "../core/colors";

const BLOOM_STRENGTH = 0.5;
/**
 * Per-instance colour shift on trees and undergrowth (layDecor), so a wood of one species isn't
 * one green: brightness ±TINT_BRIGHT / 2, and warmer (yellower) or cooler by up to TINT_WARM / 2.
 */
const TINT_BRIGHT = 0.18,
    TINT_WARM = 0.2;

const RAIN = 0x9ab4d0;
const DECO_CAP = MAX_N * MAX_N;

/** The smallest shadow map the Governor steps down to before turning shadows off. */
const SHADOW_MIN = 512;
/**
 * The sun's shadow box: half its edge round the whole island (world units); the slack added round
 * the ground in view for hills above the target's height; the step it grows and shrinks in.
 */
const SHADOW_R = 36,
    SHADOW_PAD = 3,
    SHADOW_STEP = 2;
/** The screen's corners in normalised device coordinates (fitShadow). */
const CORNERS = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
];
const UP = new THREE.Vector3(0, 1, 0);
/** Wildlife: animals per world, cells they roam per trot, and their speed (cells a second). */
const WILD_N = 8,
    WILD_ROAM = 3,
    WILD_SPEED = 1.1;

export class View {
    readonly renderer: THREE.WebGLRenderer;
    private scene = new THREE.Scene();
    /** The god's-eye camera (render/camera.ts): input and the tutorial drive it. */
    readonly cam: GodCamera;
    private camera: THREE.PerspectiveCamera;
    private composer: EffectComposer;
    private bloom?: UnrealBloomPass;
    /** Walkers' models and contact shadows (render/walkers.ts). */
    private walkers: Walkers;
    /** The miniature look (tier diorama): tilt-shift and the land's colour grade. */
    private diorama?: ShaderPass;
    private effects: Effects;
    /** Particle presets over the pool (render/fx.ts): main.ts plays them on game events. */
    readonly fx: WorldFx;
    private clouds: ReturnType<typeof createClouds>;
    private birds: ReturnType<typeof createBirds>;
    /** The day and night cycle: lights, sky, lightning, the torches' flame (render/daylight.ts). */
    readonly daylight: Daylight;
    private terrainMat: THREE.MeshStandardMaterial;
    /** Borders round each tribe's land, and worn paths (tier extras). */
    private territory: Territory;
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
    /** Buildings, torches, banners, Wonders, sites, totems, scaffolding (render/settlements.ts). */
    private settlements: Settlements;
    /** The hand-of-god cursor: open and clenched meshes, its eased height and its strike timer. */
    private hand = new THREE.Group();
    private handOpen = new THREE.Group();
    private handFist = new THREE.Group();
    private handY = 0;
    private handHit = 0;
    private fist = false;
    /** Overlay, cast preview, impact rings, ice and fog of war (render/tiles.ts). */
    private tiles: Tiles;
    /** Wildlife (render/nature.ts WILDLIFE): a few animals wandering the land, scenery only. */
    private wild: THREE.InstancedMesh[] = [];
    private animals: { x: number; y: number; tx: number; ty: number; wait: number; yaw: number; hop: number }[] = [];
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
    /** The sun's axes (fitShadow). */
    private lx = new THREE.Vector3();
    private ly = new THREE.Vector3();
    private lz = new THREE.Vector3();
    private s = new THREE.Vector3(1, 1, 1);
    private ray = new THREE.Raycaster();
    private wind = SWAY_UNIFORMS.uWind.value;
    private weather: ReturnType<typeof createWeather>;
    private falls: ReturnType<typeof createFalls>;
    private fallsKey = "";
    private origin = new THREE.Vector3(0, 0.001, 0);
    /** The view's clock (seconds of frames shown): flickers, drifts and shader time. */
    private camT = 0;
    /** The canvas's box on the page, read on resize (pick and screenOf run every frame). */
    private rect = new DOMRect();
    onContextLost = () => {};

    constructor(
        host: HTMLElement,
        private ts: TierSettings
    ) {
        this.cam = new GodCamera((id) => this.walkers.group(id));
        this.camera = this.cam.camera;
        this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
        // Reading shader logs after every compile blocks on the driver (no parallel compile): dev only.
        this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
        this.terrainMat = terrainMaterial(ts.extras > 0);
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

        this.clouds = createClouds(this.scene, ts.clouds, 7, 0.24, -30);
        this.daylight = new Daylight(this.scene, this.clouds, ts.extras);
        const sun = this.daylight.sun;
        if (ts.shadowMap) {
            sun.castShadow = true;
            sun.shadow.mapSize.set(ts.shadowMap, ts.shadowMap);
            const c = sun.shadow.camera;
            c.left = c.bottom = -SHADOW_R;
            c.right = c.top = SHADOW_R;
            c.near = 5;
            c.far = 110;
            sun.shadow.bias = -0.0006;
            sun.shadow.normalBias = 0.03;
            if (ts.softShadows) sun.shadow.radius = 2;
        }
        this.tiles = new Tiles(this.scene);
        this.scene.add(this.land);
        this.scene.fog = new THREE.Fog(WHITE, 80, 190);
        this.effects = new Effects(this.scene, ts.particles);
        this.fx = new WorldFx(this.effects);
        this.territory = new Territory(this.scene, ts.extras > 0);
        this.birds = createBirds(this.scene, ts.birds, 3, 0.13);
        this.weather = createWeather(this.scene, ts.weather);
        this.falls = createFalls(this.scene, ts.falls);
        if (REDUCED_MOTION) SWAY_UNIFORMS.uSway.value = 0;
        this.settlements = new Settlements(this.scene, this.daylight.torchFlame, this.fx);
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
        this.walkers = new Walkers(this.scene, !ts.shadowMap);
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
        this.rect = this.renderer.domElement.getBoundingClientRect();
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
            const sh = this.daylight.sun.shadow;
            if (sh.mapSize.x > SHADOW_MIN) {
                sh.mapSize.multiplyScalar(0.5);
                sh.map?.dispose();
                sh.map = null;
                this.shadowEvery = Math.max(2, this.shadowEvery);
                this.renderer.shadowMap.autoUpdate = false;
                return step(`shadows ${sh.mapSize.x}px`);
            }
            // Off recompiles every lit material: in the background, so the page doesn't freeze.
            this.renderer.shadowMap.enabled = this.daylight.sun.castShadow = false;
            this.walkers.showBlobs();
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
        if (!this.lost) this.render();
        this.effects.clear();
    }

    /** Particles, rings or falling models still playing out: the frame loop runs until they finish. */
    get settling() {
        return this.effects.busy || this.tiles.busy || this.walkers.busy || this.daylight.flashing;
    }
    /** Mark a walker as fallen (die / drown / sink), so its model topples instead of shrinking. */
    fall(id: number) {
        this.walkers.fall(id);
    }

    // ---- Picking -------------------------------------------------------------------------------

    pick(clientX: number, clientY: number): number {
        const r = this.rect;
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
        const x = xOf(i),
            y = yOf(i);
        this.v.set(cellX(x), this.cam.groundAt(cellX(x), cellZ(y)), cellZ(y)).project(this.camera);
        if (this.v.z > 1 || Math.abs(this.v.x) > 1 || Math.abs(this.v.y) > 1) return false;
        const r = this.rect;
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
            if (o instanceof THREE.InstancedMesh) o.dispose();
            else if (o instanceof THREE.Mesh) o.geometry.dispose();
        }
        if (this.water) (this.water.material as THREE.Material).dispose();
        (this.scene.background as THREE.Texture | null)?.dispose();
        this.walkers.clear();
        // Nothing from the last world plays on: particles, rings, shake, quakes, craters, flashes.
        this.effects.clear();
        this.cam.setWorld(w);
        for (const q of TERRAIN_QUAKES.value) q.z = NO_EVENT;
        TERRAIN_HOT.value.z = NO_EVENT;
        this.fx.setWorld(w, p);
        this.territory.build(p);

        this.scene.background = skyTexture(p.sky);
        this.daylight.setWorld(w, p);
        this.diorama?.uniforms.uGrade.value.set(...GRADE[w.biome]);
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
                      this.shore,
                      this.ts.extras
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

        this.tiles.build(this.land);
        const wg = wildlifeGeo(w.biome);
        this.wild = [new THREE.InstancedMesh(wg.solid, SOLID, WILD_N)];
        if (wg.glow) this.wild.push(new THREE.InstancedMesh(wg.glow, GLOW, WILD_N));
        for (const m of this.wild) ((m.castShadow = true), (m.frustumCulled = false), this.land.add(m));
        this.animals = [];
        for (let k = 0; k < WILD_N * 8 && this.animals.length < WILD_N; k++) {
            const x = 1 + Math.random() * (N - 2),
                y = 1 + Math.random() * (N - 2);
            if (w.h[cellAt(x, y)] > w.sea)
                this.animals.push({ x, y, tx: x, ty: y, wait: Math.random() * 4, yaw: Math.random() * 6.3, hop: 0 });
        }

        this.settlements.build(w, this.land);

        this.snap = snapshot(w);
        this.seenVersion = w.version;
        this.layDecor();
        this.placeWater(0);
        this.layFalls();
        const s = w.starts[PLAYER];
        this.cam.focus(xOf(s), yOf(s));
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
            const x = xOf(i),
                y = yOf(i);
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
        this.tiles.terrainChanged();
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

    // ---- Frame ---------------------------------------------------------------------------------

    sync(g: Game, dt: number, cursor: number, cursorOk: boolean, attract: boolean) {
        if (g !== this.game) this.build(g);
        const w = g.world;
        if (w.version !== this.seenVersion) this.refreshTerrain();
        const t = g.time;
        // After a world ends the view runs on so particles finish, but nothing new starts.
        const live = g.phase === "play";
        this.placeWater(this.camT);

        this.settlements.sync(g, dt, live);
        this.syncWildlife(g, dt);

        this.walkers.sync(g, dt, t);

        this.tiles.sync(g, dt, attract ? -1 : cursor, cursorOk, this.camT);

        // Cursor over the hovered cell, and the god's hand above it.
        this.cursor.visible = cursor >= 0 && !attract;
        this.hand.visible = this.cursor.visible;
        if (this.cursor.visible) {
            const x = xOf(cursor),
                y = yOf(cursor);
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
            this.hand.rotation.y = this.cam.yaw + 0.4;
            this.handOpen.visible = !(this.fist || this.handHit > 0.3);
            this.handFist.visible = !this.handOpen.visible;
        }

        if (!attract && live) this.fx.ambient(g, dt);
        const lit = this.daylight.update(g, live ? dt : 0, this.camT, this.camera.position);
        this.weather.update(this.camT, this.cam.target, g.weather, lit, this.wind);
        this.settlements.torchesLit(this.daylight.night > 0.02);
        this.territory.update(g, dt, lit);
        if (this.ts.extras > 0 && !attract && live) {
            this.fx.motes(dt, this.daylight.night, this.cam.target.x + H0, this.cam.target.z + H0);
            this.fx.steps(g, dt, this.cam.target.x + H0, this.cam.target.z + H0);
        }
        this.effects.light = lit;
        this.falls.update(this.camT, lit);
        SWAY_UNIFORMS.uTime.value = TERRAIN_NOW.value = this.camT;
        this.effects.update(dt);
        this.clouds.update(dt, this.origin, this.wind);
        this.camT += dt;
        this.cam.update(dt, this.camT, attract);
        this.fitShadow();
        this.v.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
        this.birds.update(dt, this.origin, this.v, w.biome === "ember" ? 1 : 0);
        if (this.lost || this.compiling) return;
        this.render();
    }

    /**
     * Draw a frame, the shadow map on its cadence (shadowEvery). Also whenever the map is missing
     * (the first frame, or the Governor just freed it): lit materials would sample a non-depth
     * texture through their shadow sampler (GL_INVALID_OPERATION, sampler type mismatch).
     */
    private render() {
        const sm = this.renderer.shadowMap;
        if (sm.enabled && !sm.autoUpdate)
            sm.needsUpdate = !this.daylight.sun.shadow.map || this.shadowFrame++ % this.shadowEvery === 0;
        this.composer.render();
    }

    /**
     * Fit the sun's shadow box to the ground in view, so zoomed in the same map is spread over
     * less land and shadows sharpen; zoomed out (or a corner over the horizon) it covers the whole
     * island as before. The box's centre snaps to whole shadow texels in the light's own axes, so
     * edges don't crawl as the camera pans. The day cycle sets the sun's position every frame;
     * this moves it with the box.
     */
    private fitShadow() {
        const sun = this.daylight.sun;
        if (!sun.castShadow || !this.world) return;
        const cp = this.camera.position,
            tg = this.cam.target;
        const ty = this.cam.groundAt(tg.x, tg.z);
        let r = 0;
        for (const [sx, sy] of CORNERS) {
            const d = this.v.set(sx, sy, 0.5).unproject(this.camera).sub(cp);
            if (d.y > -1e-3) {
                r = SHADOW_R;
                break;
            }
            const k = (ty - cp.y) / d.y;
            r = Math.max(r, Math.hypot(cp.x + d.x * k - tg.x, cp.z + d.z * k - tg.z));
        }
        r = Math.min(SHADOW_R, Math.ceil((r + SHADOW_PAD) / SHADOW_STEP) * SHADOW_STEP);
        const c = sun.shadow.camera;
        if (c.right !== r) {
            c.left = c.bottom = -r;
            c.right = c.top = r;
            c.updateProjectionMatrix();
        }
        if (r >= SHADOW_R) return void sun.target.position.set(0, 0, 0);
        // The light's axes (as its camera's lookAt builds them), and the target snapped along them.
        const texel = (2 * r) / sun.shadow.mapSize.x;
        const z = this.lz.copy(sun.position).normalize();
        const x = this.lx.crossVectors(UP, z).normalize();
        const y = this.ly.crossVectors(z, x);
        const snap = (axis: THREE.Vector3) => {
            const a = tg.dot(axis);
            return Math.round(a / texel) * texel - a;
        };
        const o = this.v.copy(tg).addScaledVector(x, snap(x)).addScaledVector(y, snap(y));
        sun.target.position.copy(o);
        sun.position.add(o);
    }

    // ---- Hand ----------------------------------------------------------------------

    /** The hand strikes the ground (a cast). */
    strike() {
        this.handHit = 1;
    }
    /** Clench the hand (while sculpting with a swipe). */
    setFist(on: boolean) {
        this.fist = on;
    }

    /** Animals graze, then trot to a nearby land cell; they sit on the ground and hop as they go. */
    private syncWildlife(g: Game, dt: number) {
        const w = g.world;
        const land = (x: number, y: number) => x >= 1 && y >= 1 && x < N - 1 && y < N - 1 && w.h[cellAt(x, y)] > w.sea;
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
            const i = cellAt(a.x, a.y);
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
        this.tiles.impact(x, y, r, color);
    }
    /** The selected power's reach round the cursor, in cells (ui/hud.ts castRadius); ≤ 0 shows none. */
    castArea(r: number) {
        this.tiles.castArea(r);
    }
    /** Planning overlay: an RGB triple per cell (negative red = no tile), or null to hide it. */
    setOverlay(colors: Float32Array | null) {
        this.tiles.setOverlay(colors);
    }

    /** A settlement grew a level: scaffolding goes up round it for a moment. */
    scaffold(x: number, y: number) {
        this.settlements.scaffold(x, y);
    }
}
