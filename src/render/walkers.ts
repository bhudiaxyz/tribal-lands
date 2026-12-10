/**
 * Walkers — every walker's model in the scene: popping in, walking, fighting, cheering, toppling
 * or shrinking away, and their contact shadows while there is no shadow map.
 *
 * Purpose
 *   Keeps the per-walker bookkeeping (models by id, the ones leaving, who fell) out of the view,
 *   which only asks where a walker is (the follow cam) and whether any are still leaving.
 *
 * Operations
 *   - new Walkers(scene, blobs): blobs shows the contact shadows (the tier has no shadow map).
 *   - sync(game, dt, t): models for every walker, interpolated between ticks (game.alpha).
 *   - fall(id): the walker died (die / drown / sink): its model topples and sinks, not shrinks.
 *   - group(id): a walker's model (the follow cam), or undefined; busy: models still leaving.
 *   - showBlobs(): the Governor turned shadows off; clear(): a new world.
 *
 * Highlights
 *   - Models come from cached templates (render/characters.ts): geometry is shared, so a new
 *     walker only costs a clone of joint transforms. Each pops in at its doorway, faces where it
 *     walks (or its foe in a fight), hops between terrace levels, and stands taller the stronger
 *     it is.
 *   - No allocation per frame beyond a new walker's model.
 *
 * See also: render/view.ts (owner), render/characters.ts, render/surfaces.ts (blobGeometry);
 * CONTRIBUTING.md "8. Rendering".
 */
import * as THREE from "three";
import type { Game } from "../core/game";
import { angleDiff } from "../core/math";
import { HERO, MAX_WALKERS, type Walker } from "../core/rules";
import { idx, type World } from "../core/world";
import { walkerModel, type Character } from "./characters";
import { blobGeometry } from "./surfaces";
import { H0, STEP } from "./terrain";

/** Seconds a fallen walker topples, then sinks into the ground. */
const DIE_S = 0.5,
    SINK_S = 0.6;
/** Seconds a walker who settles, goes home or merges takes to shrink away. */
const SHRINK_S = 0.3;
/** Contact shadows drawn at most (both tribes' walkers). */
const BLOB_CAP = 2 * MAX_WALKERS;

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

export class Walkers {
    private scene: THREE.Scene;
    private views = new Map<number, WalkerView>();
    /** Models leaving the scene: fallen ones topple and sink, the rest shrink away. */
    private dying: { c: Character; t: number; fell: boolean }[] = [];
    private fallen = new Set<number>();
    private byId = new Map<number, Walker>();
    private frame = 0;
    /** Contact shadows under walkers while there is no shadow map (the Governor can turn it off). */
    private blobs: THREE.InstancedMesh;
    private m4 = new THREE.Matrix4();
    private q = new THREE.Quaternion();
    private v = new THREE.Vector3();
    private s = new THREE.Vector3(1, 1, 1);

    constructor(scene: THREE.Scene, blobs: boolean) {
        this.scene = scene;
        this.blobs = new THREE.InstancedMesh(
            blobGeometry(),
            new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.3, depthWrite: false }),
            BLOB_CAP
        );
        this.blobs.count = 0;
        this.blobs.frustumCulled = false;
        this.blobs.renderOrder = 3;
        this.blobs.visible = blobs;
        scene.add(this.blobs);
    }

    get busy() {
        return this.dying.length > 0;
    }

    group(id: number) {
        return this.views.get(id)?.c.group;
    }

    fall(id: number) {
        this.fallen.add(id);
    }

    showBlobs() {
        this.blobs.visible = true;
    }

    clear() {
        for (const wv of this.views.values()) this.scene.remove(wv.c.group);
        for (const d of this.dying) this.scene.remove(d.c.group);
        this.views.clear();
        this.dying = [];
        this.fallen.clear();
    }

    sync(g: Game, dt: number, t: number) {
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
            let wv = this.views.get(k.id);
            if (wv && wv.kind !== k.kind) {
                this.scene.remove(wv.c.group);
                wv = undefined;
            }
            if (!wv) {
                const c = walkerModel(k.kind, k.tribe, k.id, g.tribes[k.tribe].era);
                wv = { c, kind: k.kind, y: cellTop(w, k), face: 0, lastWalked: k.walked, age: 0, seen: 0 };
                this.scene.add(c.group);
                this.views.set(k.id, wv);
            }
            wv.seen = this.frame;
            wv.age += dt;
            const a = g.alpha;
            const x = k.px + (k.x - k.px) * a,
                z = k.py + (k.y - k.py) * a;
            // Ease onto the column underfoot, with a little hop while the step closes.
            const ground = cellTop(w, k);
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
        for (const [id, wv] of this.views)
            if (wv.seen !== this.frame) {
                this.views.delete(id);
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
}

const cellTop = (w: World, k: Walker) => w.h[idx(Math.floor(k.x), Math.floor(k.y))] * STEP;
