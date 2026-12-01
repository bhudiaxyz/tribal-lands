/**
 * Effects — pooled micro-voxel chips for miracles, battles, births and building.
 *
 * Purpose
 *   Short-lived particles that cost a single draw call however many bursts are alive. Each
 *   particle is one loose micro-voxel (CHIP, half a terrain micro-voxel), tumbling and shrinking
 *   as it fades, so even the sparks keep to the world's macro / micro voxel look. The pool
 *   follows mayhem-miner's spark pool.
 *
 * Operations
 *   - new Effects(scene, max): allocates the pool: one InstancedMesh of unit cubes.
 *   - burst(p, color, count, speed, gravity): chips at a world point; a full pool overwrites
 *     random slots.
 *   - update(dt): integrates, fades by remaining life, compacts live chips to the front so the
 *     instance count is exactly the live set.
 *   - clear(): drops every chip (world change).
 *
 * Highlights
 *   - No allocation per frame. Colours are HDR (above 1), so chips cross the bloom threshold.
 *
 * See also: render/view.ts (owner), main.ts (event → burst).
 */
import * as THREE from "three";

/** Chip edge in world units: half a terrain micro-voxel (render/terrain.ts MICRO = 4). */
const CHIP = 0.125;

export class Effects {
    private mesh: THREE.InstancedMesh;
    private pos: Float32Array;
    private vel: Float32Array;
    private base: Float32Array;
    private spin: Float32Array;
    private life: Float32Array;
    private grav: Float32Array;
    private n = 0;
    private max: number;
    private m4 = new THREE.Matrix4();
    private q = new THREE.Quaternion();
    private e = new THREE.Euler();
    private v = new THREE.Vector3();
    private s = new THREE.Vector3();
    private c = new THREE.Color();

    constructor(scene: THREE.Scene, max: number) {
        this.max = max;
        this.pos = new Float32Array(max * 3);
        this.vel = new Float32Array(max * 3);
        this.base = new Float32Array(max * 3);
        this.spin = new Float32Array(max * 3);
        this.life = new Float32Array(max);
        this.grav = new Float32Array(max);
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

    burst(p: THREE.Vector3, color: THREE.Color, count: number, speed = 3, gravity = 5) {
        for (let k = 0; k < count; k++) {
            const i = this.n < this.max ? this.n++ : Math.floor(Math.random() * this.max);
            const a = Math.random() * Math.PI * 2,
                up = Math.random();
            const s = speed * (0.3 + Math.random() * 0.7);
            this.pos.set([p.x, p.y, p.z], i * 3);
            this.vel.set([Math.cos(a) * s * 0.6, up * s, Math.sin(a) * s * 0.6], i * 3);
            this.base.set([color.r, color.g, color.b], i * 3);
            this.spin.set([Math.random() * 6, Math.random() * 6, Math.random() * 6], i * 3);
            this.life[i] = 0.6 + Math.random() * 0.6;
            this.grav[i] = gravity;
        }
    }

    update(dt: number) {
        let w = 0;
        for (let i = 0; i < this.n; i++) {
            const l = (this.life[i] -= dt);
            if (l <= 0) continue;
            if (w !== i) {
                for (const a of [this.pos, this.vel, this.base, this.spin]) a.copyWithin(w * 3, i * 3, i * 3 + 3);
                this.life[w] = l;
                this.grav[w] = this.grav[i];
            }
            const j = w * 3;
            this.vel[j + 1] -= this.grav[w] * dt;
            this.pos[j] += this.vel[j] * dt;
            this.pos[j + 1] += this.vel[j + 1] * dt;
            this.pos[j + 2] += this.vel[j + 2] * dt;
            const f = Math.min(1, l * 1.6);
            this.e.set(this.spin[j] * l, this.spin[j + 1] * l, this.spin[j + 2] * l);
            this.m4.compose(
                this.v.set(this.pos[j], this.pos[j + 1], this.pos[j + 2]),
                this.q.setFromEuler(this.e),
                this.s.setScalar(CHIP * (0.4 + 0.6 * f))
            );
            this.mesh.setMatrixAt(w, this.m4);
            this.mesh.setColorAt(w, this.c.setRGB(this.base[j] * f, this.base[j + 1] * f, this.base[j + 2] * f));
            w++;
        }
        this.n = w;
        this.mesh.count = w;
        this.mesh.instanceMatrix.needsUpdate = true;
        this.mesh.instanceColor!.needsUpdate = true;
    }

    clear() {
        this.n = 0;
        this.mesh.count = 0;
    }
}
