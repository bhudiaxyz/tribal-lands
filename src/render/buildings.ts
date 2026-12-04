/**
 * Buildings — every settlement model: six levels, their cosmetic variants, the specialist
 * buildings, the tribe's totem and war banner, the Wonder, and the god's hand.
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
 *   - buildingGeo(model, tribe, era): roofs, banners and flags in the tribe's colours; walls,
 *     roofs and metal in the era's materials. Cached.
 *   - totemGeo(tribe, mood): the carved totem pole; its sun disc shows the tribe's alignment.
 *   - SMOKE_AT: where smoke leaves a model (view.ts). torchGeo(), TORCH_AT: the torch at each
 *     building's front corner, lit at night.
 *   - siteGeo(owner): a holy site's standing-stone circle; its altar stone glows in the holder's
 *     colour (-1: unheld, pale).
 *   - bannerGeo(tribe): the war banner. wonderGeo(tribe, stage): a Wonder in WONDER_STAGES
 *     construction stages. handGeo(fist): the god's hand cursor, open or clenched.
 *
 * Highlights
 *   - Footprints stay inside the cell's 12 × 12 voxels; +x is the front (doors face it).
 *   - The house of healing is marked by an herb garden and a green lamp, not by a cross.
 *
 * See also: render/voxel.ts (mesher, shapes), core/game.ts (roles), render/view.ts;
 * CONTRIBUTING.md "10. Characters and buildings".
 */
import { roleOf, type Building } from "../core/rules";
import { shadeHex as shade, TRIBES } from "../core/palette";
import { gable, geo, pyramid, ring, voxelHash, type Box, type Geo } from "./voxel";
import {
    CLAY,
    DARKWOOD,
    DOOR,
    EMBER,
    FLAME,
    GLOW_AMBER,
    GLOW_GOLD,
    GLOW_PALE,
    GOLD,
    SAGE,
    SANDSTONE,
    SLATE,
    SLATE_LO,
    SOIL,
    SPROUT,
    STEEL,
    STONE,
    TAN,
    THATCH,
    THATCH_LO,
    WHITE,
    WINDOW,
    WOOD,
} from "../core/colors";
import { forEra } from "./materials";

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
                ...pyramid(1, 0, 1, 10, 5, SANDSTONE, p, 2),
                [10, 0, 5, 1, 3, 2, DOOR],
                [5, 10, 5, 2, 2, 2, WOOD],
                [6, 12, 6, 1, 1, 1, a],
            ];
        case 1: // Mud hut, thatch
            return [
                [2, 0, 2, 8, 4, 8, 0xb08850],
                [9, 0, 5, 1, 3, 2, DOOR],
                ...pyramid(1, 4, 1, 10, 5, THATCH, THATCH_LO),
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
                [2, 0, 10, 6, 2, 2, TAN],
                [2, 0, 10, 6, 2, 1, CLAY],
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
                ...gable(0, 5, 1, 12, 10, SLATE, SLATE_LO),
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
                [3, 10, 3, 2, 1, 2, EMBER, 2],
            ];
        case "healer": // House of healing: white walls, green roof, herb garden, green lamps
            return [
                [1, 0, 2, 10, 5, 8, 0xf0ece0],
                [1, 0, 2, 10, 1, 8, 0x6aa06a],
                ...gable(0, 5, 1, 12, 10, SAGE, 0x3a7a4a),
                [11, 0, 5, 1, 3, 2, DOOR],
                [11, 3, 3, 1, 1, 1, 0x9affb0, 1.8],
                [11, 3, 8, 1, 1, 1, 0x9affb0, 1.8],
                [0, 6, 5, 1, 2, 2, 0x9affb0, 1.4],
                [2, 0, 0, 8, 1, 2, SOIL],
                ...[2, 4, 6, 8].map((x, i): Box => [x, 1, i % 2, 1, 1, 1, i % 2 ? 0xb08ae0 : SPROUT]),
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
                ...pyramid(2, 8, 2, 8, 4, THATCH, THATCH_LO),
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
                [5, 11, 5, 2, 1, 2, FLAME, 2],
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
/** A building in the tribe's colours and the era's materials (render/voxel.ts forEra). Cached. */
export function buildingGeo(model: BuildingModel, tribe: number, era = 0): Geo {
    const k = `${model}/${tribe}/${era}`;
    let g = buildingCache.get(k);
    if (!g) {
        const { primary: p, accent: a } = TRIBES[tribe];
        const level = LEVEL_MODELS.indexOf(model);
        const boxes = level >= 0 ? levelBoxes(level, p, a) : specialBoxes(model, p, a);
        buildingCache.set(k, (g = geo(forEra(boxes, era))));
    }
    return g;
}

/**
 * Where smoke leaves a building (macro voxels, as the boxes): the smoke hole of a tent, yurt, hut
 * or longhouse, the cottage's chimney, the armoury's forge. Others don't smoke.
 */
export const SMOKE_AT: Partial<Record<BuildingModel, [number, number, number]>> = {
    L0: [6.5, 13, 6.5],
    L1: [6, 10, 6],
    L2: [9, 11, 3],
    L3: [6, 8, 6],
    yurt: [6, 7, 6],
    armoury: [4, 11, 4],
};

/** Torch at a building's front corner (TORCH_AT, macro voxels), lit as night falls (view.ts). */
export const TORCH_AT: [number, number] = [12.6, 11.4];
let torch: Geo | null = null;
/** A torch post: the post lit, the flame glowing (the view scales its glow by the night). */
export function torchGeo(): Geo {
    return (torch ??= geo(
        [
            [0, 0, 0, 1, 6, 1, DARKWOOD],
            [0, 6, 0, 1, 1, 1, STEEL],
            [0, 7, 0, 1, 2, 1, FLAME, 2.4],
        ],
        0.5,
        0.5
    ));
}

// ---- Totem ---------------------------------------------------------------------------------------

/** The totem's sun disc by alignment mood: 0 neutral gold, 1 benevolent white-gold, 2 wrathful red. */
const SUN = [
    [GOLD, GLOW_GOLD],
    [GLOW_PALE, WHITE],
    [0xc0201a, 0xff5030],
];
const totemCache = new Map<string, Geo>();
/** The carved totem pole; its sun disc shows the tribe's alignment (mood, see SUN). */
export function totemGeo(tribe: number, mood = 0): Geo {
    const k = `${tribe}/${mood}`;
    let g = totemCache.get(k);
    if (!g) {
        const { primary: p, accent: a } = TRIBES[tribe];
        const [disc, crown] = SUN[mood];
        g = geo([
            [4, 0, 4, 4, 1, 4, STONE],
            [5, 1, 5, 2, 15, 2, WOOD],
            [4, 2, 4, 4, 3, 4, shade(p, 0.9)],
            [8, 3, 5, 1, 1, 1, mood === 2 ? 0xff4020 : GLOW_PALE, 2],
            [8, 3, 6, 1, 1, 1, mood === 2 ? 0xff4020 : GLOW_PALE, 2],
            [4, 6, 4, 4, 3, 4, TAN],
            [8, 7, 5, 1, 1, 2, a],
            [1, 10, 5, 10, 1, 2, p],
            [2, 11, 5, 8, 1, 2, a],
            [4, 12, 5, 4, 4, 2, disc, mood === 1 ? 2.2 : 1.6],
            [5, 16, 5, 2, 1, 2, crown, 2.2],
        ]);
        totemCache.set(k, g);
    }
    return g;
}

// ---- Holy site ----

const siteCache = new Map<number, Geo>();
/** A holy site: six standing stones round an altar whose stone glows in the holder's colour. */
export function siteGeo(owner: number): Geo {
    let g = siteCache.get(owner);
    if (!g) {
        const glow = owner < 0 ? GLOW_PALE : TRIBES[owner].primary;
        const stones: [number, number, number][] = [
            [1, 5, 7],
            [10, 5, 6],
            [3, 1, 6],
            [8, 1, 7],
            [3, 10, 5],
            [8, 10, 6],
        ];
        g = geo([
            ...stones.flatMap(([x, z, h]): Box[] => [
                [x, 0, z, 1, h, 2, shade(STONE, 0.9 + 0.04 * (h - 5))],
                [x, h, z, 1, 1, 1, SLATE],
            ]),
            [4, 0, 4, 4, 2, 4, shade(STONE, 0.8)],
            [5, 2, 5, 2, 1, 2, glow, owner < 0 ? 1.2 : 2.2],
        ]);
        siteCache.set(owner, g);
    }
    return g;
}

// ---- Scaffolding ---------------------------------------------------------------------------------

let scaffoldCache: Geo | null = null;
/** Scaffolding round a settlement that has just grown a level: corner poles, plank rings, braces. */
export function scaffoldGeo(): Geo {
    if (scaffoldCache) return scaffoldCache;
    const W = 14,
        boxes: Box[] = [];
    for (const [x, z] of [
        [0, 0],
        [W - 1, 0],
        [0, W - 1],
        [W - 1, W - 1],
    ])
        boxes.push([x, 0, z, 1, 16, 1, DARKWOOD]);
    for (const y of [5, 10, 15]) {
        const c = shade(WOOD, 0.92 + 0.03 * (y / 5));
        boxes.push(
            [1, y, 0, W - 2, 1, 1, c],
            [1, y, W - 1, W - 2, 1, 1, c],
            [0, y, 1, 1, 1, W - 2, c],
            [W - 1, y, 1, 1, 1, W - 2, c]
        );
    }
    // A brace up each front face, in steps (voxels don't run diagonally).
    for (let k = 0; k < 5; k++)
        boxes.push(
            [2 + k * 2, 1 + k * 2, 0, 2, 1, 1, shade(WOOD, 0.8)],
            [2 + k * 2, 1 + k * 2, W - 1, 2, 1, 1, shade(WOOD, 0.8)]
        );
    return (scaffoldCache = geo(boxes, W / 2, W / 2));
}

// ---- War banner ----------------------------------------------------------------------------------

const bannerCache = new Map<number, Geo>();
/** A tall war banner on a pole: the tribe's colours, a gold finial, a stone foot. */
export function bannerGeo(tribe: number): Geo {
    let g = bannerCache.get(tribe);
    if (!g) {
        const { primary: p, accent: a } = TRIBES[tribe];
        g = geo([
            [5, 0, 5, 2, 1, 2, STONE],
            [6, 1, 6, 1, 18, 1, DARKWOOD],
            [7, 11, 6, 5, 7, 1, p],
            [7, 13, 6, 5, 1, 1, a],
            [8, 14, 6, 3, 2, 1, a],
            [7, 10, 6, 1, 1, 1, p],
            [11, 10, 6, 1, 1, 1, p],
            [6, 19, 6, 1, 1, 1, GOLD, 1.8],
        ]);
        bannerCache.set(tribe, g);
    }
    return g;
}

// ---- Wonder --------------------------------------------------------------------------------------

/** Construction stages a wonder shows (0 = just founded, 4 = all but the capstone, 5 = complete). */
export const WONDER_STAGES = 6;
const wonderCache = new Map<string, Geo>();
/**
 * A wonder: a stepped ziggurat filling its 3 × 3 site (36 × 36 macro voxels), rising tier by tier
 * with timber scaffolding round the tier being built, crowned by a golden shrine and a flame.
 */
export function wonderGeo(tribe: number, stage: number): Geo {
    const k = `${tribe}/${stage}`;
    let g = wonderCache.get(k);
    if (!g) {
        const { primary: p, accent: a } = TRIBES[tribe];
        const boxes: Box[] = [];
        const tiers: [number, number, number][] = [
            [1, 34, 5],
            [5, 26, 5],
            [9, 18, 5],
            [13, 10, 5],
        ];
        tiers.forEach(([o, w, h], i) => {
            const y = i * 5;
            if (i <= stage - 1 || stage >= 5) {
                boxes.push([o, y, o, w, h, w, i % 2 ? shade(STONE, 1.06) : STONE]);
                boxes.push([o, y + h - 1, o, w, 1, w, shade(STONE, 0.82)]);
                // A stair up the front, and banners on the corners.
                boxes.push([o + w - 1, y, 16, 1, h, 4, shade(STONE, 0.9)]);
                boxes.push([o, y + 1, o, 1, 3, 1, p], [o, y + 1, o + w - 1, 1, 3, 1, a]);
            } else if (i === stage) {
                // Scaffolding round the tier being built.
                for (const [sx, sz] of [
                    [o, o],
                    [o + w - 1, o],
                    [o, o + w - 1],
                    [o + w - 1, o + w - 1],
                ])
                    boxes.push([sx, y, sz, 1, h + 2, 1, WOOD]);
                boxes.push([o, y + 2, o, w, 1, 1, DARKWOOD], [o, y + 2, o + w - 1, w, 1, 1, DARKWOOD]);
                boxes.push([o + 2, y, o + 2, w - 4, 2, w - 4, shade(STONE, 0.95)]);
            }
        });
        if (stage >= 5) {
            boxes.push(...pyramid(14, 20, 14, 8, 3, GOLD, shade(GOLD, 0.85)));
            boxes.push([17, 23, 17, 2, 2, 2, GLOW_AMBER, 2.6]);
        }
        g = geo(boxes, 18, 18);
        wonderCache.set(k, g);
    }
    return g;
}

// ---- Hand of god (the cursor) --------------------------------------------------------------------

/**
 * The god's hand, palm down: open (hovering) or clenched (sculpting, striking). Pale gold flesh
 * with a glowing rim on the knuckles and fingertips.
 */
export function handGeo(fist: boolean): Geo {
    const skin = 0xf2d6a0,
        rim = 0xffe8a0;
    const boxes: Box[] = [
        [3, 4, 3, 6, 2, 6, skin],
        [4, 6, 4, 4, 3, 4, shade(skin, 0.92)],
        [5, 9, 5, 2, 3, 2, 0xd8c090],
    ];
    if (fist) {
        boxes.push([3, 2, 3, 6, 2, 6, shade(skin, 0.95)], [3, 2, 9, 6, 1, 1, rim, 1.6]);
        boxes.push([1, 3, 4, 2, 2, 3, skin], [1, 2, 4, 1, 1, 1, rim, 1.6]);
    } else {
        // Four fingers reaching down and forward, and a thumb out to the side.
        for (const z of [3, 5, 7])
            boxes.push([3, 1, z, 1, 3, 1, skin], [3, 0, z, 1, 1, 1, rim, 1.6], [8, 1, z, 1, 3, 1, skin]);
        boxes.push([9, 0, 4, 1, 1, 1, rim, 1.6]);
        boxes.push([1, 3, 8, 2, 1, 2, skin], [0, 3, 9, 1, 1, 1, rim, 1.6]);
    }
    return geo(boxes);
}
