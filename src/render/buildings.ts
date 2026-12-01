/**
 * Buildings — every settlement model: six levels, their cosmetic variants, the specialist
 * buildings, and the tribe's totem.
 *
 * Purpose
 *   Box lists in macro voxels (BV, twelve per cell), meshed once per (model, tribe) into shared
 *   micro-voxel geometry by render/voxel.ts, so the view draws each as one InstancedMesh.
 *
 * Operations
 *   - BUILDING_MODELS: every model id, in instancing order: L0..L5 (tent, hut, cottage,
 *     longhouse, keep, castle), the variants yurt (for a tent) and shed (for a hut), and the
 *     specialist roles from core/game.ts ROLES: temple, armoury, healer (house of healing),
 *     granary, tower (watchtower).
 *   - buildingModel(b): which model a building shows: its role's once it has one (roleOf), else
 *     its level's, about 40% of tents and huts showing their variant (fixed per cell).
 *   - buildingGeo(model, tribe): roofs, banners and flags in the tribe's colours. Cached.
 *   - totemGeo(tribe): the carved totem pole with its sun disc.
 *
 * Highlights
 *   - Footprints stay inside the cell's 12 × 12 voxels; +x is the front (doors face it).
 *   - The house of healing is marked by an herb garden and a green lamp, not by a cross.
 *
 * See also: render/voxel.ts (mesher, shapes), core/game.ts (roles), render/view.ts;
 * CONTRIBUTING.md "10. Characters and buildings".
 */
import { roleOf, type Building } from "../core/game";
import { shadeHex as shade, TRIBES } from "../core/palette";
import {
    DARKWOOD,
    DOOR,
    gable,
    geo,
    GOLD,
    pyramid,
    ring,
    STEEL,
    STONE,
    voxelHash,
    WINDOW,
    WOOD,
    type Box,
    type Geo,
} from "./voxel";

export const BUILDING_MODELS = [
    "L0",
    "L1",
    "L2",
    "L3",
    "L4",
    "L5",
    "yurt",
    "shed",
    "temple",
    "armoury",
    "healer",
    "granary",
    "tower",
] as const;
export type BuildingModel = (typeof BUILDING_MODELS)[number];
const LEVEL_MODELS: BuildingModel[] = ["L0", "L1", "L2", "L3", "L4", "L5"];

export function buildingModel(b: Building): BuildingModel {
    const role = roleOf(b);
    if (role !== "home") return role;
    if (b.level < 2 && voxelHash(b.x, 4, b.y) < 0.4) return b.level ? "shed" : "yurt";
    return LEVEL_MODELS[b.level];
}

/** The six settlement levels: tent, hut, cottage, longhouse, keep, castle. */
function levelBoxes(level: number, p: number, a: number): Box[] {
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

/** Variants and specialist buildings. */
function specialBoxes(model: BuildingModel, p: number, a: number): Box[] {
    const pd = shade(p, 0.75);
    switch (model) {
        case "yurt": // Round felt tent with a painted band
            return [
                [2, 0, 3, 8, 3, 6, 0xe8dcc0],
                [3, 0, 2, 6, 3, 8, 0xe8dcc0],
                [2, 1, 3, 8, 1, 6, p],
                [3, 1, 2, 6, 1, 8, p],
                ...pyramid(2, 3, 2, 8, 3, 0xd8ccb0, 0xc8bca0),
                [5, 6, 5, 2, 1, 2, WOOD],
                [10, 0, 5, 1, 2, 2, DOOR],
            ];
        case "shed": // Timber lean-to, woodpile and chopping stump
            return [
                [2, 0, 2, 8, 4, 7, WOOD],
                [2, 0, 2, 8, 1, 7, DARKWOOD],
                [2, 2, 2, 8, 1, 7, shade(WOOD, 0.85)],
                [1, 5, 1, 10, 1, 4, 0x6a5a40],
                [1, 4, 5, 10, 1, 5, 0x7a6a48],
                [10, 0, 4, 1, 3, 2, DOOR],
                [2, 0, 10, 6, 2, 2, 0x9a6a3a],
                [2, 0, 10, 6, 2, 1, 0xc8a070],
                [9, 0, 10, 2, 1, 2, WOOD],
                [10, 1, 10, 1, 2, 1, STEEL],
            ];
        case "temple": // Stepped stone platform, marble shrine, golden roof and eternal flame
            return [
                [1, 0, 1, 10, 2, 10, STONE],
                [11, 0, 4, 1, 1, 4, STONE],
                [2, 2, 2, 8, 2, 8, shade(STONE, 0.92)],
                [3, 4, 3, 6, 3, 6, 0xeee6d4],
                [3, 4, 3, 1, 3, 1, 0xd8d0c0],
                [8, 4, 3, 1, 3, 1, 0xd8d0c0],
                [3, 4, 8, 1, 3, 1, 0xd8d0c0],
                [8, 4, 8, 1, 3, 1, 0xd8d0c0],
                [9, 4, 5, 1, 2, 2, DOOR],
                [9, 5, 3, 1, 2, 1, p],
                [9, 5, 8, 1, 2, 1, p],
                ...pyramid(2, 7, 2, 8, 3, GOLD, shade(GOLD, 0.82)),
                [5, 10, 5, 2, 1, 2, 0xff9a3a, 2.4],
            ];
        case "armoury": // Stone hall, iron roof, painted shields, spear rack, glowing forge
            return [
                [1, 0, 2, 10, 5, 8, STONE],
                [1, 0, 2, 10, 1, 8, shade(STONE, 0.78)],
                ...gable(0, 5, 1, 12, 10, 0x5a6270, 0x4a525e),
                [11, 0, 5, 1, 3, 2, DOOR],
                [11, 2, 2, 1, 2, 2, p],
                [11, 2, 8, 1, 2, 2, p],
                [11, 2, 3, 1, 1, 1, a],
                [11, 2, 8, 1, 1, 1, a],
                [2, 0, 11, 1, 3, 1, WOOD],
                [8, 0, 11, 1, 3, 1, WOOD],
                [2, 3, 11, 7, 1, 1, WOOD],
                ...[3, 5, 7].map((x): Box => [x, 0, 11, 1, 4, 1, shade(STEEL, 0.8)]),
                [3, 6, 3, 2, 4, 2, STONE],
                [3, 10, 3, 2, 1, 2, 0xff7a2a, 2],
            ];
        case "healer": // House of healing: white walls, green roof, herb garden, green lamps
            return [
                [1, 0, 2, 10, 5, 8, 0xf0ece0],
                [1, 0, 2, 10, 1, 8, 0x6aa06a],
                ...gable(0, 5, 1, 12, 10, 0x4a8a5a, 0x3a7a4a),
                [11, 0, 5, 1, 3, 2, DOOR],
                [11, 3, 3, 1, 1, 1, 0x9affb0, 1.8],
                [11, 3, 8, 1, 1, 1, 0x9affb0, 1.8],
                [0, 6, 5, 1, 2, 2, 0x9affb0, 1.4],
                [2, 0, 0, 8, 1, 2, 0x5a3a22],
                ...[2, 4, 6, 8].map((x, i): Box => [x, 1, i % 2, 1, 1, 1, i % 2 ? 0xb08ae0 : 0x5ab84a]),
                ...[3, 5, 7].map((x, i): Box => [x, 1, (i + 1) % 2, 1, 1, 1, 0x4aa040]),
            ];
        case "granary": // Silo on stilts against rats, conical thatch, sacks of grain
            return [
                ...[3, 8].flatMap((x): Box[] => [3, 8].map((z): Box => [x, 0, z, 1, 2, 1, WOOD])),
                [2, 2, 2, 8, 1, 8, DARKWOOD],
                [3, 3, 2, 6, 5, 8, 0xc8a060],
                [2, 3, 3, 8, 5, 6, 0xc8a060],
                [2, 5, 3, 8, 1, 6, shade(0xc8a060, 0.8)],
                [3, 5, 2, 6, 1, 8, shade(0xc8a060, 0.8)],
                ...pyramid(2, 8, 2, 8, 4, 0xd8b050, 0xc09840),
                [10, 3, 5, 1, 2, 2, DOOR],
                [10, 0, 9, 2, 2, 2, 0xd8c8a0],
                [9, 0, 10, 1, 1, 2, 0xd8c8a0],
                [5, 12, 5, 2, 1, 2, p],
            ];
        case "tower": // Watchtower: braced timber legs, platform, beacon, roof and flag
            return [
                ...[3, 8].flatMap((x): Box[] => [3, 8].map((z): Box => [x, 0, z, 1, 10, 1, WOOD])),
                [3, 4, 3, 6, 1, 1, DARKWOOD],
                [3, 4, 8, 6, 1, 1, DARKWOOD],
                [3, 7, 3, 1, 1, 6, DARKWOOD],
                [8, 7, 3, 1, 1, 6, DARKWOOD],
                [2, 10, 2, 8, 1, 8, WOOD],
                ...ring(2, 11, 2, 8, 1, DARKWOOD),
                ...[2, 9].flatMap((x): Box[] => [2, 9].map((z): Box => [x, 11, z, 1, 3, 1, DARKWOOD])),
                [5, 11, 5, 2, 1, 2, 0xffb04a, 2],
                ...pyramid(2, 14, 2, 8, 4, p, pd),
                [5, 18, 5, 1, 3, 1, DARKWOOD],
                [6, 19, 5, 3, 2, 1, a],
                [9, 0, 6, 1, 10, 1, 0x8a6a40],
            ];
        default:
            return [];
    }
}

const buildingCache = new Map<string, Geo>();
export function buildingGeo(model: BuildingModel, tribe: number): Geo {
    const k = `${model}/${tribe}`;
    let g = buildingCache.get(k);
    if (!g) {
        const { primary: p, accent: a } = TRIBES[tribe];
        const level = LEVEL_MODELS.indexOf(model);
        buildingCache.set(k, (g = geo(level >= 0 ? levelBoxes(level, p, a) : specialBoxes(model, p, a))));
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
