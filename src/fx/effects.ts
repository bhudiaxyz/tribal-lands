/**
 * Effects — pooled micro-voxel particles: digging, rubble, dust, smoke, lava, spray, bubbles,
 * blessings and sparks.
 *
 * Purpose
 *   Short-lived particles that cost a single draw call however many are alive. Each particle is
 *   one loose micro voxel (CHIP), tumbling as it flies, so even the dust keeps to the world's
 *   macro / micro voxel look. The pool follows mayhem-miner's spark pool.
 *
 * Operations
 *   - new Effects(scene, max): allocates the pool: one InstancedMesh of unit cubes. max is the
 *     tier's particle budget; every spray's count scales with it (render/tier.ts particles).
 *   - light: daylight on the unlit chips (render/daylight.ts).
 *   - burst(p, colours, spray, n?): chips at a world point, each a colour picked from `colours`.
 *     A Spray describes the motion (speed, upward share, gravity, drag, spawn radius, life, size)
 *     and the look: glowing sparks dim and bloom as they die, dust / rubble / water keep their
 *     colour and shrink away. A full pool overwrites random slots.
 *   - stream(p, colours, spray, perSecond, seconds): an emitter that keeps bursting (an eruption,
 *     a quake's dust, a blessing's motes); at most MAX_STREAMS at once, the oldest replaced.
 *   - update(dt): runs the streams, integrates, compacts live chips to the front so the instance
 *     count is exactly the live set.
 *   - busy: chips or streams still alive; clear(): drops every chip and stream (world change).
 *
 * Highlights
 *   - No allocation per frame (streams and sprays allocate only when an event starts them).
 *   - Spark colours are HDR (above 1), so they cross the bloom threshold; dust is not.
 *
 * See also: render/view.ts (owner, the FX presets), main.ts (event → effect).
 */
import * as THREE from "three";
import { clamp } from "../core/math";

/** Chip edge in world units at size 1: about a terrain micro voxel at MICRO 6 (render/tier.ts high). */
const CHIP = 0.085;
/** Particle budget the spray counts are written for (render/tier.ts high); others scale to theirs. */
const BUDGET_REF = 600;
const MAX_STREAMS = 24;
/** Overall density: every spray's count at the reference budget is scaled by this. */
const DENSITY = 0.6;
/** Unlit dust, rubble and water against the lit, tone-mapped land: darkened to sit in the scene. */
const UNLIT = 0.6;

export interface Spray {
    /** Chips per burst at the reference budget. */
    n: number;
    /** Launch speed (world units / s). */
    speed?: number;
    /** 0: a flat ring outwards … 1: straight up. */
    up?: number;
    /** Downward pull; negative rises (smoke, motes, bubbles). */
    gravity?: number;
    /** Velocity damping per second: dust and smoke hang in the air. */
    drag?: number;
    /** Spawn radius around the point (world units): a puff, or a quake's whole circle. */
    spread?: number;
    /** Seconds (each chip ±40%). */
    life?: number;
    /** Edge in CHIPs. */
    size?: number;
    /** Brightness jitter per chip, 0..1. */
    vary?: number;
    /** Sparks: dim (and bloom) as they die. Otherwise the chip keeps its colour and shrinks. */
    glow?: boolean;
}

interface Stream {
    p: THREE.Vector3;
    colours: THREE.Color[];
    spray: Spray;
    rate: number;
    left: number;
    acc: number;
}

export class Effects {
    private mesh: THREE.InstancedMesh;
    private pos: Float32Array;
    private vel: Float32Array;
    private base: Float32Array;
    private spin: Float32Array;
    private life: Float32Array;
    private grav: Float32Array;
    private drag: Float32Array;
    private size: Float32Array;
    private glow: Uint8Array;
    /** The per-chip vec3 arrays, moved together when the pool compacts. */
    private vec3s: Float32Array[];
    private streams: Stream[] = [];
    private n = 0;
    private max: number;
    /** Daylight on unlit dust, rubble and smoke, 0..1 (the view lowers it at night); sparks keep glowing. */
    light = 1;
    /** Count scale for this tier's budget. */
    private k: number;
    private m4 = new THREE.Matrix4();
    private q = new THREE.Quaternion();
    private e = new THREE.Euler();
    private v = new THREE.Vector3();
    private s = new THREE.Vector3();
    private c = new THREE.Color();

    constructor(scene: THREE.Scene, max: number) {
        this.max = max;
        this.k = DENSITY * clamp(max / BUDGET_REF, 0.25, 1.5);
        this.pos = new Float32Array(max * 3);
        this.vel = new Float32Array(max * 3);
        this.base = new Float32Array(max * 3);
        this.spin = new Float32Array(max * 3);
        this.life = new Float32Array(max);
        this.grav = new Float32Array(max);
        this.drag = new Float32Array(max);
        this.size = new Float32Array(max);
        this.glow = new Uint8Array(max);
        this.vec3s = [this.pos, this.vel, this.base, this.spin];
        this.mesh = new THREE.InstancedMesh(
            new THREE.BoxGeometry(1, 1, 1),
            new THREE.MeshBasicMaterial({ toneMapped: false }),
            max
        );
        this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
        this.mesh.count = 0;
        this.mesh.frustumCulled = false;
        scene.add(this.mesh);
    }

    burst(p: THREE.Vector3, colours: THREE.Color | THREE.Color[], sp: Spray, n = sp.n) {
        const cs = Array.isArray(colours) ? colours : [colours];
        const count = Math.floor(n * this.k + Math.random());
        const speed = sp.speed ?? 3,
            up = sp.up ?? 0.5,
            spread = sp.spread ?? 0.15,
            life = sp.life ?? 0.9,
            vary = sp.vary ?? 0.15;
        for (let k = 0; k < count; k++) {
            const i = this.n < this.max ? this.n++ : Math.floor(Math.random() * this.max);
            const a = Math.random() * Math.PI * 2,
                r = spread * Math.sqrt(Math.random());
            const s = speed * (0.3 + Math.random() * 0.7);
            const flat = s * 0.6 * (1.2 - up);
            this.pos.set([p.x + Math.cos(a) * r, p.y, p.z + Math.sin(a) * r], i * 3);
            this.vel.set([Math.cos(a) * flat, s * (0.4 + up) * (0.3 + 0.7 * Math.random()), Math.sin(a) * flat], i * 3);
            const c = cs[Math.floor(Math.random() * cs.length)];
            const j = (1 - vary / 2 + vary * Math.random()) * (sp.glow === false ? UNLIT : 1);
            this.base.set([c.r * j, c.g * j, c.b * j], i * 3);
            this.spin.set([Math.random() * 6, Math.random() * 6, Math.random() * 6], i * 3);
            this.life[i] = life * (0.6 + Math.random() * 0.8);
            this.grav[i] = sp.gravity ?? 6;
            this.drag[i] = sp.drag ?? 0;
            this.size[i] = sp.size ?? 1;
            this.glow[i] = sp.glow === false ? 0 : 1;
        }
    }

    stream(p: THREE.Vector3, colours: THREE.Color | THREE.Color[], spray: Spray, perSecond: number, seconds: number) {
        if (this.streams.length >= MAX_STREAMS) this.streams.shift();
        this.streams.push({
            p: p.clone(),
            colours: Array.isArray(colours) ? colours : [colours],
            spray,
            rate: perSecond,
            left: seconds,
            acc: 0,
        });
    }

    update(dt: number) {
        for (let s = this.streams.length - 1; s >= 0; s--) {
            const st = this.streams[s];
            st.acc += st.rate * Math.min(dt, st.left);
            st.left -= dt;
            const n = Math.floor(st.acc);
            if (n > 0) ((st.acc -= n), this.burst(st.p, st.colours, st.spray, n));
            if (st.left <= 0) this.streams.splice(s, 1);
        }
        let w = 0;
        for (let i = 0; i < this.n; i++) {
            const l = (this.life[i] -= dt);
            if (l <= 0) continue;
            if (w !== i) {
                for (const a of this.vec3s) a.copyWithin(w * 3, i * 3, i * 3 + 3);
                this.life[w] = l;
                this.grav[w] = this.grav[i];
                this.drag[w] = this.drag[i];
                this.size[w] = this.size[i];
                this.glow[w] = this.glow[i];
            }
            const j = w * 3;
            const damp = this.drag[w] ? Math.exp(-this.drag[w] * dt) : 1;
            this.vel[j] *= damp;
            this.vel[j + 2] *= damp;
            this.vel[j + 1] = this.vel[j + 1] * damp - this.grav[w] * dt;
            this.pos[j] += this.vel[j] * dt;
            this.pos[j + 1] += this.vel[j + 1] * dt;
            this.pos[j + 2] += this.vel[j + 2] * dt;
            // Sparks dim and shrink together; dust and rubble hold their colour and size, then shrink away.
            const glow = this.glow[w] === 1;
            const f = Math.min(1, l * (glow ? 1.6 : 2.5));
            this.e.set(this.spin[j] * l, this.spin[j + 1] * l, this.spin[j + 2] * l);
            this.m4.compose(
                this.v.set(this.pos[j], this.pos[j + 1], this.pos[j + 2]),
                this.q.setFromEuler(this.e),
                this.s.setScalar(CHIP * this.size[w] * (glow ? 0.4 + 0.6 * f : f))
            );
            this.mesh.setMatrixAt(w, this.m4);
            const d = glow ? f : this.light;
            this.mesh.setColorAt(w, this.c.setRGB(this.base[j] * d, this.base[j + 1] * d, this.base[j + 2] * d));
            w++;
        }
        this.n = w;
        this.mesh.count = w;
        this.mesh.instanceMatrix.needsUpdate = true;
        this.mesh.instanceColor!.needsUpdate = true;
    }

    /** Chips or streams are still alive (the frame loop keeps running until they finish). */
    get busy() {
        return this.n > 0 || this.streams.length > 0;
    }

    clear() {
        this.n = 0;
        this.mesh.count = 0;
        this.streams.length = 0;
    }
}
