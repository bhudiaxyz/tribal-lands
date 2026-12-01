/**
 * Effects — pooled sparks for miracles, battles, births and building, as one additive Points layer.
 *
 * Purpose
 *   Short-lived particles that cost a single draw call however many bursts are alive
 *   (mayhem-miner's spark pool, without its cavern motes and halos).
 *
 * Operations
 *   - new Effects(scene, max): allocates the pool and a soft dot texture.
 *   - burst(p, color, count, speed, gravity): sparks at a world point; a full pool overwrites
 *     random slots.
 *   - update(dt): integrates, fades by remaining life, compacts live sparks to the front.
 *   - clear(): drops every spark (world change).
 *
 * Highlights
 *   - No allocation per frame. Colours are HDR (above 1), so sparks cross the bloom threshold.
 *
 * See also: render/view.ts (owner), main.ts (event → burst).
 */
import * as THREE from "three";

export class Effects {
    private pts: THREE.Points;
    private pos: Float32Array;
    private col: Float32Array;
    private vel: Float32Array;
    private life: Float32Array;
    private base: Float32Array;
    private grav: Float32Array;
    private n = 0;
    private max: number;

    constructor(scene: THREE.Scene, max: number) {
        this.max = max;
        this.pos = new Float32Array(max * 3);
        this.col = new Float32Array(max * 3);
        this.base = new Float32Array(max * 3);
        this.vel = new Float32Array(max * 3);
        this.life = new Float32Array(max);
        this.grav = new Float32Array(max);
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
        g.setAttribute("color", new THREE.BufferAttribute(this.col, 3));
        g.setDrawRange(0, 0);
        const c = document.createElement("canvas");
        c.width = c.height = 16;
        const x = c.getContext("2d")!;
        // Square sparks: chunky pixels, not soft dots.
        x.fillStyle = "#fff";
        x.fillRect(3, 3, 10, 10);
        const tex = new THREE.CanvasTexture(c);
        tex.magFilter = THREE.NearestFilter;
        this.pts = new THREE.Points(
            g,
            new THREE.PointsMaterial({
                size: 0.22,
                map: tex,
                vertexColors: true,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
                toneMapped: false,
            })
        );
        this.pts.frustumCulled = false;
        scene.add(this.pts);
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
                this.pos.copyWithin(w * 3, i * 3, i * 3 + 3);
                this.vel.copyWithin(w * 3, i * 3, i * 3 + 3);
                this.base.copyWithin(w * 3, i * 3, i * 3 + 3);
                this.life[w] = l;
                this.grav[w] = this.grav[i];
            }
            const j = w * 3;
            this.vel[j + 1] -= this.grav[w] * dt;
            this.pos[j] += this.vel[j] * dt;
            this.pos[j + 1] += this.vel[j + 1] * dt;
            this.pos[j + 2] += this.vel[j + 2] * dt;
            const f = Math.min(1, l * 1.6);
            this.col[j] = this.base[j] * f;
            this.col[j + 1] = this.base[j + 1] * f;
            this.col[j + 2] = this.base[j + 2] * f;
            w++;
        }
        this.n = w;
        const g = this.pts.geometry;
        g.setDrawRange(0, w);
        g.attributes.position.needsUpdate = true;
        g.attributes.color.needsUpdate = true;
    }

    clear() {
        this.n = 0;
        this.pts.geometry.setDrawRange(0, 0);
    }
}
