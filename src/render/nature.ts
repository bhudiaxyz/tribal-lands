/**
 * Nature — the voxel trees, undergrowth and boulders of each biome (food: render/food.ts).
 *
 * Purpose
 *   Box lists in macro voxels (BV, twelve per cell), meshed once per biome into shared
 *   micro-voxel geometry by render/voxel.ts, so the view draws each variety as one InstancedMesh.
 *
 * Operations
 *   - natureGeos(biome, rock): { trees, flora, rocks }, six varieties each, cached per biome;
 *     NATURE_NAMES has their display names.
 *       meadow  oak, pine, birch, apple, willow, maple · flowers, fern, berry bush, toadstools, clover, reeds
 *       dunes   cactus, palm, acacia, joshua tree, baobab, dragon tree · dry shrub, aloe, desert bloom, pebbles, tumbleweed, succulent
 *       frost   snow pine, fir, snow birch, larch, spruce, frozen tree · heather, snow shrub, ice crystals, frost fern, lichen, snowdrops
 *       ember   dead tree, obsidian spire, burnt pine, ash tree, cinder oak, glass tree · glowcap, fire flower, ash shrub, embers, sulphur vent, ash grass
 *     Boulders in every biome (ROCKS): boulder, slabs, standing stone, scree, cairn, split boulder,
 *     in the biome's rock: snow-capped on frost, lava-veined on ember.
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
import { geo, pyramid, type Box, type Geo } from "./voxel";
import {
    AMBER,
    BARK,
    BIRCH,
    CHAR,
    EMBER,
    EVERGREEN,
    FLAME,
    FLINT,
    FROND,
    GREYSTONE,
    HEATHER,
    LEAF,
    LEAF_HI,
    LEAF_LO,
    MOSS,
    PALM,
    SANDSTONE,
    SHADE_LEAF,
    SNOW,
    STALK,
    UMBER,
    WHITE,
    WOOD,
} from "../core/colors";

// ---- Trees ---------------------------------------------------------------------------------------

/**
 * Foliage per species, so a mixed wood reads as different trees: oak deep green with sunlit and
 * shaded clumps, apple a yellower green, willow silvery, birch pale (pines keep their blue-green).
 * The view also tints every tree and plant a little, by cell (view.ts layDecor).
 */
const OAK_SUN = 0x62ae3e,
    OAK_SHADE = 0x2e6e24,
    APPLE = 0x6aac3a,
    APPLE_HI = 0x84c24a,
    WILLOW = 0x7aa86a,
    WILLOW_HI = 0x8cba7a,
    WILLOW_LO = 0x6a9a5a;

function tree(kind: string): Box[] {
    switch (kind) {
        case "oak":
            return [
                [5, 0, 5, 2, 4, 2, WOOD],
                [2, 4, 2, 8, 4, 8, LEAF],
                [3, 8, 3, 6, 2, 6, LEAF_HI],
                [1, 5, 4, 1, 2, 3, LEAF_LO],
                [10, 5, 5, 1, 2, 3, LEAF_LO],
                // Clumps catching the sun on one side, in shade on the other.
                [7, 7, 3, 3, 2, 3, OAK_SUN],
                [4, 9, 6, 2, 1, 2, OAK_SUN],
                [2, 4, 7, 3, 2, 3, OAK_SHADE],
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
                [2, 3, 2, 8, 4, 8, APPLE],
                [3, 7, 3, 6, 1, 6, APPLE_HI],
                [2, 5, 4, 1, 1, 1, 0xd83a2a],
                [9, 4, 6, 1, 1, 1, 0xd83a2a],
                [5, 6, 2, 1, 1, 1, 0xd83a2a],
                [6, 4, 9, 1, 1, 1, 0xe85a2a],
                [4, 7, 7, 1, 1, 1, 0xd83a2a],
            ];
        case "willow": // a weeping willow: fronds hanging to the grass
            return [
                [5, 0, 5, 2, 5, 2, WOOD],
                [2, 5, 2, 8, 2, 8, WILLOW],
                [3, 7, 3, 6, 1, 6, WILLOW_HI],
                [2, 2, 2, 1, 3, 1, WILLOW_LO],
                [9, 1, 3, 1, 4, 1, WILLOW_LO],
                [3, 2, 9, 1, 3, 1, WILLOW_LO],
                [9, 2, 9, 1, 3, 1, WILLOW_LO],
                [2, 1, 6, 1, 4, 1, WILLOW],
                [9, 2, 6, 1, 3, 1, WILLOW],
                [6, 1, 2, 1, 4, 1, WILLOW],
                [5, 2, 9, 1, 3, 1, WILLOW],
            ];
        case "maple": // a maple in autumn red and gold
            return [
                [5, 0, 5, 2, 4, 2, WOOD],
                [2, 4, 3, 8, 3, 6, 0xd8542a],
                [3, 4, 2, 6, 3, 8, 0xc8442a],
                [3, 7, 3, 6, 2, 6, 0xe8742a],
                [4, 9, 4, 4, 1, 4, AMBER],
                [1, 5, 5, 1, 1, 2, 0xb83a22],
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
                [5, 0, 5, 2, 3, 2, PALM],
                [6, 3, 5, 2, 3, 2, BARK],
                [6, 6, 5, 2, 3, 2, PALM],
                [2, 9, 5, 10, 1, 2, FROND],
                [6, 9, 1, 2, 1, 10, FROND],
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
                [0, 7, 3, 12, 1, 6, MOSS],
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
        case "baobab": // a fat trunk under a flat crown
            return [
                [4, 0, 4, 4, 6, 4, 0x9a826a],
                [3, 6, 5, 2, 1, 1, 0x8a725a],
                [7, 6, 6, 2, 1, 1, 0x8a725a],
                [5, 6, 3, 1, 1, 2, 0x8a725a],
                [1, 7, 3, 4, 1, 4, 0x6a9a3a],
                [7, 7, 4, 4, 1, 4, 0x7aaa44],
                [4, 7, 1, 4, 1, 3, 0x6a9a3a],
                [4, 8, 4, 4, 1, 4, 0x7aaa44],
            ];
        case "dragontree": // a dragon tree's dense umbrella
            return [
                [5, 0, 5, 2, 4, 2, 0x8a7a6a],
                [3, 4, 5, 2, 1, 1, 0x8a7a6a],
                [7, 4, 6, 2, 1, 1, 0x8a7a6a],
                [5, 4, 3, 1, 1, 2, 0x8a7a6a],
                [1, 5, 1, 10, 1, 10, SHADE_LEAF],
                [2, 6, 2, 8, 1, 8, 0x4a7a44],
                [4, 7, 4, 4, 1, 4, 0x5a8a4a],
            ];
        case "snowpine":
            return [
                [5, 0, 5, 2, 3, 2, WOOD],
                ...pyramid(2, 3, 2, 8, 4, 0x2a5a40, 0x2a5a40, 2),
                [3, 5, 3, 6, 1, 6, SNOW],
                [4, 7, 4, 4, 1, 4, SNOW],
                [5, 10, 5, 2, 1, 2, WHITE],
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
        case "spruce": // tall and narrow, snow on every tier
            return [
                [5, 0, 5, 2, 2, 2, WOOD],
                [3, 2, 3, 6, 2, 6, 0x1e4a34],
                [4, 4, 4, 4, 2, 4, 0x285a3e],
                [3, 6, 3, 6, 1, 6, 0x1e4a34],
                [4, 7, 4, 4, 2, 4, 0x285a3e],
                [5, 9, 5, 2, 3, 2, 0x1e4a34],
                [3, 4, 3, 1, 1, 6, SNOW],
                [3, 7, 8, 6, 1, 1, SNOW],
                [5, 12, 5, 2, 1, 2, SNOW],
            ];
        case "icetree": // a frozen dead tree hung with icicles
            return [
                [5, 0, 5, 2, 7, 2, FLINT],
                [3, 5, 5, 2, 1, 1, FLINT],
                [2, 6, 5, 1, 2, 1, FLINT],
                [7, 4, 6, 3, 1, 1, FLINT],
                [9, 5, 6, 1, 2, 1, FLINT],
                [3, 4, 5, 1, 1, 1, 0xb8e8ff, 1.3],
                [8, 3, 6, 1, 1, 1, 0xb8e8ff, 1.3],
                [2, 8, 5, 1, 1, 1, SNOW],
                [9, 7, 6, 1, 1, 1, SNOW],
                [5, 7, 5, 2, 1, 2, SNOW],
                // Boughs the other way, so it reads from every side.
                [5, 4, 3, 1, 1, 2, FLINT],
                [5, 5, 2, 1, 2, 1, FLINT],
                [6, 6, 7, 1, 1, 3, FLINT],
                [6, 7, 9, 1, 2, 1, FLINT],
                [5, 4, 2, 1, 1, 1, 0xb8e8ff, 1.3],
                [6, 6, 9, 1, 1, 1, 0xb8e8ff, 1.3],
                [5, 7, 2, 1, 1, 1, SNOW],
                [6, 9, 9, 1, 1, 1, SNOW],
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
        case "cinderoak": // black boughs, leaves still glowing
            return [
                [5, 0, 5, 2, 4, 2, CHAR],
                [2, 4, 2, 8, 3, 8, 0x3a2a24],
                [3, 7, 3, 6, 1, 6, 0x4a3430],
                [2, 5, 3, 1, 1, 1, EMBER, 2],
                [9, 6, 5, 1, 1, 1, EMBER, 2],
                [5, 7, 9, 1, 1, 1, FLAME, 2],
                [4, 6, 2, 1, 1, 1, EMBER, 2],
                [7, 8, 6, 1, 1, 1, FLAME, 2],
            ];
        case "glasstree": // obsidian boughs tipped with glowing crystal
            return [
                [5, 0, 5, 2, 5, 2, 0x2a1e2e],
                [3, 4, 5, 2, 1, 1, 0x34263a],
                [2, 5, 5, 1, 3, 1, 0x34263a],
                [7, 5, 6, 3, 1, 1, 0x34263a],
                [9, 6, 6, 1, 3, 1, 0x34263a],
                [5, 5, 5, 1, 4, 1, 0x2a1e2e],
                [2, 8, 5, 1, 1, 1, 0xc060ff, 1.8],
                [9, 9, 6, 1, 1, 1, 0x60c0ff, 1.8],
                [5, 9, 5, 1, 1, 1, 0xff60c0, 1.8],
                // Boughs the other way, so it reads from every side.
                [5, 5, 3, 1, 1, 2, 0x34263a],
                [5, 6, 2, 1, 3, 1, 0x34263a],
                [6, 6, 7, 1, 1, 3, 0x34263a],
                [6, 7, 9, 1, 2, 1, 0x34263a],
                [5, 9, 2, 1, 1, 1, 0x60c0ff, 1.8],
                [6, 9, 9, 1, 1, 1, 0xc060ff, 1.8],
            ];
        default: // ash tree: grey bark, sparse leaves smouldering at the tips
            return [
                [5, 0, 5, 2, 6, 2, GREYSTONE],
                [3, 5, 5, 2, 1, 1, GREYSTONE],
                [7, 6, 6, 2, 1, 1, GREYSTONE],
                [2, 6, 3, 5, 2, 5, 0x4a3a34],
                [6, 7, 5, 4, 2, 4, 0x4a3a34],
                [2, 8, 4, 1, 1, 1, EMBER, 2.2],
                [9, 9, 6, 1, 1, 1, EMBER, 2.2],
                [5, 8, 3, 1, 1, 1, FLAME, 2],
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
                [6, 0, 6, 1, 1, 1, WHITE],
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
                [4, 2, 4, 1, 1, 1, WHITE],
                [7, 0, 6, 1, 1, 1, 0xf0e8d8],
                [6, 1, 5, 3, 1, 3, 0xc83020],
                [7, 1, 7, 1, 1, 1, WHITE],
            ];
        case "clover": // a clover patch in flower
            return [
                [3, 0, 4, 6, 1, 4, 0x4a9a3a],
                [4, 1, 4, 1, 1, 1, WHITE],
                [7, 1, 5, 1, 1, 1, 0xf0e0f0],
                [5, 1, 7, 1, 1, 1, WHITE],
                [8, 1, 7, 1, 1, 1, 0xe8b0d0],
            ];
        case "reeds": // reeds with brown cattail heads
            return [
                [4, 0, 4, 1, 4, 1, 0x8aa850],
                [5, 0, 6, 1, 5, 1, 0x7a9a44],
                [7, 0, 5, 1, 3, 1, 0x9ab858],
                [6, 0, 4, 1, 4, 1, 0x8aa850],
                [5, 5, 6, 1, 1, 1, UMBER],
                [4, 4, 4, 1, 1, 1, UMBER],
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
                [4, 0, 4, 2, 1, 2, SANDSTONE],
                [7, 0, 5, 1, 1, 1, 0xb89868],
                [5, 0, 7, 2, 1, 1, 0xd8b888],
            ];
        case "tumbleweed":
            return [
                [4, 0, 4, 4, 3, 4, 0xa88a5a],
                [5, 1, 3, 2, 1, 1, 0xb89a6a],
                [3, 1, 5, 1, 1, 2, 0xb89a6a],
                [8, 1, 6, 1, 1, 1, 0xb89a6a],
                [5, 3, 5, 2, 1, 2, 0xc8aa7a],
            ];
        case "succulent": // a rosette with a pink bud
            return [
                [4, 0, 4, 4, 1, 4, 0x6aa08a],
                [5, 1, 5, 2, 1, 2, 0x7ab09a],
                [3, 0, 5, 1, 1, 2, 0x5a907a],
                [8, 0, 5, 1, 1, 2, 0x5a907a],
                [5, 0, 3, 2, 1, 1, 0x5a907a],
                [5, 0, 8, 2, 1, 1, 0x5a907a],
                [5, 2, 5, 1, 1, 1, 0xe86a8a],
            ];
        case "heather":
            return [
                [3, 0, 4, 6, 1, 4, 0x6a5a6a],
                [4, 1, 4, 1, 1, 1, 0xb070c0],
                [6, 1, 5, 1, 1, 1, 0xc080d0],
                [7, 1, 7, 1, 1, 1, 0xb070c0],
                [5, 1, 7, 1, 1, 1, HEATHER],
            ];
        case "snowshrub":
            return [
                [4, 0, 4, 4, 2, 4, EVERGREEN],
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
        case "lichen": // moss and lichen on the frozen ground
            return [
                [3, 0, 3, 6, 1, 5, 0x6a8a5a],
                [4, 1, 4, 1, 1, 1, 0x9ab07a],
                [7, 1, 6, 1, 1, 1, 0xc8c07a],
                [5, 0, 8, 2, 1, 1, 0x7a9a6a],
            ];
        case "snowdrops":
            return [
                [4, 0, 5, 1, 2, 1, 0x4a7a4a],
                [4, 2, 5, 1, 1, 1, WHITE],
                [6, 0, 4, 1, 3, 1, 0x4a7a4a],
                [6, 3, 4, 1, 1, 1, WHITE],
                [7, 0, 7, 1, 2, 1, 0x4a7a4a],
                [7, 2, 7, 1, 1, 1, SNOW],
            ];
        case "sulphur": // a sulphur vent, glowing yellow
            return [
                [4, 0, 4, 4, 1, 4, 0x5a5040],
                [5, 1, 5, 2, 1, 2, 0xe8d040, 1.6],
                [3, 0, 6, 1, 1, 1, 0xd8c030, 1.4],
            ];
        case "ashgrass": // grey grass, a spark caught in it
            return [
                [4, 0, 4, 1, 2, 1, GREYSTONE],
                [6, 0, 5, 1, 3, 1, 0x5a524c],
                [7, 0, 7, 1, 2, 1, GREYSTONE],
                [5, 0, 7, 1, 2, 1, 0x5a524c],
                [6, 3, 5, 1, 1, 1, EMBER, 1.8],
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
                [5, 0, 5, 1, 2, 1, STALK],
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
                [7, 0, 6, 1, 1, 1, FLAME, 2],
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
    else if (kind === 4)
        // cairn: stones stacked by someone long ago
        boxes = [
            [4, 0, 4, 4, 2, 4, c],
            [5, 2, 5, 3, 1, 3, hi],
            [5, 3, 4, 2, 1, 2, lo],
            [5, 4, 5, 2, 1, 2, c],
        ];
    else if (kind === 5)
        // split boulder: a boulder cracked in two
        boxes = [
            [2, 0, 3, 4, 3, 5, c],
            [7, 0, 3, 3, 3, 5, lo],
            [3, 3, 4, 2, 1, 3, hi],
            [7, 3, 4, 2, 1, 2, hi],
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
    meadow: ["oak", "pine", "birch", "apple", "willow", "maple"],
    dunes: ["cactus", "palm", "acacia", "joshua", "baobab", "dragontree"],
    frost: ["snowpine", "fir", "snowbirch", "larch", "spruce", "icetree"],
    ember: ["dead", "spire", "burntpine", "ash", "cinderoak", "glasstree"],
};
const FLORA: Record<Biome, string[]> = {
    meadow: ["flowers", "fern", "bush", "toadstools", "clover", "reeds"],
    dunes: ["shrub", "aloe", "bloom", "pebbles", "tumbleweed", "succulent"],
    frost: ["heather", "snowshrub", "ice", "frostfern", "lichen", "snowdrops"],
    ember: ["glowcap", "fireflower", "ashshrub", "embers", "sulphur", "ashgrass"],
};

/** Boulder shapes (rock): boulder, slabs, standing stone, scree, cairn, split boulder. */
const ROCKS = [0, 1, 2, 3, 4, 5];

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
                rocks: ROCKS.map((k) => geo(rock(k, shade(rockColor, 1.05), biome))),
            })
        );
    return g;
}

/** Display names per biome, in the same order as natureGeos (How to play's nature carousel). */
export const NATURE_NAMES: Record<Biome, NatureNames> = {
    meadow: {
        trees: ["Oak", "Pine", "Birch", "Apple tree", "Weeping willow", "Autumn maple"],
        flora: ["Wild flowers", "Fern", "Berry bush", "Toadstools", "Clover", "Reeds"],
        rocks: ["Boulder", "Stone slabs", "Standing stone", "Scree", "Cairn", "Split boulder"],
    },
    dunes: {
        trees: ["Cactus", "Date palm", "Acacia", "Joshua tree", "Baobab", "Dragon tree"],
        flora: ["Dry shrub", "Aloe", "Desert bloom", "Pebbles", "Tumbleweed", "Succulent"],
        rocks: [
            "Sandstone boulder",
            "Sandstone slabs",
            "Sandstone pillar",
            "Sandstone scree",
            "Sandstone cairn",
            "Split sandstone",
        ],
    },
    frost: {
        trees: ["Snow pine", "Fir", "Snow birch", "Larch", "Spruce", "Frozen tree"],
        flora: ["Heather", "Snow shrub", "Ice crystals", "Frost fern", "Lichen", "Snowdrops"],
        rocks: ["Snow-capped boulder", "Snowy slabs", "Frozen menhir", "Snowy scree", "Snowy cairn", "Split boulder"],
    },
    ember: {
        trees: ["Dead tree", "Obsidian spire", "Burnt pine", "Ash tree", "Cinder oak", "Glass tree"],
        flora: ["Glowcap fungus", "Fire flower", "Ash shrub", "Embers", "Sulphur vent", "Ash grass"],
        rocks: ["Basalt boulder", "Basalt slabs", "Basalt pillar", "Cinder scree", "Basalt cairn", "Split basalt"],
    },
};
export interface NatureNames {
    trees: string[];
    flora: string[];
    rocks: string[];
}

// ---- Wildlife ------------------------------------------------------------------------------------

/** Each land's animal: scenery only (render/view.ts wanders a few over the land). */
export const WILDLIFE: Record<Biome, { name: string; blurb: string }> = {
    meadow: { name: "Red deer", blurb: "They graze the meadows and bound off when the land moves." },
    dunes: { name: "Sand hare", blurb: "Long-eared and quick, at home among the dunes." },
    frost: { name: "Snow hare", blurb: "White as the steppe, and hard to spot in winter." },
    ember: { name: "Ember beetle", blurb: "It feeds on the heat of the ash and glows for it." },
};

const wildCache = new Map<Biome, Geo>();
/** The land's animal, side-on along +x: body, legs, head, and a tail or ears by kind. */
export function wildlifeGeo(biome: Biome): Geo {
    let g = wildCache.get(biome);
    if (g) return g;
    const boxes: Box[] =
        biome === "ember"
            ? [
                  [0, 0, 0, 1, 1, 1, CHAR],
                  [3, 0, 0, 1, 1, 1, CHAR],
                  [0, 0, 2, 1, 1, 1, CHAR],
                  [3, 0, 2, 1, 1, 1, CHAR],
                  [0, 1, 0, 4, 1, 3, shade(CHAR, 1.3)],
                  [1, 2, 1, 2, 1, 1, EMBER, 1.6],
                  [4, 1, 1, 1, 1, 1, FLAME, 1.4],
              ]
            : biome === "meadow"
              ? [
                    [0, 0, 0, 1, 3, 1, UMBER],
                    [4, 0, 0, 1, 3, 1, UMBER],
                    [0, 0, 2, 1, 3, 1, UMBER],
                    [4, 0, 2, 1, 3, 1, UMBER],
                    [0, 3, 0, 5, 2, 3, BARK],
                    [5, 4, 1, 1, 3, 1, BARK],
                    [5, 6, 0, 2, 2, 3, shade(BARK, 1.05)],
                    [5, 8, 0, 1, 2, 1, WOOD],
                    [5, 8, 2, 1, 2, 1, WOOD],
                    [-1, 4, 1, 1, 1, 1, WHITE],
                ]
              : [
                    [0, 0, 0, 1, 1, 1, biome === "frost" ? WHITE : SANDSTONE],
                    [3, 0, 0, 1, 1, 1, biome === "frost" ? WHITE : SANDSTONE],
                    [0, 0, 2, 1, 1, 1, biome === "frost" ? WHITE : SANDSTONE],
                    [3, 0, 2, 1, 1, 1, biome === "frost" ? WHITE : SANDSTONE],
                    [0, 1, 0, 4, 2, 3, biome === "frost" ? SNOW : SANDSTONE],
                    [3, 3, 0, 2, 2, 3, biome === "frost" ? SNOW : shade(SANDSTONE, 1.05)],
                    [3, 5, 0, 1, 3, 1, biome === "frost" ? WHITE : shade(SANDSTONE, 0.9)],
                    [3, 5, 2, 1, 3, 1, biome === "frost" ? WHITE : shade(SANDSTONE, 0.9)],
                    [-1, 2, 1, 1, 1, 1, WHITE],
                ];
    g = geo(boxes, 2.5, 1.5);
    wildCache.set(biome, g);
    return g;
}
