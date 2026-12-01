/**
 * Nature — the voxel trees, undergrowth and boulders of each biome (food: render/food.ts).
 *
 * Purpose
 *   Box lists in macro voxels (BV, twelve per cell), meshed once per biome into shared
 *   micro-voxel geometry by render/voxel.ts, so the view draws each variety as one InstancedMesh.
 *
 * Operations
 *   - natureGeos(biome, rock): { trees, flora, rocks }, four varieties each, cached per biome;
 *     NATURE_NAMES has their display names.
 *       meadow  oak, pine, birch, apple · flowers, fern, berry bush, toadstools · boulder, slab, standing stone, scree
 *       dunes   cactus, palm, acacia, joshua tree · dry shrub, aloe, desert bloom, pebbles · …
 *       frost   snow pine, fir, snow birch, larch · heather, snow shrub, ice crystals, frost fern · snow-capped stones
 *       ember   dead tree, obsidian spire, burnt pine, ash tree · glowcap fungus, fire flower, ash shrub, embers · basalt with lava veins
 *   Trees and boulders fill a cell (DECO_TREE / DECO_ROCK block building); undergrowth (DECO_FLORA)
 *   is small, sits off-centre and never blocks building (core/world.ts).
 *
 * Highlights
 *   - Rock colours come from the biome palette, so stones match the terrain's rock bands.
 *   - Glowing voxels (lava veins, glowcaps, embers, ice) are HDR and bloom.
 *
 * See also: render/voxel.ts (mesher, shapes), render/view.ts (layDecor); CONTRIBUTING.md "9. Look and feel".
 */
import { shadeHex as shade } from "../core/palette";
import type { Biome } from "../core/world";
import { geo, pyramid, WOOD, type Box, type Geo } from "./voxel";

const LEAF = 0x4a9a34,
    LEAF_HI = 0x5aae3e,
    LEAF_LO = 0x3e8a2c,
    BIRCH = 0xe8e4dc,
    SNOW = 0xf4f8ff,
    CHAR = 0x2a2420,
    EMBER = 0xff7a2a;

// ---- Trees ---------------------------------------------------------------------------------------

function tree(kind: string): Box[] {
    switch (kind) {
        case "oak":
            return [
                [5, 0, 5, 2, 4, 2, WOOD],
                [2, 4, 2, 8, 4, 8, LEAF],
                [3, 8, 3, 6, 2, 6, LEAF_HI],
                [1, 5, 4, 1, 2, 3, LEAF_LO],
                [10, 5, 5, 1, 2, 3, LEAF_LO],
            ];
        case "pine":
            return [[5, 0, 5, 2, 3, 2, WOOD], ...pyramid(2, 3, 2, 8, 4, 0x2f6a3a, 0x3a7a42, 2)];
        case "birch":
            return [
                [5, 0, 5, 2, 9, 2, BIRCH],
                [5, 2, 5, 1, 1, 1, 0x2a2a2a],
                [6, 5, 6, 1, 1, 1, 0x2a2a2a],
                [5, 7, 6, 1, 1, 1, 0x2a2a2a],
                [3, 7, 3, 6, 3, 6, 0x8ac850],
                [4, 10, 4, 4, 2, 4, 0x9ad85a],
                [2, 8, 5, 1, 2, 2, 0x7ab844],
                [9, 6, 5, 1, 2, 2, 0x7ab844],
            ];
        case "apple":
            return [
                [5, 0, 5, 2, 3, 2, WOOD],
                [2, 3, 2, 8, 4, 8, LEAF],
                [3, 7, 3, 6, 1, 6, LEAF_HI],
                [2, 5, 4, 1, 1, 1, 0xd83a2a],
                [9, 4, 6, 1, 1, 1, 0xd83a2a],
                [5, 6, 2, 1, 1, 1, 0xd83a2a],
                [6, 4, 9, 1, 1, 1, 0xe85a2a],
                [4, 7, 7, 1, 1, 1, 0xd83a2a],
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
                [6, 8, 6, 1, 1, 1, 0x7a5a2a],
            ];
        case "acacia":
            return [
                [5, 0, 5, 1, 4, 1, 0x8a6a4a],
                [6, 4, 5, 1, 2, 1, 0x8a6a4a],
                [3, 6, 5, 3, 1, 1, 0x8a6a4a],
                [7, 6, 5, 3, 1, 1, 0x8a6a4a],
                [0, 7, 3, 12, 1, 6, 0x6a8a3a],
                [2, 8, 2, 8, 1, 8, 0x7a9a44],
            ];
        case "joshua":
            return [
                [5, 0, 5, 2, 5, 2, 0x8a6a4a],
                [3, 4, 5, 2, 1, 2, 0x8a6a4a],
                [3, 5, 5, 1, 2, 1, 0x8a6a4a],
                [7, 3, 6, 2, 1, 1, 0x8a6a4a],
                [8, 4, 6, 1, 2, 1, 0x8a6a4a],
                [2, 7, 4, 3, 2, 3, 0x5a8a4a],
                [7, 6, 5, 3, 2, 3, 0x6a9a50],
                [4, 5, 4, 3, 2, 3, 0x5a8a4a],
            ];
        case "snowpine":
            return [
                [5, 0, 5, 2, 3, 2, WOOD],
                ...pyramid(2, 3, 2, 8, 4, 0x2a5a40, 0x2a5a40, 2),
                [3, 5, 3, 6, 1, 6, SNOW],
                [4, 7, 4, 4, 1, 4, SNOW],
                [5, 10, 5, 2, 1, 2, 0xffffff],
            ];
        case "fir":
            return [
                [5, 0, 5, 2, 2, 2, WOOD],
                ...pyramid(3, 2, 3, 6, 6, 0x24503a, 0x2e5e44, 2),
                [5, 12, 5, 2, 1, 2, SNOW],
            ];
        case "snowbirch":
            return [
                [5, 0, 5, 2, 8, 2, BIRCH],
                [5, 3, 6, 1, 1, 1, 0x2a2a2a],
                [6, 6, 5, 1, 1, 1, 0x2a2a2a],
                [3, 6, 3, 6, 3, 6, 0xa8b8a0],
                [3, 9, 3, 6, 1, 6, SNOW],
                [4, 10, 4, 4, 1, 4, SNOW],
            ];
        case "larch":
            return [[5, 0, 5, 2, 3, 2, WOOD], ...pyramid(2, 3, 2, 8, 4, 0xc89a3a, 0xd8aa48, 2)];
        case "dead":
            return [
                [5, 0, 5, 2, 7, 2, 0x3a2a24],
                [3, 5, 5, 2, 1, 1, 0x3a2a24],
                [2, 6, 5, 1, 2, 1, 0x3a2a24],
                [7, 4, 6, 3, 1, 1, 0x3a2a24],
                [9, 5, 6, 1, 2, 1, 0x3a2a24],
                [5, 7, 5, 1, 2, 1, 0x2a1e1a],
            ];
        case "spire":
            return [
                [4, 0, 4, 4, 4, 4, 0x2a1e2e],
                [5, 4, 5, 3, 4, 2, 0x34263a],
                [5, 8, 5, 2, 3, 2, 0x2a1e2e],
                [4, 1, 7, 1, 2, 1, EMBER, 2.2],
                [7, 5, 5, 1, 2, 1, EMBER, 2.2],
            ];
        case "burntpine":
            return [
                [5, 0, 5, 2, 3, 2, CHAR],
                ...pyramid(2, 3, 2, 8, 4, CHAR, 0x34302c, 2),
                [3, 4, 3, 1, 1, 1, EMBER, 2],
                [8, 6, 7, 1, 1, 1, EMBER, 2],
                [5, 8, 4, 1, 1, 1, EMBER, 2],
            ];
        default: // ash tree: grey bark, sparse leaves smouldering at the tips
            return [
                [5, 0, 5, 2, 6, 2, 0x6a625c],
                [3, 5, 5, 2, 1, 1, 0x6a625c],
                [7, 6, 6, 2, 1, 1, 0x6a625c],
                [2, 6, 3, 5, 2, 5, 0x4a3a34],
                [6, 7, 5, 4, 2, 4, 0x4a3a34],
                [2, 8, 4, 1, 1, 1, EMBER, 2.2],
                [9, 9, 6, 1, 1, 1, EMBER, 2.2],
                [5, 8, 3, 1, 1, 1, 0xffb04a, 2],
            ];
    }
}

// ---- Undergrowth ---------------------------------------------------------------------------------

/** Small plants, about a third of a cell across, centred on (6, 6). */
function flora(kind: string): Box[] {
    switch (kind) {
        case "flowers":
            return [
                [4, 0, 4, 1, 1, 1, LEAF],
                [7, 0, 5, 1, 2, 1, LEAF],
                [5, 0, 7, 1, 1, 1, LEAF],
                [4, 1, 4, 1, 1, 1, 0xf04a5a],
                [7, 2, 5, 1, 1, 1, 0xf8d040],
                [5, 1, 7, 1, 1, 1, 0xb070e0],
                [6, 0, 6, 1, 1, 1, 0xffffff],
            ];
        case "fern":
            return [
                [5, 0, 5, 2, 1, 2, LEAF_LO],
                [3, 1, 5, 6, 1, 2, LEAF],
                [5, 1, 3, 2, 1, 6, LEAF],
                [2, 2, 5, 1, 1, 2, LEAF_HI],
                [9, 2, 5, 1, 1, 2, LEAF_HI],
                [5, 2, 2, 2, 1, 1, LEAF_HI],
                [5, 2, 9, 2, 1, 1, LEAF_HI],
            ];
        case "bush":
            return [
                [4, 0, 4, 4, 3, 4, LEAF_LO],
                [5, 3, 5, 2, 1, 2, LEAF],
                [4, 2, 4, 1, 1, 1, 0x3a4ad8],
                [7, 1, 6, 1, 1, 1, 0x3a4ad8],
                [5, 2, 7, 1, 1, 1, 0x3a4ad8],
            ];
        case "toadstools":
            return [
                [4, 0, 5, 1, 2, 1, 0xf0e8d8],
                [3, 2, 4, 3, 1, 3, 0xd83a2a],
                [4, 2, 4, 1, 1, 1, 0xffffff],
                [7, 0, 6, 1, 1, 1, 0xf0e8d8],
                [6, 1, 5, 3, 1, 3, 0xc83020],
                [7, 1, 7, 1, 1, 1, 0xffffff],
            ];
        case "shrub":
            return [
                [4, 0, 4, 4, 2, 4, 0x8a8a4a],
                [5, 2, 5, 2, 1, 2, 0x9a9a5a],
                [3, 1, 5, 1, 1, 1, 0x7a6a3a],
                [8, 1, 6, 1, 1, 1, 0x7a6a3a],
            ];
        case "aloe":
            return [
                [5, 0, 5, 2, 1, 2, 0x5a9a6a],
                [4, 1, 5, 1, 2, 1, 0x6aaa7a],
                [7, 1, 6, 1, 2, 1, 0x6aaa7a],
                [5, 1, 4, 1, 3, 1, 0x5a9a6a],
                [6, 1, 7, 1, 2, 1, 0x6aaa7a],
                [5, 4, 4, 1, 1, 1, 0xf08a3a],
            ];
        case "bloom":
            return [
                [5, 0, 5, 2, 1, 2, 0x8a9a4a],
                [5, 1, 5, 2, 1, 2, 0xf8903a],
                [4, 0, 7, 1, 1, 1, 0x8a9a4a],
                [4, 1, 7, 1, 1, 1, 0xf8d040],
            ];
        case "pebbles":
            return [
                [4, 0, 4, 2, 1, 2, 0xc8a878],
                [7, 0, 5, 1, 1, 1, 0xb89868],
                [5, 0, 7, 2, 1, 1, 0xd8b888],
            ];
        case "heather":
            return [
                [3, 0, 4, 6, 1, 4, 0x6a5a6a],
                [4, 1, 4, 1, 1, 1, 0xb070c0],
                [6, 1, 5, 1, 1, 1, 0xc080d0],
                [7, 1, 7, 1, 1, 1, 0xb070c0],
                [5, 1, 7, 1, 1, 1, 0xa060b0],
            ];
        case "snowshrub":
            return [
                [4, 0, 4, 4, 2, 4, 0x3a5a4a],
                [4, 2, 4, 4, 1, 4, SNOW],
            ];
        case "ice":
            return [
                [5, 0, 5, 1, 4, 1, 0xb8e8ff, 1.3],
                [6, 0, 6, 1, 2, 1, 0xa8d8f8, 1.3],
                [4, 0, 6, 1, 3, 1, 0xc8f0ff, 1.3],
            ];
        case "frostfern":
            return [
                [5, 0, 5, 2, 1, 2, 0x5a7a6a],
                [3, 1, 5, 6, 1, 2, 0x7a9a8a],
                [5, 1, 3, 2, 1, 6, 0x7a9a8a],
                [3, 1, 5, 1, 1, 1, SNOW],
                [8, 1, 6, 1, 1, 1, SNOW],
            ];
        case "glowcap":
            return [
                [4, 0, 5, 1, 2, 1, 0x4a4a4a],
                [3, 2, 4, 3, 1, 3, 0x5affc8, 1.8],
                [7, 0, 6, 1, 1, 1, 0x4a4a4a],
                [6, 1, 5, 3, 1, 3, 0x4ae0ff, 1.6],
            ];
        case "fireflower":
            return [
                [5, 0, 5, 1, 2, 1, 0x3a4a2a],
                [4, 2, 4, 3, 1, 3, EMBER, 2],
                [5, 3, 5, 1, 1, 1, 0xffd04a, 2.4],
            ];
        case "ashshrub":
            return [
                [4, 0, 4, 4, 2, 4, 0x4a4440],
                [5, 2, 5, 1, 1, 1, 0x5a524c],
                [7, 1, 4, 1, 1, 1, EMBER, 1.6],
            ];
        default: // embers: glowing coals among cinders
            return [
                [4, 0, 4, 2, 1, 2, CHAR],
                [6, 0, 6, 2, 1, 1, CHAR],
                [5, 0, 5, 1, 1, 1, EMBER, 2.2],
                [7, 0, 6, 1, 1, 1, 0xffb04a, 2],
            ];
    }
}

// ---- Boulders ------------------------------------------------------------------------------------

function rock(kind: number, c: number, biome: Biome): Box[] {
    const hi = shade(c, 1.15),
        lo = shade(c, 0.85);
    let boxes: Box[];
    if (kind === 0)
        boxes = [
            [3, 0, 3, 5, 3, 5, c],
            [4, 3, 4, 3, 2, 3, hi],
            [7, 0, 6, 3, 2, 3, lo],
            [2, 0, 7, 2, 1, 2, shade(c, 0.9)],
        ];
    else if (kind === 1)
        // stacked slabs
        boxes = [
            [2, 0, 3, 8, 1, 6, lo],
            [3, 1, 3, 6, 1, 5, c],
            [4, 2, 4, 5, 1, 3, hi],
        ];
    else if (kind === 2)
        // standing stone
        boxes = [
            [5, 0, 5, 2, 6, 2, c],
            [5, 6, 5, 2, 1, 1, hi],
            [4, 0, 4, 1, 1, 1, lo],
            [7, 0, 7, 1, 1, 1, lo],
        ];
    // scree: a spill of small stones
    else
        boxes = [
            [3, 0, 3, 2, 2, 2, c],
            [6, 0, 4, 3, 1, 2, lo],
            [4, 0, 7, 2, 1, 2, hi],
            [8, 0, 7, 1, 1, 1, c],
            [6, 1, 4, 1, 1, 1, hi],
        ];
    if (biome === "frost") {
        // Snow settles on every top face: a snow voxel above each box's top layer.
        const tops = boxes.map((b): Box => [b[0], b[1] + b[4], b[2], b[3], 1, b[5], SNOW]);
        boxes = [...boxes, ...tops];
    }
    if (biome === "ember") boxes.push([boxes[0][0], 0, boxes[0][2], 1, Math.max(1, boxes[0][4] - 1), 1, EMBER, 2.2]);
    return boxes;
}

const TREES: Record<Biome, string[]> = {
    meadow: ["oak", "pine", "birch", "apple"],
    dunes: ["cactus", "palm", "acacia", "joshua"],
    frost: ["snowpine", "fir", "snowbirch", "larch"],
    ember: ["dead", "spire", "burntpine", "ash"],
};
const FLORA: Record<Biome, string[]> = {
    meadow: ["flowers", "fern", "bush", "toadstools"],
    dunes: ["shrub", "aloe", "bloom", "pebbles"],
    frost: ["heather", "snowshrub", "ice", "frostfern"],
    ember: ["glowcap", "fireflower", "ashshrub", "embers"],
};

export interface NatureGeos {
    trees: Geo[];
    flora: Geo[];
    rocks: Geo[];
}
const cache = new Map<Biome, NatureGeos>();
export function natureGeos(biome: Biome, rockColor: number): NatureGeos {
    let g = cache.get(biome);
    if (!g)
        cache.set(
            biome,
            (g = {
                trees: TREES[biome].map((t) => geo(tree(t))),
                flora: FLORA[biome].map((f) => geo(flora(f))),
                rocks: [0, 1, 2, 3].map((k) => geo(rock(k, shade(rockColor, 1.05), biome))),
            })
        );
    return g;
}

/** Display names per biome, in the same order as natureGeos (How to play's nature carousel). */
export const NATURE_NAMES: Record<Biome, NatureNames> = {
    meadow: {
        trees: ["Oak", "Pine", "Birch", "Apple tree"],
        flora: ["Wild flowers", "Fern", "Berry bush", "Toadstools"],
        rocks: ["Boulder", "Stone slabs", "Standing stone", "Scree"],
    },
    dunes: {
        trees: ["Cactus", "Date palm", "Acacia", "Joshua tree"],
        flora: ["Dry shrub", "Aloe", "Desert bloom", "Pebbles"],
        rocks: ["Sandstone boulder", "Sandstone slabs", "Sandstone pillar", "Sandstone scree"],
    },
    frost: {
        trees: ["Snow pine", "Fir", "Snow birch", "Larch"],
        flora: ["Heather", "Snow shrub", "Ice crystals", "Frost fern"],
        rocks: ["Snow-capped boulder", "Snowy slabs", "Frozen menhir", "Snowy scree"],
    },
    ember: {
        trees: ["Dead tree", "Obsidian spire", "Burnt pine", "Ash tree"],
        flora: ["Glowcap fungus", "Fire flower", "Ash shrub", "Embers"],
        rocks: ["Basalt boulder", "Basalt slabs", "Basalt pillar", "Cinder scree"],
    },
};
export interface NatureNames {
    trees: string[];
    flora: string[];
    rocks: string[];
}
