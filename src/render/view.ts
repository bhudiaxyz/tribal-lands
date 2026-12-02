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
 *   - warmup(), degrade() (Governor), resize().
 *
 * Highlights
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
import type { Game } from "../core/game";
import { ALIGN_ON, HERO, WONDER_GOAL, type Walker, PLAYER } from "../core/rules";
import { BIOME_PALETTES, type BiomePalette } from "../core/palette";
import { DECO_FLORA, DECO_FOOD, DECO_ROCK, DECO_TREE, idx, N, type World } from "../core/world";
import { createBirds } from "../fx/birds";
import { createClouds } from "../fx/clouds";
import { Effects } from "../fx/effects";
import { SHAMAN, walkerModel, type Character } from "./characters";
import { BV, faceGeometry, GLOW, SOLID, voxelFaces, voxelHash, type Box, type Geo } from "./voxel";
import { bannerGeo, buildingGeo, buildingModel, handGeo, totemGeo, WONDER_STAGES, wonderGeo } from "./buildings";
import { foodGeos } from "./food";
import { WorldFx } from "./fx";
import { natureGeos } from "./nature";
import {
    CHUNKS,
    MICRO,
    cellX,
    cellZ,
    H0,
    dirtyChunks,
    snapshot,
    STEP,
    terrainChunk,
    undersideGeometry,
    type Snapshot,
} from "./terrain";
import type { TierSettings } from "./tier";
import { CLOUD, GLOW_GOLD, WHITE } from "../core/colors";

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
const DECO_CAP = N * N;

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
    private effects: Effects;
    /** Particle presets over the pool (render/fx.ts): main.ts plays them on game events. */
    readonly fx: WorldFx;
    private clouds: ReturnType<typeof createClouds>;
    private birds: ReturnType<typeof createBirds>;
    private hemi = new THREE.HemisphereLight(WHITE, 0x404040, 1.4);
    private sun = new THREE.DirectionalLight(WHITE, 2.4);
    private terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    private world: World | null = null;
    private game: Game | null = null;
    private pal!: BiomePalette;
    private snap!: Snapshot;
    private seenVersion = -1;
    private land = new THREE.Group();
    private chunks: THREE.Mesh[] = [];
    private water!: THREE.Mesh;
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
    private m4 = new THREE.Matrix4();
    private c = new THREE.Color();
    private q = new THREE.Quaternion();
    private v = new THREE.Vector3();
    private s = new THREE.Vector3(1, 1, 1);
    private ray = new THREE.Raycaster();
    private wind = new THREE.Vector2(1, 0.3).normalize();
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
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.05;
        this.renderer.shadowMap.enabled = ts.shadowMap > 0;
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
        host.append(this.renderer.domElement);
        const el = this.renderer.domElement;
        el.addEventListener("webglcontextlost", (e) => {
            e.preventDefault();
            this.lost = true;
            this.onContextLost();
        });
        el.addEventListener("webglcontextrestored", () => (this.lost = false));

        this.sun.position.set(-22, 40, 16);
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
        this.scene.add(this.hemi, this.sun, this.sun.target, this.land);
        this.scene.fog = new THREE.Fog(WHITE, 80, 190);
        this.effects = new Effects(this.scene, ts.particles);
        this.fx = new WorldFx(this.effects);
        this.clouds = createClouds(this.scene, ts.clouds, 7, 0.24, -30);
        this.birds = createBirds(this.scene, ts.birds, 3, 0.13);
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
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
    }

    /** Governor step: resolution first, then bloom, then shadows. */
    degrade(): boolean {
        const step = (what: string) => (console.info(`[tribal-lands] smoother frames: ${what}`), true);
        if (this.renderer.getPixelRatio() > 1.01) {
            this.dprScale *= 0.8;
            this.resize();
            return step(`resolution ×${this.renderer.getPixelRatio().toFixed(2)}`);
        }
        if (this.bloom?.enabled) return ((this.bloom.enabled = false), step("bloom off"));
        if (this.renderer.shadowMap.enabled) {
            this.renderer.shadowMap.enabled = this.sun.castShadow = false;
            this.scene.traverse((o) => {
                const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
                if (m) for (const mm of Array.isArray(m) ? m : [m]) mm.needsUpdate = true;
            });
            return step("shadows off");
        }
        return false;
    }

    async warmup() {
        this.effects.burst(new THREE.Vector3(0, -50, 0), new THREE.Color(0, 0, 0), { n: 4 });
        await this.renderer.compileAsync(this.scene, this.camera);
        this.composer.render();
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
            new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1),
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
        (this.scene.fog as THREE.Fog).color.setHex(p.sky[1]);
        this.hemi.color.setHex(p.hemiSky);
        this.hemi.groundColor.setHex(p.hemiGround);
        this.sun.color.setHex(p.sun);
        this.clouds.setColors(
            new THREE.Color(w.biome === "ember" ? 0x8a5a5a : CLOUD),
            new THREE.Color(w.biome === "ember" ? 0x3a1a20 : 0xb3a6c4),
            0.9
        );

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
                : new THREE.MeshStandardMaterial({
                      color: p.sea,
                      map: this.waterTex,
                      transparent: true,
                      opacity: 0.78,
                      roughness: 0.25,
                      metalness: 0.1,
                  })
        );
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
            const ms = instanced(geo, DECO_CAP);
            // Trees and undergrowth take a colour shift per instance (TINT_*).
            const rocksFrom = nat.trees.length,
                floraFrom = rocksFrom + nat.rocks.length;
            const plant = k < rocksFrom || (k >= floraFrom && k < floraFrom + nat.flora.length);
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
        const s = w.starts[PLAYER];
        this.focus(s % N, (s / N) | 0);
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
        const top = (w.sea + 0.62) * STEP + Math.sin(t * 1.3) * 0.015;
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
        for (const c of dirtyChunks(this.snap, w)) {
            const m = this.chunks[c];
            m.geometry.dispose();
            m.geometry = terrainChunk(w, this.pal, c % CHUNKS, Math.floor(c / CHUNKS));
        }
        this.snap = snapshot(w);
        this.seenVersion = w.version;
        this.layDecor();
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

        // Cursor over the hovered cell, and the god's hand above it.
        this.cursor.visible = cursor >= 0 && !attract;
        this.hand.visible = this.cursor.visible;
        if (this.cursor.visible) {
            const x = cursor % N,
                y = (cursor / N) | 0;
            const top = Math.max(w.h[cursor], w.sea) * STEP;
            this.cursor.position.set(cellX(x), top + 0.01, cellZ(y));
            this.cursor.material.color
                .setHex(cursorOk ? GLOW_GOLD : 0xff5040)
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

        if (!attract) this.fx.ambient(g, dt);
        this.effects.update(dt);
        this.clouds.update(dt, this.origin, this.wind);
        this.placeCamera(dt, attract);
        this.v.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
        this.birds.update(dt, this.origin, this.v, w.biome === "ember" ? 1 : 0);
        if (!this.lost) this.composer.render();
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

function instanced(g: Geo, cap: number) {
    const out: THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material>[] = [
        new THREE.InstancedMesh(g.solid, SOLID, cap),
    ];
    if (g.glow) out.push(new THREE.InstancedMesh(g.glow, GLOW, cap));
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
