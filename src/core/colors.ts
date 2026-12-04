/**
 * Colors — every named colour the game shares: model materials (wood, stone, leaf, snow ...) and
 * the colours more than one model, effect or screen uses.
 *
 * Purpose
 *   One value per colour, in one pure module (no imports), so models (render/), effects, the
 *   palettes (core/palette.ts) and the UI all reference the same constant, and the era palettes
 *   (render/materials.ts), which recolour models by matching these exact values, can't miss a copy.
 *
 * Operations
 *   - WOOD, DARKWOOD, STONE, DOOR, WINDOW, GOLD, STEEL: building and gear materials.
 *   - LEAF, LEAF_HI, LEAF_LO, BIRCH, SNOW, CHAR, EMBER: nature's materials.
 *   - Shared colours: WHITE, SOIL, UMBER, BARK, TAN, PALM, STALK, EVERGREEN, SHADE_LEAF, FROND,
 *     SAGE, SPROUT, MOSS, HEATHER, AMBER, SANDSTONE, FLAME; lights GLOW_GOLD, GLOW_AMBER, GLOW_PALE;
 *     roofs and blades the era palettes match (THATCH, THATCH_LO, SLATE, SLATE_LO, BLADE), and
 *     colours the biome palettes share with models (FLINT, GREYSTONE, OCHRE, LOAM, WHITE); CLAY
 *     (dust and earthworks), CLOUD (cloud white, the sky and its clouds).
 *
 * Highlights
 *   - A colour only one file uses stays private to it, named; move it here when a second needs it.
 *   - Biome and tribe palettes are in core/palette.ts.
 *
 * See also: render/materials.ts (era palettes), core/palette.ts; AGENTS.md "Never copy a constant".
 */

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
    /** Sea ice along a frozen shore (render/view.ts). */
    ICE = 0xcfe6f2,
    /** The cursor and cast preview where a power can't be used (render/view.ts). */
    REFUSE = 0xff5040,
    CHAR = 0x2a2420,
    EMBER = 0xff7a2a;

/** Shared by more than one kind of model or effect. */
export const WHITE = 0xffffff,
    SOIL = 0x5a3a22,
    UMBER = 0x6a4a2a,
    BARK = 0x8a6a3a,
    TAN = 0x9a6a3a,
    PALM = 0x9a7a4a,
    STALK = 0x3a4a2a,
    EVERGREEN = 0x3a5a4a,
    SHADE_LEAF = 0x3a6a3a,
    FROND = 0x3a9a3a,
    SAGE = 0x4a8a5a,
    SPROUT = 0x5ab84a,
    MOSS = 0x6a8a3a,
    HEATHER = 0xa060b0,
    AMBER = 0xf0a03a,
    SANDSTONE = 0xc8a878,
    FLAME = 0xffb04a,
    GLOW_GOLD = 0xffe070,
    GLOW_AMBER = 0xffd060,
    GLOW_PALE = 0xfff4c0,
    THATCH = 0xd8b050,
    THATCH_LO = 0xc09840,
    SLATE = 0x5a6270,
    SLATE_LO = 0x4a525e,
    BLADE = 0xd8dce4,
    FLINT = 0x7a7a82,
    GREYSTONE = 0x6a625c,
    OCHRE = 0x8a5a3a,
    LOAM = 0x8a5a30,
    CLAY = 0xc8a070,
    CLOUD = 0xfbf4ec;
