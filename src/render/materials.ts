/**
 * Materials — the era palettes that re-dress every model for its age.
 *
 * Operations
 *   - forEra(boxes, era): a model's boxes in the materials of an era (core/rules.ts ERAS). Stone
 *     age: flint for metal, rough stone; Bronze age: bronze, dressed sandstone, terracotta tiles;
 *     Iron age: steel, blue-grey granite, slate.
 *
 * Highlights
 *   - The maps match exact colour values: models must use the named colours (core/colors.ts).
 *
 * See also: core/colors.ts (the colours), render/voxel.ts (the mesher), render/characters.ts,
 * render/buildings.ts.
 */
import { BLADE, FLINT, SANDSTONE, SLATE, SLATE_LO, STEEL, STONE, THATCH, THATCH_LO } from "../core/colors";
import type { Box } from "./voxel";

// ---- Eras ----------------------------------------------------------------------------------------

/**
 * Era palettes (core/rules.ts ERAS): the same models, made of each age's materials. Stone age:
 * flint for metal, rough stone; Bronze age: bronze, dressed sandstone, terracotta tiles; Iron
 * age: steel, blue-grey granite, slate.
 */
const ERA_MAPS: Record<number, number>[] = [
    {
        [STEEL]: FLINT,
        [STONE]: 0x8a8478,
        [BLADE]: 0x8a8a92,
        [SLATE]: 0x6a5a48,
        [SLATE_LO]: 0x5a4a3a
    },
    {
        [STEEL]: 0xc8863a,
        [STONE]: 0xc0ae8c,
        [BLADE]: 0xd8a050,
        [THATCH]: 0xb8583a,
        [THATCH_LO]: 0xa04a30,
        [SLATE]: 0xa8603a,
        [SLATE_LO]: 0x8a4a2a,
    },
    {
        [STONE]: 0x8a8e98,
        [THATCH]: 0x5a6070,
        [THATCH_LO]: 0x4a5060,
        [SANDSTONE]: 0xa89880
    },
];

/** A box list in the materials of the given era. */
export const forEra = (boxes: Box[], era: number): Box[] =>
    boxes.map((b): Box => {
        const c = ERA_MAPS[era]?.[b[6]];
        return c === undefined ? b : [b[0], b[1], b[2], b[3], b[4], b[5], c, b[7]];
    });
