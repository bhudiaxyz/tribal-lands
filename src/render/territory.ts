/**
 * Territory — the marks the tribes leave on the land: borders round each tribe's ground and the
 * paths their walkers wear into the grass.
 *
 * Purpose
 *   Shows at a glance whose land is whose (all tiers) and where the people go (tier extras), so
 *   the island reads like a lived-in place rather than a board.
 *
 * Operations
 *   - new Territory(scene, paths): the border strips (one InstancedMesh, kept across worlds);
 *     paths turns the worn paths on (render/tier.ts extras).
 *   - build(palette): a new world: a wear texture of its size (render/terrain.ts TERRAIN_WEAR),
 *     the path colour from the land's dirt, and the borders cleared.
 *   - update(game, dt, lit): every BORDER_S, borders from Game.territoryMap(): a strip of
 *     micro voxels in the tribe's colour along every edge of its ground; every PATH_S, wear under
 *     walkers that moved, fading over PATH_FADE_S. lit is the day cycle's light (unlit strips
 *     follow it).
 *
 * Highlights
 *   - Borders are one macro voxel wide and a cell long, meshed as micro voxels like every other
 *     object; they sit on the cell's own top, so terraces keep them.
 *   - Wear is a byte per cell (nearest filtered), so the shader turns a share of a cell's own
 *     micro tiles to dirt and paths keep the terrain's grid.
 *   - Allocates only on a new world and when the border map is rebuilt (once a second).
 *
 * See also: render/view.ts (owner), render/terrain.ts (the worn-path shader), core/game.ts
 * territoryMap; CONTRIBUTING.md "8. Rendering".
 */
import * as THREE from "three";
import type { Game } from "../core/game";
import { TRIBES, type BiomePalette } from "../core/palette";
import { idx, MAX_N, N, xOf, yOf } from "../core/world";
import { WHITE } from "../core/colors";
import { BV, faceGeometry, voxelFaces } from "./voxel";
import { cellX, cellZ, STEP, TERRAIN_PATH, TERRAIN_WEAR } from "./terrain";

/** Seconds between border rebuilds; strips at most (MAX_N² covers any island's perimeters). */
const BORDER_S = 1,
    BORDER_CAP = MAX_N * MAX_N;
/** Border strips' opacity and how far they float above the ground (world units). */
const BORDER_A = 0.75,
    BORDER_LIFT = 0.025;
/** Worn paths: seconds between updates, wear a walker adds per update, and seconds wear takes to fade by e. */
const PATH_S = 0.5,
    PATH_ADD = 0.06,
    PATH_FADE_S = 120;
/** Neighbour steps and the strip's turn for each cell edge: north, east, south, west. */
const EDGES: [number, number, number][] = [
    [0, -1, 0],
    [1, 0, -Math.PI / 2],
    [0, 1, Math.PI],
    [-1, 0, Math.PI / 2],
];

export class Territory {
    private strips: THREE.InstancedMesh;
    private colors: THREE.Color[] = TRIBES.map((t) => new THREE.Color(t.primary));
    private paths: boolean;
    private wear = new Float32Array(0);
    private tex: THREE.DataTexture | null = null;
    private borderT = 0;
    private pathT = 0;
    private m4 = new THREE.Matrix4();
    private q = new THREE.Quaternion();
    private v = new THREE.Vector3();
    private s = new THREE.Vector3(1, 1, 1);
    private up = new THREE.Vector3(0, 1, 0);

    constructor(scene: THREE.Scene, paths: boolean) {
        this.paths = paths;
        // A cell-long strip on the cell's north edge, turned for the others.
        const strip = faceGeometry(voxelFaces([[0, 0, 0, 12, 1, 1, WHITE]]).solid, BV).translate(-6 * BV, 0, -6 * BV);
        this.strips = new THREE.InstancedMesh(
            strip,
            new THREE.MeshBasicMaterial({
                vertexColors: true,
                transparent: true,
                opacity: BORDER_A,
                depthWrite: false,
            }),
            BORDER_CAP
        );
        this.strips.count = 0;
        this.strips.frustumCulled = false;
        this.strips.renderOrder = 4;
        scene.add(this.strips);
    }

    build(pal: BiomePalette) {
        this.strips.count = 0;
        this.borderT = 0;
        if (!this.paths) return;
        this.tex?.dispose();
        this.wear = new Float32Array(N * N);
        this.tex = new THREE.DataTexture(new Uint8Array(N * N), N, N, THREE.RedFormat);
        this.tex.needsUpdate = true;
        TERRAIN_WEAR.value = this.tex;
        TERRAIN_PATH.value.setHex(pal.dirt);
        this.pathT = PATH_S;
    }

    update(g: Game, dt: number, lit: number) {
        (this.strips.material as THREE.MeshBasicMaterial).color.setScalar(lit);
        if ((this.borderT -= dt) <= 0) {
            this.borderT = BORDER_S;
            this.layBorders(g);
        }
        if (this.paths && (this.pathT -= dt) <= 0) {
            this.pathT = PATH_S;
            this.wearPaths(g);
        }
    }

    private layBorders(g: Game) {
        const w = g.world,
            owner = g.territoryMap();
        let n = 0;
        for (let i = 0; i < N * N && n < BORDER_CAP; i++) {
            const t = owner[i];
            if (t < 0) continue;
            const x = xOf(i),
                y = yOf(i);
            for (const [dx, dy, turn] of EDGES) {
                const nx = x + dx,
                    ny = y + dy;
                if (nx >= 0 && ny >= 0 && nx < N && ny < N && owner[idx(nx, ny)] === t) continue;
                this.q.setFromAxisAngle(this.up, turn);
                this.v.set(cellX(x), Math.max(w.h[i], w.sea) * STEP + BORDER_LIFT, cellZ(y));
                this.strips.setMatrixAt(n, this.m4.compose(this.v, this.q, this.s));
                this.strips.setColorAt(n++, this.colors[t]);
                if (n >= BORDER_CAP) break;
            }
        }
        this.strips.count = n;
        this.strips.instanceMatrix.needsUpdate = true;
        if (this.strips.instanceColor) this.strips.instanceColor.needsUpdate = true;
    }

    private wearPaths(g: Game) {
        const wear = this.wear,
            data = this.tex!.image.data as Uint8Array;
        const fade = Math.exp(-PATH_S / PATH_FADE_S);
        for (let i = 0; i < wear.length; i++) wear[i] *= fade;
        for (const k of g.walkers)
            if (k.x !== k.px || k.y !== k.py) {
                const i = idx(Math.floor(k.x), Math.floor(k.y));
                wear[i] = Math.min(1, wear[i] + PATH_ADD);
            }
        for (let i = 0; i < wear.length; i++) data[i] = wear[i] * 255;
        this.tex!.needsUpdate = true;
    }
}
