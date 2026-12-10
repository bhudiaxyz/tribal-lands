/**
 * Settlements — everything the tribes build, as the view draws it: buildings (instanced per model,
 * tribe and era), a torch at each, chimney smoke, war banners, Wonders by construction stage, holy
 * sites in their holder's colour, totems with their dancing shamans, and scaffolding round a
 * settlement that just grew.
 *
 * Purpose
 *   Keeps the per-building instancing and the props that follow the tribes out of the view, which
 *   only hands over the game each frame.
 *
 * Operations
 *   - new Settlements(scene, torchFlame, fx): the torches (kept across worlds; their flame is the
 *     day cycle's, render/daylight.ts) and the scaffolding mesh.
 *   - build(world, land): a new world's banners, Wonders, sites and totems (in the view's land
 *     group, freed with it); then every building model is meshed in idle time (warm()).
 *   - sync(game, dt, live): poses all of it; live (the world is in play) lets chimneys smoke.
 *   - scaffold(x, y): a settlement grew a level; torchesLit(on): the day cycle's dusk.
 *
 * Highlights
 *   - Building meshes are created the first time a model / tribe / era appears and never frustum
 *     culled (they change every frame, so bounds would need recomputing).
 *   - warm() meshes BUILDING_MODELS × both tribes × ERAS a few at a time (WARM_MS, with
 *     requestIdleCallback where there is one), so growth or a new era never stalls a frame; a
 *     newer world stops an older warm-up.
 *
 * See also: render/view.ts (owner), render/buildings.ts (the models), render/fx.ts (chimney);
 * CONTRIBUTING.md "8. Rendering", "10. Characters and buildings".
 */
import * as THREE from "three";
import type { Game } from "../core/game";
import { ALIGN_ON, ERAS, WONDER_GOAL } from "../core/rules";
import { N, type World } from "../core/world";
import { SHAMAN, walkerModel, type Character } from "./characters";
import {
    bannerGeo,
    BUILDING_MODELS,
    buildingGeo,
    buildingModel,
    scaffoldGeo,
    siteGeo,
    SMOKE_AT,
    TORCH_AT,
    torchGeo,
    totemGeo,
    WONDER_STAGES,
    wonderGeo,
} from "./buildings";
import type { WorldFx } from "./fx";
import { EMPTY, instanced, propGroup } from "./surfaces";
import { cellX, cellZ, STEP } from "./terrain";
import { BV, GLOW, SOLID, voxelHash } from "./voxel";

/** Instances per building kind (model × tribe × era). */
const BUILD_CAP = 220;
/** Torches: at most this many (one per building). */
const TORCH_CAP = 800;
/** Wisps of smoke per second from each smoking building (SMOKE_AT). */
const SMOKE_RATE = 0.45;
/** Scaffolding: seconds it stands round a settlement that grew, and how many at once. */
const SCAFFOLD_S = 3,
    SCAFFOLD_CAP = 24;
/** Seconds of idle time given to each building warm-up step, and the longest it waits for idle. */
const WARM_MS = 4,
    WARM_WAIT_MS = 2000;

export class Settlements {
    private fx: WorldFx;
    private land: THREE.Group | null = null;
    /**
     * Building meshes per "model/tribe/era" (solid, then glow if any), created the first time a
     * building needs them, and this frame's instance counts.
     */
    private meshes = new Map<string, THREE.InstancedMesh[]>();
    private counts = new Map<string, number>();
    private torches: THREE.InstancedMesh[];
    /** Per tribe: the war banner, the wonder (and its shown stage), the totem's shown mood. */
    private banners: THREE.Group[] = [];
    private wonders: { group: THREE.Group; stage: number }[] = [];
    private moods = [-1, -1];
    /** Holy sites' standing stones (siteGeo), one per world.sites. */
    private sites: { mesh: THREE.Group; owner: number }[] = [];
    private totems: { mesh: THREE.Group; shaman: Character }[] = [];
    /** Scaffolding round settlements that just grew a level (scaffold()): cell and seconds left. */
    private scaffolds = new THREE.InstancedMesh(scaffoldGeo().solid, SOLID, SCAFFOLD_CAP);
    private building: { i: number; t: number }[] = [];
    /** Bumped on every new world, so an older world's idle warm-up stops (warm). */
    private warmGen = 0;
    private m4 = new THREE.Matrix4();
    private q = new THREE.Quaternion();
    private v = new THREE.Vector3();
    private v2 = new THREE.Vector3();
    private s = new THREE.Vector3(1, 1, 1);
    private up = new THREE.Vector3(0, 1, 0);

    constructor(scene: THREE.Scene, torchFlame: THREE.Material, fx: WorldFx) {
        this.fx = fx;
        this.scaffolds.count = 0;
        this.scaffolds.castShadow = true;
        this.scaffolds.frustumCulled = false;
        const tg = torchGeo();
        this.torches = [
            new THREE.InstancedMesh(tg.solid, SOLID, TORCH_CAP),
            new THREE.InstancedMesh(tg.glow!, torchFlame, TORCH_CAP),
        ];
        for (const m of this.torches) ((m.count = 0), (m.frustumCulled = false), scene.add(m));
        this.torches[0].castShadow = true;
    }

    torchesLit(on: boolean) {
        this.torches[1].visible = on;
    }

    build(w: World, land: THREE.Group) {
        this.land = land;
        // Buildings are instanced per model, tribe and era as they first appear (see sync).
        this.meshes.clear();
        this.moods = [-1, -1];
        this.banners = [0, 1].map((t) => {
            const grp = propGroup(bannerGeo(t));
            grp.visible = false;
            land.add(grp);
            return grp;
        });
        this.wonders = [0, 1].map(() => {
            const group = new THREE.Group();
            group.visible = false;
            land.add(group);
            return { group, stage: -1 };
        });
        land.add(this.scaffolds);
        this.building = [];
        // Holy sites: one mesh pair each, its geometry swapped when the holder changes.
        this.sites = w.sites.map(() => {
            const mesh = new THREE.Group();
            mesh.add(new THREE.Mesh(undefined, SOLID), new THREE.Mesh(undefined, GLOW));
            mesh.children[0].castShadow = true;
            land.add(mesh);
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
            land.add(mesh);
            return { mesh, shaman };
        });
        this.warm();
    }

    /** A settlement grew a level: scaffolding goes up round it for a moment. */
    scaffold(x: number, y: number) {
        const i = Math.floor(x) + Math.floor(y) * N;
        const s = this.building.find((b) => b.i === i);
        if (s) s.t = SCAFFOLD_S;
        else if (this.building.length < SCAFFOLD_CAP) this.building.push({ i, t: SCAFFOLD_S });
    }

    sync(g: Game, dt: number, live: boolean) {
        this.syncBuildings(g, dt, live);
        this.syncProps(g, dt);
        this.syncScaffolds(g, dt);
    }

    /** Buildings, in their tribe's current era, with a torch each and smoke from their chimneys. */
    private syncBuildings(g: Game, dt: number, live: boolean) {
        const w = g.world;
        const counts = this.counts;
        for (const k of counts.keys()) counts.set(k, 0);
        this.s.set(1, 1, 1);
        let torches = 0;
        for (const b of g.buildings) {
            const model = buildingModel(b),
                era = g.tribes[b.tribe].era;
            const k = `${model}/${b.tribe}/${era}`;
            let ms = this.meshes.get(k);
            if (!ms) {
                ms = instanced(buildingGeo(model, b.tribe, era), BUILD_CAP);
                for (const m of ms) ((m.frustumCulled = false), this.land!.add(m));
                this.meshes.set(k, ms);
            }
            const n = counts.get(k) ?? 0;
            if (n >= BUILD_CAP) continue;
            counts.set(k, n + 1);
            this.q.setFromAxisAngle(this.up, Math.floor(voxelHash(b.x, 9, b.y) * 4) * (Math.PI / 2));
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
            if (smoke && live && Math.random() < dt * SMOKE_RATE) {
                this.v.set((smoke[0] - 6) * BV, smoke[1] * BV, (smoke[2] - 6) * BV).applyQuaternion(this.q);
                this.fx.chimney(this.v.add(this.v2.set(x0, y0, z0)));
            }
        }
        for (const m of this.torches) {
            m.count = torches;
            m.instanceMatrix.needsUpdate = true;
        }
        for (const [k, ms] of this.meshes)
            for (const m of ms) {
                m.count = counts.get(k) ?? 0;
                m.instanceMatrix.needsUpdate = true;
            }
    }

    /** War banners, Wonders, holy sites and totems with their shamans. */
    private syncProps(g: Game, dt: number) {
        const w = g.world;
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
        // Totems: the sun disc shows the tribe's alignment.
        g.tribes.forEach((tr, i) => {
            const tm = this.totems[i];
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
            tm.shaman.pose({ dt, t: g.time, phase: 0, mode: "dance" });
        });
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

    /** Mesh every settlement model (both tribes, every era) in idle time, a few at a time. */
    private warm() {
        const gen = ++this.warmGen;
        const todo: [(typeof BUILDING_MODELS)[number], number, number][] = [];
        for (let era = 0; era < ERAS.length; era++)
            for (const t of [0, 1]) for (const m of BUILDING_MODELS) todo.push([m, t, era]);
        const later = (fn: (d?: IdleDeadline) => void) =>
            "requestIdleCallback" in window
                ? requestIdleCallback(fn, { timeout: WARM_WAIT_MS })
                : setTimeout(fn, WARM_MS);
        const step = (d?: IdleDeadline) => {
            if (gen !== this.warmGen) return;
            const until = performance.now() + Math.min(d?.timeRemaining() ?? WARM_MS, WARM_MS);
            do buildingGeo(...todo.shift()!);
            while (todo.length && performance.now() < until);
            if (todo.length) later(step);
        };
        later(step);
    }
}
