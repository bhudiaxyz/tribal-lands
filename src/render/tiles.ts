/**
 * Tiles — the layers of micro-voxel tiles laid over the land: the planning overlay, the cast
 * preview, miracle impact rings, sea ice and the fog of war.
 *
 * Purpose
 *   Every one is an InstancedMesh of one tile per cell, sat on the cell's ground (or the sea) and
 *   rebuilt only when what it shows changes, so the view only hands them the game each frame.
 *
 * Operations
 *   - new Tiles(scene): the cast preview and the impact rings (kept across worlds).
 *   - build(land): a new world's overlay, ice and fog meshes (in the view's land group, freed
 *     with it); rings cleared.
 *   - sync(game, dt, cursor, ok, t): the preview round the cursor (cursor −1 hides it; ok picks
 *     gold or REFUSE; t pulses it), rings, overlay, ice and fog (each on its own version).
 *   - setOverlay(colors), castArea(r), impact(x, y, r, colour); terrainChanged(): re-seat the
 *     overlay; busy: rings still sweeping.
 *
 * Highlights
 *   - Tiles are macro voxels meshed as micro voxels (render/surfaces.ts), like the rest of the world.
 *   - The fog thickens with distance from explored land (a breadth-first pass, only when
 *     Game.fogVersion changes).
 *
 * See also: render/view.ts (owner), render/surfaces.ts (the tiles and their materials);
 * CONTRIBUTING.md "8. Rendering".
 */
import * as THREE from "three";
import type { Game } from "../core/game";
import { N } from "../core/world";
import { GLOW_GOLD, REFUSE } from "../core/colors";
import { REDUCED_MOTION } from "../player/device";
import { SOLID } from "./voxel";
import { cellX, cellZ, STEP } from "./terrain";
import {
    FOG_FADE,
    FOG_LOW,
    FOG_MATERIAL,
    FOG_NEAR,
    FOG_VARY,
    fogTile,
    iceTile,
    overlayMesh,
    PREVIEW_A,
    PREVIEW_R,
    previewMesh,
    SEA_TOP,
} from "./surfaces";

/** Impact rings: seconds one takes to sweep out and fade, how many at once, and their tiles' cap. */
const RING_S = 0.7,
    RING_MAX = 4,
    RING_CAP = RING_MAX * 8 * 4;

export class Tiles {
    /** Planning overlay: one micro-voxel tile per cell, tinted per cell; null colours = hidden. */
    private overlay!: THREE.InstancedMesh;
    private overlayColors: Float32Array | null = null;
    private overlayDirty = true;
    /** Sea ice on a frozen shore (Game.ice), rebuilt when it freezes or melts. */
    private ice!: THREE.InstancedMesh;
    private iceVersion = -1;
    /** Fog of war: a bank of cloud over every cell the player hasn't explored (Game.explored). */
    private fog!: THREE.InstancedMesh;
    private fogVersion = -1;
    /** Cast preview: a tile on every cell the selected power reaches round the cursor (castArea). */
    private preview = previewMesh();
    private previewR = 0;
    /** Miracle impact rings (impact()): a square of tiles sweeping out to the area hit, fading. */
    private rings = previewMesh(RING_CAP);
    private impacts: { x: number; y: number; r: number; t: number; col: THREE.Color }[] = [];
    private m4 = new THREE.Matrix4();
    private c = new THREE.Color();
    private q = new THREE.Quaternion();
    private v = new THREE.Vector3();
    private s = new THREE.Vector3(1, 1, 1);

    constructor(scene: THREE.Scene) {
        scene.add(this.preview, this.rings);
        this.rings.material.opacity = 0.6;
    }

    get busy() {
        return this.impacts.length > 0;
    }

    build(land: THREE.Group) {
        // The overlay's geometry is the only instanced geometry owned per world.
        this.overlay?.geometry.dispose();
        this.overlay = overlayMesh();
        land.add(this.overlay);
        this.overlayDirty = true;
        this.ice = new THREE.InstancedMesh(iceTile(), SOLID, N * N);
        this.ice.count = 0;
        this.ice.receiveShadow = true;
        land.add(this.ice);
        this.iceVersion = -1;
        this.fog = new THREE.InstancedMesh(fogTile(), FOG_MATERIAL, N * N);
        this.fog.geometry.setAttribute("aFog", new THREE.InstancedBufferAttribute(new Float32Array(N * N), 1));
        this.fog.count = 0;
        this.fog.renderOrder = 3;
        land.add(this.fog);
        this.fogVersion = -1;
        this.impacts = [];
    }

    /** The land moved: the overlay re-seats its tiles. */
    terrainChanged() {
        this.overlayDirty = true;
    }

    sync(g: Game, dt: number, cursor: number, ok: boolean, t: number) {
        this.syncPreview(g, cursor, ok, t);
        this.syncImpacts(g, dt);
        this.syncOverlay(g);
        this.syncIce(g);
        this.syncFog(g);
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

    private syncPreview(g: Game, cursor: number, ok: boolean, t: number) {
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
        p.material.opacity = PREVIEW_A * (REDUCED_MOTION ? 1 : 0.8 + 0.2 * Math.sin(t * 5));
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
}
