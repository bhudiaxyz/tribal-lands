/**
 * Materials — the colours models are built from, and the era palettes that re-dress them.
 *
 * Purpose
 *   One value per material, shared by every model (people, buildings, trees, food), so the same
 *   wood or leaf is the same colour everywhere and the era palettes, which recolour models by
 *   matching these exact values, can't miss a copy.
 *
 * Operations
 *   - WOOD, DARKWOOD, STONE, DOOR, WINDOW, GOLD, STEEL; LEAF, LEAF_HI, LEAF_LO, BIRCH, SNOW,
 *     CHAR, EMBER.
 *   - forEra(boxes, era): a model's boxes in the materials of an era (core/rules.ts ERAS).
 *
 * Highlights
 *   - Biome and tribe colours are game data, in core/palette.ts; these are render-only.
 *   - A colour a single model uses stays in its file; move it here when a second model needs it.
 *
 * See also: render/voxel.ts (the mesher), render/characters.ts, render/buildings.ts,
 * render/nature.ts, render/food.ts, render/fx.ts.
 */
import type { Box } from "./voxel";

/** Wood, stone, doors, lit windows, gold and metal. */
export const WOOD = 0x7a4e2a,
    DARKWOOD = 0x4a3020,
    STONE = 0x9a948c,
    DOOR = 0x2a1a12,
    WINDOW = 0xffd88a,
    GOLD = 0xf2c23a,
    STEEL = 0x9aa2ae;

/** Foliage (base, lit, shaded), birch bark, snow caps, charred wood and embers (ember biome). */
export const LEAF = 0x4a9a34,
    LEAF_HI = 0x5aae3e,
    LEAF_LO = 0x3e8a2c,
    BIRCH = 0xe8e4dc,
    SNOW = 0xf4f8ff,
    CHAR = 0x2a2420,
    EMBER = 0xff7a2a;

// ---- Eras ----------------------------------------------------------------------------------------

/**
 * Era palettes (core/rules.ts ERAS): the same models, made of each age's materials. Stone age:
 * flint for metal, rough stone; Bronze age: bronze, dressed sandstone, terracotta tiles; Iron
 * age: steel, blue-grey granite, slate.
 */
const ERA_MAPS: Record<number, number>[] = [
    { [STEEL]: 0x7a7a82, [STONE]: 0x8a8478, 0xd8dce4: 0x8a8a92, 0x5a6270: 0x6a5a48, 0x4a525e: 0x5a4a3a },
    {
        [STEEL]: 0xc8863a,
        [STONE]: 0xc0ae8c,
        0xd8dce4: 0xd8a050,
        0xd8b050: 0xb8583a,
        0xc09840: 0xa04a30,
        0x5a6270: 0xa8603a,
        0x4a525e: 0x8a4a2a,
    },
    { [STONE]: 0x8a8e98, 0xd8b050: 0x5a6070, 0xc09840: 0x4a5060, 0xc8a878: 0xa89880 },
];

/** A box list in the materials of the given era. */
export const forEra = (boxes: Box[], era: number): Box[] =>
    boxes.map((b): Box => {
        const c = ERA_MAPS[era]?.[b[6]];
        return c === undefined ? b : [b[0], b[1], b[2], b[3], b[4], b[5], c, b[7]];
    });
