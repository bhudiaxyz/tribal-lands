/**
 * Models — voxel buildings (six levels per tribe), trees and rocks per biome, and the totem.
 *
 * Purpose
 *   Everything on the land that isn't a walker, as macro-voxel box lists meshed by
 *   render/voxel.ts into shared micro-voxel geometry, so the view can draw each kind as one InstancedMesh.
 *
 * Operations
 *   - buildingGeo(level, tribe): tent, hut, cottage, longhouse, keep, castle; roofs, banners
 *     and flags take the tribe's colours. Cached.
 *   - decoGeos(biome): [trees..., rock] geometries for the biome (meadow oak and pine, dune
 *     cactus and palm, frost snow-pine, ember dead tree and obsidian spire). Cached.
 *   - totemGeo(tribe): the carved totem pole with its sun disc.
 *   Each returns { solid, glow? } BufferGeometries, centred on the cell, standing on y = 0.
 *
 * Highlights
 *   - BV = 1/12: twelve macro voxels per cell (each SUB³ micro voxels), coarser than the
 *     walkers (characters.ts VOX), like the chunky tiles of the era.
 *
 * See also: render/voxel.ts (mesher), render/view.ts (instancing); CONTRIBUTING.md "10. Characters".
 */
import * as THREE from "three";
import { shadeHex as shade, TRIBES } from "../core/palette";
import type { Biome } from "../core/world";
import { faceGeometry, voxelFaces, type Box } from "./voxel";

/** Building, prop and cursor macro-voxel size in world units. */
export const BV = 1 / 12;
export interface Geo {
    solid: THREE.BufferGeometry;
    glow?: THREE.BufferGeometry;
}

function geo(boxes: Box[], cx = 6, cz = 6): Geo {
    const { solid, glow } = voxelFaces(boxes);
    const make = (f: typeof solid) => faceGeometry(f, BV).translate(-cx * BV, 0, -cz * BV);
    return { solid: make(solid), glow: glow.pos.length ? make(glow) : undefined };
}

/** Square layers shrinking by one voxel each side: a hipped roof or a cone. */
function pyramid(x: number, y: number, z: number, w: number, layers: number, c: number, alt = c, step = 1): Box[] {
    const out: Box[] = [];
    for (let i = 0; i < layers && w - 2 * i > 0; i++)
        out.push([x + i, y + i * step, z + i, w - 2 * i, step, w - 2 * i, i % 2 ? alt : c]);
    return out;
}

/** A gabled roof running along x: layers shrinking in z. */
function gable(x: number, y: number, z: number, w: number, d: number, c: number, alt = c): Box[] {
    const out: Box[] = [];
    for (let i = 0; 2 * i < d; i++) out.push([x, y + i, z + i, w, 1, d - 2 * i, i % 2 ? alt : c]);
    return out;
}

/** Four walls of a hollow square. */
function ring(x: number, y: number, z: number, w: number, h: number, c: number): Box[] {
    return [
        [x, y, z, w, h, 1, c],
        [x, y, z + w - 1, w, h, 1, c],
        [x, y, z, 1, h, w, c],
        [x + w - 1, y, z, 1, h, w, c],
    ];
}

const WOOD = 0x7a4e2a,
    DARKWOOD = 0x4a3020,
    STONE = 0x9a948c,
    DOOR = 0x2a1a12,
    WINDOW = 0xffd88a;

function buildingBoxes(level: number, p: number, a: number): Box[] {
    const pd = shade(p, 0.75);
    switch (level) {
        case 0: // Tent of hides
            return [
                ...pyramid(1, 0, 1, 10, 5, 0xc8a878, p, 2),
                [10, 0, 5, 1, 3, 2, DOOR],
                [5, 10, 5, 2, 2, 2, WOOD],
                [6, 12, 6, 1, 1, 1, a],
            ];
        case 1: // Mud hut, thatch
            return [
                [2, 0, 2, 8, 4, 8, 0xb08850],
                [9, 0, 5, 1, 3, 2, DOOR],
                ...pyramid(1, 4, 1, 10, 5, 0xd8b050, 0xc09840),
                [5, 9, 5, 2, 1, 2, p],
            ];
        case 2: // Timber cottage
            return [
                [1, 0, 2, 10, 2, 8, STONE],
                [1, 2, 2, 10, 3, 8, 0xe8dcc0],
                [1, 2, 2, 1, 3, 1, DARKWOOD],
                [10, 2, 2, 1, 3, 1, DARKWOOD],
                [1, 2, 9, 1, 3, 1, DARKWOOD],
                [10, 2, 9, 1, 3, 1, DARKWOOD],
                [11, 0, 5, 1, 3, 2, DOOR],
                [11, 3, 3, 1, 1, 1, WINDOW, 1.2],
                [11, 3, 8, 1, 1, 1, WINDOW, 1.2],
                ...gable(0, 5, 1, 12, 10, p, pd),
                [8, 6, 2, 2, 5, 2, STONE],
            ];
        case 3: // Longhouse
            return [
                [0, 0, 3, 12, 4, 6, WOOD],
                [0, 0, 3, 12, 1, 6, DARKWOOD],
                [11, 0, 5, 1, 3, 2, DOOR],
                [3, 1, 2, 2, 2, 1, a],
                [7, 1, 2, 2, 2, 1, p],
                [3, 1, 9, 2, 2, 1, p],
                [7, 1, 9, 2, 2, 1, a],
                ...gable(0, 4, 2, 12, 8, 0x8a7440, 0x6a5a30),
                [0, 7, 5, 1, 3, 2, DARKWOOD],
                [11, 7, 5, 1, 3, 2, DARKWOOD],
                [-1, 9, 5, 1, 1, 2, p],
                [12, 9, 5, 1, 1, 2, p],
            ];
        case 4: // Stone keep
            return [
                [2, 0, 2, 8, 10, 8, STONE],
                [2, 0, 2, 8, 1, 8, shade(STONE, 0.75)],
                [2, 5, 2, 8, 1, 8, shade(STONE, 0.85)],
                ...[2, 4, 6, 8].flatMap((x): Box[] => [
                    [x, 10, 2, 1, 1, 1, STONE],
                    [x, 10, 9, 1, 1, 1, STONE],
                    [2, 10, x, 1, 1, 1, STONE],
                    [9, 10, x, 1, 1, 1, STONE],
                ]),
                [10, 0, 5, 1, 4, 2, DOOR],
                [10, 6, 4, 1, 2, 1, WINDOW, 1.3],
                [10, 6, 7, 1, 2, 1, WINDOW, 1.3],
                [5, 10, 5, 1, 6, 1, DARKWOOD],
                [6, 13, 5, 3, 3, 1, p],
                [6, 14, 5, 1, 1, 1, a],
            ];
        default: // Castle
            return [
                ...ring(0, 0, 0, 12, 4, STONE),
                ...[0, 2, 4, 7, 9, 11].flatMap((x): Box[] => [
                    [x, 4, 0, 1, 1, 1, STONE],
                    [x, 4, 11, 1, 1, 1, STONE],
                ]),
                ...[
                    [0, 0],
                    [9, 0],
                    [0, 9],
                    [9, 9],
                ].flatMap(([x, z]): Box[] => [
                    [x, 0, z, 3, 7, 3, shade(STONE, 0.92)],
                    ...pyramid(x, 7, z, 3, 2, p, pd, 2),
                ]),
                [4, 0, 4, 4, 11, 4, STONE],
                [7, 7, 5, 1, 2, 2, WINDOW, 1.3],
                ...pyramid(3, 11, 3, 6, 3, p, pd),
                [11, 0, 5, 1, 3, 2, DOOR],
                [5, 14, 6, 1, 3, 1, DARKWOOD],
                [6, 16, 6, 3, 2, 1, a],
            ];
    }
}

const buildingCache = new Map<string, Geo>();
export function buildingGeo(level: number, tribe: number): Geo {
    const k = `${level}/${tribe}`;
    let g = buildingCache.get(k);
    if (!g) buildingCache.set(k, (g = geo(buildingBoxes(level, TRIBES[tribe].primary, TRIBES[tribe].accent))));
    return g;
}

// ---- Trees and rocks -----------------------------------------------------------------------------

function tree(kind: string): Box[] {
    switch (kind) {
        case "oak":
            return [
                [5, 0, 5, 2, 4, 2, WOOD],
                [2, 4, 2, 8, 4, 8, 0x4a9a34],
                [3, 8, 3, 6, 2, 6, 0x5aae3e],
                [1, 5, 4, 1, 2, 3, 0x3e8a2c],
                [10, 5, 5, 1, 2, 3, 0x3e8a2c],
            ];
        case "pine":
            return [[5, 0, 5, 2, 3, 2, WOOD], ...pyramid(2, 3, 2, 8, 4, 0x2f6a3a, 0x3a7a42, 2)];
        case "snowpine":
            return [
                [5, 0, 5, 2, 3, 2, WOOD],
                ...pyramid(2, 3, 2, 8, 4, 0x2a5a40, 0x2a5a40, 2),
                [3, 5, 3, 6, 1, 6, 0xf4f8ff],
                [4, 7, 4, 4, 1, 4, 0xf4f8ff],
                [5, 10, 5, 2, 1, 2, 0xffffff],
            ];
        case "cactus":
            return [
                [5, 0, 5, 2, 9, 2, 0x4a8a3e],
                [3, 3, 5, 2, 1, 2, 0x4a8a3e],
                [3, 4, 5, 1, 3, 2, 0x5a9a4a],
                [7, 4, 5, 2, 1, 2, 0x4a8a3e],
                [8, 5, 5, 1, 3, 2, 0x5a9a4a],
                [5, 9, 5, 1, 1, 1, 0xf07ab0],
            ];
        case "palm":
            return [
                [5, 0, 5, 2, 3, 2, 0x9a7a4a],
                [6, 3, 5, 2, 3, 2, 0x8a6a3a],
                [6, 6, 5, 2, 3, 2, 0x9a7a4a],
                [2, 9, 5, 10, 1, 2, 0x3a9a3a],
                [6, 9, 1, 2, 1, 10, 0x3a9a3a],
                [1, 8, 5, 1, 1, 2, 0x2e7a2e],
                [11, 8, 5, 1, 1, 2, 0x2e7a2e],
                [6, 10, 5, 2, 1, 2, 0x4aaa44],
            ];
        case "dead":
            return [
                [5, 0, 5, 2, 7, 2, 0x3a2a24],
                [3, 5, 5, 2, 1, 1, 0x3a2a24],
                [2, 6, 5, 1, 2, 1, 0x3a2a24],
                [7, 4, 6, 3, 1, 1, 0x3a2a24],
                [9, 5, 6, 1, 2, 1, 0x3a2a24],
                [5, 7, 5, 1, 2, 1, 0x2a1e1a],
            ];
        default: // obsidian spire with lava veins
            return [
                [4, 0, 4, 4, 4, 4, 0x2a1e2e],
                [5, 4, 5, 3, 4, 2, 0x34263a],
                [5, 8, 5, 2, 3, 2, 0x2a1e2e],
                [4, 1, 7, 1, 2, 1, 0xff7a2a, 2.2],
                [7, 5, 5, 1, 2, 1, 0xff7a2a, 2.2],
            ];
    }
}

const TREES: Record<Biome, string[]> = {
    meadow: ["oak", "pine"],
    dunes: ["cactus", "palm"],
    frost: ["snowpine", "pine"],
    ember: ["dead", "spire"],
};

const decoCache = new Map<Biome, Geo[]>();
/** The biome's tree variants, then its rock (last). */
export function decoGeos(biome: Biome, rock: number): Geo[] {
    let g = decoCache.get(biome);
    if (!g) {
        const r = shade(rock, 1.05);
        const boulder: Box[] = [
            [3, 0, 3, 5, 3, 5, r],
            [4, 3, 4, 3, 2, 3, shade(r, 1.15)],
            [7, 0, 6, 3, 2, 3, shade(r, 0.85)],
            [2, 0, 7, 2, 1, 2, shade(r, 0.9)],
        ];
        decoCache.set(biome, (g = [...TREES[biome].map((t) => geo(tree(t))), geo(boulder)]));
    }
    return g;
}

// ---- Totem ---------------------------------------------------------------------------------------

const totemCache = new Map<number, Geo>();
export function totemGeo(tribe: number): Geo {
    let g = totemCache.get(tribe);
    if (!g) {
        const { primary: p, accent: a } = TRIBES[tribe];
        g = geo([
            [4, 0, 4, 4, 1, 4, STONE],
            [5, 1, 5, 2, 15, 2, WOOD],
            [4, 2, 4, 4, 3, 4, shade(p, 0.9)],
            [8, 3, 5, 1, 1, 1, 0xfff0c0, 2],
            [8, 3, 6, 1, 1, 1, 0xfff0c0, 2],
            [4, 6, 4, 4, 3, 4, 0x9a6a3a],
            [8, 7, 5, 1, 1, 2, a],
            [1, 10, 5, 10, 1, 2, p],
            [2, 11, 5, 8, 1, 2, a],
            [4, 12, 5, 4, 4, 2, 0xf2c23a, 1.6],
            [5, 16, 5, 2, 1, 2, 0xffe080, 2.2],
        ]);
        totemCache.set(tribe, g);
    }
    return g;
}
