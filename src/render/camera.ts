/**
 * Camera — the god's-eye camera: an orbit round a point on the land that turns, tilts and zooms,
 * glides to a place, follows a walker, eases back to the normal view, shakes, and never sinks
 * into the hills.
 *
 * Purpose
 *   One owner for the camera's state (after voxel-planet's render/fp-camera.ts), so input and
 *   the tutorial drive it directly and the view only places it once a frame.
 *
 * Operations
 *   - new GodCamera(find): find(id) is a walker's model (render/walkers.ts), for the follow cam.
 *   - camera: the PerspectiveCamera; target: the world point it looks at; yaw: its turn.
 *   - pan(dx, dy) in screen-aligned ground units, rotate(da), tilt(da) (PITCH_MIN .. PITCH_MAX,
 *     from low across the land to nearly top-down), zoom(k), focus(x, y), resetView() (eases
 *     turn, tilt and zoom back to the defaults, the shortest way round).
 *   - glideTo(x, y): eases over to a cell (the tutorial); follow(id) / followed: keeps a walker in
 *     view until it is gone. Panning or focusing ends either.
 *   - shake(s) (earthquakes, volcanoes; off under reduced motion); centre(): the cell looked at;
 *     distance: the zoom (main.ts scales how far sounds carry by it).
 *   - setWorld(world): a new world (shake and follow cleared); groundAt(wx, wz): the ground's height.
 *   - update(dt, t, attract): places the camera; attract mode orbits slowly over the whole island.
 *
 * Highlights
 *   - Real input (not the frame loop's zero motion) takes over from an eased reset.
 *   - A subtle sway (off under reduced motion) keeps the terraces reading in 3D.
 *
 * See also: render/view.ts (owner), player/input.ts, main.ts; CONTRIBUTING.md "8. Rendering".
 */
import * as THREE from "three";
import { angleDiff, clamp } from "../core/math";
import { idx, N, type World } from "../core/world";
import { REDUCED_MOTION } from "../player/device";
import { cellX, cellZ, H0, STEP } from "./terrain";

const FOV = 38;
/** Camera tilt above the horizon (radians): the default, and the range the player can tilt through. */
const PITCH = 0.92,
    PITCH_MIN = 0.32,
    PITCH_MAX = 1.42;
/** The default turn (radians) and distance, the zoom range, and the attract orbit's distance. */
const YAW = 0.7,
    DIST = 28;
const DIST_MIN = 10,
    DIST_MAX = 62,
    DIST_ATTRACT = 46;

export class GodCamera {
    readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 400);
    readonly target = new THREE.Vector3();
    yaw = YAW;
    private find: (id: number) => THREE.Object3D | undefined;
    private world: World | null = null;
    private pitch = PITCH;
    private dist = DIST;
    /** Easing back to the default view (resetView) until it gets there. */
    private resetting = false;
    private shakeAmt = 0;
    private glide = new THREE.Vector3();
    private gliding = false;
    /** The walker followed (follow()), or -1. */
    private following = -1;

    constructor(find: (id: number) => THREE.Object3D | undefined) {
        this.find = find;
    }

    setWorld(w: World) {
        this.world = w;
        this.shakeAmt = 0;
        this.following = -1;
    }

    pan(dx: number, dy: number) {
        if (dx || dy) ((this.gliding = false), (this.following = -1));
        const k = this.dist / 30;
        const c = Math.cos(this.yaw),
            s = Math.sin(this.yaw);
        this.target.x = clamp(this.target.x + (c * dx - s * dy) * k, -H0, H0);
        this.target.z = clamp(this.target.z + (-s * dx - c * dy) * k, -H0, H0);
    }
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
        this.following = -1;
    }
    /** Ease the camera over to look at cell (x, y) (the tutorial); panning takes over. */
    glideTo(x: number, y: number) {
        this.glide.set(cellX(x), 0, cellZ(y));
        this.gliding = true;
        this.following = -1;
    }
    /** Keep walker `id` in view until it is gone or the player pans; false if it has no model yet. */
    follow(id: number) {
        if (!this.find(id)) return false;
        this.following = id;
        this.gliding = false;
        return true;
    }
    /** The walker the camera follows, or -1. */
    get followed() {
        return this.find(this.following) ? this.following : -1;
    }
    /** The cell the camera looks at. */
    centre(): [number, number] {
        return [this.target.x + H0, this.target.z + H0];
    }
    /** How far out the camera is zoomed (world units from its target). */
    get distance() {
        return this.dist;
    }
    shake(s: number) {
        if (!REDUCED_MOTION) this.shakeAmt = Math.max(this.shakeAmt, s);
    }

    /** The ground's (or sea's) height under a world point. */
    groundAt(wx: number, wz: number) {
        const w = this.world!;
        const x = clamp(Math.floor(wx + H0), 0, N - 1),
            y = clamp(Math.floor(wz + H0), 0, N - 1);
        return Math.max(w.h[idx(x, y)], w.sea) * STEP;
    }

    update(dt: number, t: number, attract: boolean) {
        const tg = this.target;
        if (attract) {
            this.yaw += dt * 0.07;
            this.dist += (DIST_ATTRACT - this.dist) * Math.min(1, dt);
            this.pitch += (PITCH - this.pitch) * Math.min(1, dt);
            // Drift back over the island's centre.
            tg.multiplyScalar(1 - Math.min(1, dt * 0.5));
        } else if (this.gliding) {
            const k = 1 - Math.exp(-dt * 3);
            tg.x += (this.glide.x - tg.x) * k;
            tg.z += (this.glide.z - tg.z) * k;
            if (Math.abs(this.glide.x - tg.x) + Math.abs(this.glide.z - tg.z) < 0.02) this.gliding = false;
        } else if (this.following >= 0) {
            const m = this.find(this.following);
            if (!m) this.following = -1;
            else {
                const k = 1 - Math.exp(-dt * 4);
                tg.x += (m.position.x - tg.x) * k;
                tg.z += (m.position.z - tg.z) * k;
            }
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
        const ty = this.world ? this.groundAt(tg.x, tg.z) : 0;
        const d = this.dist;
        const cp = this.camera.position;
        cp.set(
            tg.x + Math.sin(yaw) * Math.cos(pitch) * d,
            ty + Math.sin(pitch) * d,
            tg.z + Math.cos(yaw) * Math.cos(pitch) * d
        );
        if (this.shakeAmt > 0.001) {
            const a = this.shakeAmt;
            cp.x += (Math.random() - 0.5) * a;
            cp.y += (Math.random() - 0.5) * a;
            this.shakeAmt *= Math.exp(-dt * 3);
        }
        // Low tilts over high hills: never let the camera sink into the land beneath it.
        if (this.world)
            cp.y = Math.max(cp.y, this.groundAt(clamp(cp.x, -H0, H0 - 0.01), clamp(cp.z, -H0, H0 - 0.01)) + 1);
        this.camera.lookAt(tg.x, ty, tg.z);
    }
}
