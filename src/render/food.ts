/**
 * Food — the foraging patches of each biome: mushrooms, berries, herbs and root crops, as voxel models.
 *
 * Purpose
 *   Food is its own thing, not scenery: a food patch (core/world.ts DECO_FOOD) never blocks
 *   building, and every patch within ADJ cells of a settlement makes it grow faster (core/game.ts
 *   FOOD_GROWTH, up to FOOD_MAX patches). These are the models the view instances for them.
 *
 * Operations
 *   - foodGeos(biome): the biome's foods, macro-voxel boxes (BV) meshed into micro-voxel
 *     geometry by render/voxel.ts, cached per biome. Fruit, herbs and fungi, and root crops
 *     (leafy tops above the soil, the root showing at the crown):
 *       meadow  field mushrooms, raspberries, a herb patch, strawberries · carrots, potatoes, turnips
 *       dunes   fig shrub, date palm, melon vine, desert sage · onions, sweet potatoes
 *       frost   lingonberries, cloudberries, snowcap mushrooms, juniper berries · beets, swedes
 *       ember   fire peppers, cinder beans, ash truffles, ash millet · ember-root, ash yams (glowing, HDR)
 *   - FOOD_NAMES: display names, in the same order (How to play's Food carousel).
 *
 * Highlights
 *   - Bright fruit and caps, so a patch reads at a glance against the land.
 *
 * See also: render/nature.ts (scenery), render/view.ts (layDecor), core/game.ts (neighbours, grow);
 * CONTRIBUTING.md "9. Look and feel".
 */
import type { Biome } from "../core/world";
import { geo, type Box, type Geo } from "./voxel";
import {
    AMBER,
    CHAR,
    EMBER,
    EVERGREEN,
    FROND,
    GOLD,
    HEATHER,
    LEAF,
    LEAF_LO,
    LOAM,
    PALM,
    SAGE,
    SHADE_LEAF,
    SNOW,
    SOIL,
    SPROUT,
    STALK,
    TAN,
    WHITE,
    WOOD,
} from "../core/colors";

/** Food patches: what the tribes forage. Small, centred on (6, 6), bright enough to spot. */
function food(kind: string): Box[] {
    switch (kind) {
        case "mushrooms": // a ring of brown field mushrooms
            return [
                [4, 0, 4, 1, 1, 1, 0xf0e4d0],
                [3, 1, 3, 3, 1, 3, TAN],
                [7, 0, 5, 1, 1, 1, 0xf0e4d0],
                [6, 1, 4, 3, 1, 3, 0xa87a48],
                [5, 0, 8, 1, 1, 1, 0xf0e4d0],
                [4, 1, 7, 3, 1, 2, LOAM],
            ];
        case "berries": // raspberry canes heavy with fruit
            return [
                [4, 0, 4, 4, 3, 4, LEAF_LO],
                [5, 3, 5, 2, 1, 2, LEAF],
                [4, 1, 4, 1, 1, 1, 0xd8304a],
                [7, 2, 5, 1, 1, 1, 0xe8405a],
                [5, 2, 7, 1, 1, 1, 0xd8304a],
                [7, 1, 7, 1, 1, 1, 0xc82a40],
                [4, 2, 6, 1, 1, 1, 0xe8405a],
            ];
        case "herbs": // a herb patch: sage, chives and chamomile
            return [
                [3, 0, 4, 6, 1, 4, SOIL],
                [3, 1, 4, 1, 2, 1, 0x7aa860],
                [5, 1, 5, 1, 3, 1, 0x4a9a40],
                [7, 1, 4, 1, 2, 1, 0x7aa860],
                [4, 1, 7, 1, 2, 1, 0x4a9a40],
                [8, 1, 6, 1, 2, 1, 0x7aa860],
                [5, 4, 5, 1, 1, 1, 0xb080e0],
                [8, 3, 6, 1, 1, 1, WHITE],
                [4, 3, 7, 1, 1, 1, 0xf8e060],
            ];
        case "strawberries": // runners in the soil, red fruit and a white flower
            return [
                [3, 0, 3, 6, 1, 6, SOIL],
                [3, 1, 4, 2, 1, 2, LEAF],
                [7, 1, 3, 2, 1, 2, LEAF],
                [5, 1, 7, 2, 1, 2, LEAF],
                [4, 1, 6, 1, 1, 1, 0xe8202a],
                [8, 1, 5, 1, 1, 1, 0xf03040],
                [6, 1, 8, 1, 1, 1, 0xe8202a],
                [7, 2, 4, 1, 1, 1, WHITE],
            ];
        // ---- Root crops: leafy tops above the soil, the root showing at the crown ----
        case "carrots":
            return [
                [3, 0, 3, 6, 1, 6, SOIL],
                ...[
                    [3, 3],
                    [6, 4],
                    [4, 7],
                    [7, 7],
                ].flatMap(([x, z]): Box[] => [
                    [x, 0, z, 1, 1, 1, 0xf08a2a],
                    [x, 1, z, 1, 2, 1, SPROUT],
                    [x - 1, 2, z, 1, 1, 1, 0x6ac85a],
                ]),
            ];
        case "potatoes":
            return [
                [3, 0, 3, 6, 1, 6, SOIL],
                [4, 1, 4, 4, 2, 4, 0x4a8a3a],
                [5, 3, 5, 2, 1, 2, 0x5aa04a],
                [3, 0, 5, 1, 1, 1, 0xc89a5a],
                [8, 0, 4, 1, 1, 1, 0xb88a4a],
                [6, 0, 8, 1, 1, 1, 0xc89a5a],
            ];
        case "turnips":
            return [
                [3, 0, 3, 6, 1, 6, SOIL],
                ...[
                    [4, 4],
                    [7, 6],
                ].flatMap(([x, z]): Box[] => [
                    [x, 0, z, 2, 1, 2, 0xf0ece4],
                    [x, 1, z, 2, 1, 2, HEATHER],
                    [x, 2, z, 1, 2, 1, SPROUT],
                    [x + 1, 2, z + 1, 1, 1, 1, 0x6ac85a],
                ]),
            ];
        case "onions":
            return [
                [3, 0, 3, 6, 1, 6, 0xb89060],
                ...[
                    [4, 4],
                    [7, 5],
                    [5, 7],
                ].flatMap(([x, z]): Box[] => [
                    [x, 0, z, 1, 1, 1, 0xf4ead0],
                    [x, 1, z, 1, 3, 1, 0x6aa850],
                ]),
            ];
        case "sweetpotatoes":
            return [
                [3, 0, 4, 6, 1, 4, 0xb89060],
                [4, 1, 4, 4, 1, 3, 0x5a8a3a],
                [3, 0, 3, 2, 1, 1, 0xc8504a],
                [7, 0, 7, 2, 1, 1, 0xd8604a],
            ];
        case "beets":
            return [
                [3, 0, 3, 6, 1, 6, 0x4a3a30],
                ...[
                    [4, 4],
                    [7, 6],
                ].flatMap(([x, z]): Box[] => [
                    [x, 0, z, 2, 1, 2, 0x8a1a3a],
                    [x, 1, z, 1, 2, 1, 0x3a7a3a],
                    [x + 1, 1, z, 1, 2, 1, 0xa02a4a],
                ]),
            ];
        case "swedes":
            return [
                [3, 0, 3, 6, 1, 6, 0x4a3a30],
                [4, 0, 4, 3, 2, 3, 0xd8b870],
                [4, 1, 4, 3, 1, 3, 0x8a5aa0],
                [5, 2, 5, 1, 2, 1, SAGE],
            ];
        case "ashyams":
            return [
                [3, 0, 3, 6, 1, 6, CHAR],
                [4, 0, 4, 3, 1, 2, 0x6a5a52],
                [7, 0, 6, 2, 1, 2, 0x5a4a44],
                [5, 1, 5, 1, 1, 1, 0x4a5a3a],
                [4, 0, 5, 1, 1, 1, EMBER, 1.6],
            ];
        // ---- Fruit, herbs and fungi ----
        case "figs":
            return [
                [5, 0, 5, 2, 2, 2, WOOD],
                [3, 2, 3, 6, 3, 6, 0x5a8a3a],
                [3, 3, 4, 1, 1, 1, 0x6a2a5a],
                [8, 3, 6, 1, 1, 1, 0x7a3a6a],
                [5, 4, 8, 1, 1, 1, 0x6a2a5a],
            ];
        case "dates": // a young date palm, clusters of fruit under the fronds
            return [
                [5, 0, 5, 2, 3, 2, PALM],
                [3, 3, 5, 6, 1, 2, FROND],
                [5, 3, 3, 2, 1, 6, FROND],
                [4, 2, 4, 1, 1, 1, 0x8a4a1a],
                [7, 2, 6, 1, 1, 1, 0xa05a2a],
                [5, 2, 7, 1, 1, 1, 0x8a4a1a],
            ];
        case "melons": // a melon vine sprawling on the sand
            return [
                [3, 0, 5, 7, 1, 1, 0x4a8a3a],
                [5, 0, 3, 1, 1, 6, 0x4a8a3a],
                [3, 0, 6, 3, 2, 3, 0x5aa04a],
                [3, 1, 6, 3, 1, 1, 0x3a7a30],
                [7, 0, 3, 2, 2, 2, 0x6ab05a],
            ];
        case "sage":
            return [
                [4, 0, 4, 4, 2, 4, 0x8aa08a],
                [5, 2, 5, 2, 1, 2, 0x9ab09a],
                [4, 2, 4, 1, 1, 1, 0xb090d0],
                [7, 1, 7, 1, 1, 1, 0xb090d0],
            ];
        case "lingonberries":
            return [
                [3, 0, 4, 6, 1, 4, 0x2e5a3a],
                [4, 1, 4, 1, 1, 1, 0xd8202a],
                [6, 1, 5, 1, 1, 1, 0xe8303a],
                [8, 1, 6, 1, 1, 1, 0xd8202a],
                [5, 1, 7, 1, 1, 1, 0xe8303a],
            ];
        case "cloudberries": // amber berries on low leaves
            return [
                [3, 0, 4, 6, 1, 4, SHADE_LEAF],
                [4, 1, 4, 1, 1, 1, AMBER],
                [7, 1, 5, 1, 1, 1, 0xf8b84a],
                [5, 1, 7, 1, 1, 1, AMBER],
                [8, 1, 7, 1, 1, 1, 0xf8b84a],
            ];
        case "snowcaps": // pale mushrooms pushing through the snow
            return [
                [4, 0, 4, 1, 2, 1, 0xe8e0d8],
                [3, 2, 3, 3, 1, 3, 0xf4f0ea],
                [7, 0, 6, 1, 1, 1, 0xe8e0d8],
                [6, 1, 5, 3, 1, 3, 0xd8d0c8],
            ];
        case "juniper":
            return [
                [4, 0, 4, 4, 3, 4, EVERGREEN],
                [5, 3, 5, 2, 1, 2, SNOW],
                [4, 1, 4, 1, 1, 1, 0x3a5ad0],
                [7, 2, 6, 1, 1, 1, 0x4a6ae0],
                [5, 1, 7, 1, 1, 1, 0x3a5ad0],
            ];
        case "firepeppers":
            return [
                [5, 0, 5, 2, 2, 2, 0x3a5a2a],
                [4, 2, 4, 4, 1, 4, 0x4a6a30],
                [4, 1, 4, 1, 2, 1, 0xff5a1a, 1.4],
                [7, 1, 6, 1, 2, 1, 0xffa01a, 1.4],
                [5, 1, 7, 1, 2, 1, 0xff3a1a, 1.4],
            ];
        case "cinderbeans": // bean vines, the pods tipped with a spark
            return [
                [4, 0, 4, 1, 4, 1, STALK],
                [7, 0, 6, 1, 3, 1, STALK],
                [5, 2, 4, 1, 2, 1, 0x8a3a5a],
                [6, 1, 6, 1, 2, 1, 0xa04a6a],
                [4, 4, 4, 1, 1, 1, EMBER, 1.5],
            ];
        case "ashmillet": // grain ripening in the ash
            return [
                [3, 0, 4, 6, 1, 4, CHAR],
                [4, 1, 4, 1, 3, 1, 0x8a7a5a],
                [6, 1, 5, 1, 4, 1, 0x9a8a6a],
                [8, 1, 6, 1, 3, 1, 0x8a7a5a],
                [5, 1, 7, 1, 3, 1, 0x9a8a6a],
                [6, 5, 5, 1, 1, 1, 0xffc060, 1.4],
                [4, 4, 4, 1, 1, 1, 0xe8b050],
            ];
        case "truffles": // ash truffles: dark lumps with a golden glint
            return [
                [4, 0, 4, 2, 1, 2, 0x3a2e28],
                [7, 0, 5, 2, 1, 2, 0x2e2420],
                [5, 0, 7, 2, 1, 1, 0x3a2e28],
                [4, 1, 4, 1, 1, 1, GOLD, 1.6],
            ];
        default: // ember-root: glowing tubers breaking the cinders
            return [
                [4, 0, 4, 4, 1, 4, CHAR],
                [5, 1, 5, 1, 2, 1, 0x5a7a3a],
                [4, 0, 5, 2, 1, 1, EMBER, 1.8],
                [6, 0, 7, 2, 1, 1, 0xffa04a, 1.8],
            ];
    }
}

const FOODS: Record<Biome, string[]> = {
    meadow: ["mushrooms", "berries", "herbs", "strawberries", "carrots", "potatoes", "turnips"],
    dunes: ["figs", "dates", "melons", "sage", "onions", "sweetpotatoes"],
    frost: ["lingonberries", "cloudberries", "snowcaps", "juniper", "beets", "swedes"],
    ember: ["firepeppers", "cinderbeans", "truffles", "ashmillet", "emberroot", "ashyams"],
};

export const FOOD_NAMES: Record<Biome, string[]> = {
    meadow: ["Field mushrooms", "Raspberries", "Herb patch", "Strawberries", "Carrots", "Potatoes", "Turnips"],
    dunes: ["Fig shrub", "Date palm", "Melon vine", "Desert sage", "Onions", "Sweet potatoes"],
    frost: ["Lingonberries", "Cloudberries", "Snowcap mushrooms", "Juniper berries", "Beets", "Swedes"],
    ember: ["Fire peppers", "Cinder beans", "Ash truffles", "Ash millet", "Ember-root", "Ash yams"],
};

const cache = new Map<Biome, Geo[]>();
export function foodGeos(biome: Biome): Geo[] {
    let g = cache.get(biome);
    if (!g) cache.set(biome, (g = FOODS[biome].map((f) => geo(food(f)))));
    return g;
}
