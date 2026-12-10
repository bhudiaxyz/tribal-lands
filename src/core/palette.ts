/**
 * Palette — every colour in the scene: a palette per biome, and the two tribes.
 *
 * Purpose
 *   Keeps colour out of the rendering code, so a biome's whole look (sea, sand, grass bands,
 *   rock, snow caps, strata, sky) is tuned in one place.
 *
 * Operations
 *   - BIOME_PALETTES[biome]: the land, water and sky colours for that biome. Ember worlds have a
 *     lava sea (`glowSea`), drawn bright enough to bloom.
 *   - TRIBES[t]: name, primary (clothes, roofs, flags) and accent (trims, totem sun) colours.
 *   - SKINS / HAIRS: walker variety, picked per walker id.
 *   - topColor(p, h, sea): the colour of a column's top by height above the sea.
 *   - shadeHex(c, k): a 0xRRGGBB colour scaled by k; cssHex(c): it as a CSS "#rrggbb" string.
 *
 * Highlights
 *   - The UI theme (parchment, gold, sky) lives in styles.css as CSS variables; nothing here
 *     needs to reach the DOM.
 *   - Colours other files also use come from core/colors.ts (snow, frost stone, dune ochre ...).
 *
 * See also: core/colors.ts (shared colours), render/terrain.ts, render/characters.ts, render/buildings.ts, render/nature.ts;
 * CONTRIBUTING.md "9. Look and feel".
 */
import type { Biome } from "./world";
import { MAX_H } from "./world";
import { GREYSTONE, LOAM, OCHRE, SLATE_LO, WHITE } from "./colors";

export interface BiomePalette {
    sea: number;
    seabed: number;
    sand: number;
    /** Low to high land, interpolated by height. */
    low: number;
    high: number;
    rock: number;
    snow: number;
    dirt: number;
    stone: number;
    swamp: number;
    /** Sky gradient, top to horizon. */
    sky: [number, number];
    /** Hemisphere light tints. */
    hemiSky: number;
    hemiGround: number;
    sun: number;
    glowSea?: boolean;
}

export const BIOME_PALETTES: Record<Biome, BiomePalette> = {
    meadow: {
        sea: 0x2c7fd4,
        seabed: 0x2a5a6a,
        sand: 0xe8d590,
        low: 0x62b440,
        high: 0x3f8a32,
        rock: 0x8c8478,
        snow: 0xf4f6fa,
        dirt: 0x8a5a34,
        stone: GREYSTONE,
        swamp: 0x3c4a26,
        sky: [0x3f8fe0, 0xcfeeff],
        hemiSky: 0xcfe8ff,
        hemiGround: 0x5a4a30,
        sun: 0xfff1d8,
    },
    dunes: {
        sea: 0x22a6b8,
        seabed: 0x3a8a8a,
        sand: 0xf4e0a0,
        low: 0xe8c070,
        high: 0xd09850,
        rock: 0xa86a42,
        snow: 0xfaf0d0,
        dirt: 0xb07a44,
        stone: OCHRE,
        swamp: 0x5a5a2a,
        sky: [0x4a9ae0, 0xffe2b0],
        hemiSky: 0xfff0d0,
        hemiGround: LOAM,
        sun: 0xffe6b8,
    },
    frost: {
        sea: 0x3a6c9c,
        seabed: 0x2a3e5a,
        sand: 0xaebcc6,
        low: 0xe4ecf4,
        high: 0xc8d6e4,
        rock: 0x6c7684,
        snow: WHITE,
        dirt: 0x5c6672,
        stone: SLATE_LO,
        swamp: 0x4a5a5a,
        sky: [0x6a8ab8, 0xeef4ff],
        hemiSky: 0xe0ecff,
        hemiGround: 0x4a5a6a,
        sun: 0xf0f4ff,
    },
    ember: {
        sea: 0xff6a1c,
        seabed: 0x5a1a0a,
        sand: 0x4a3632,
        low: 0x5e4a40,
        high: 0x46382e,
        rock: 0x342c2c,
        snow: 0x9a5a3a,
        dirt: 0x2e2220,
        stone: 0x221a1a,
        swamp: 0x2a3a1a,
        sky: [0x1a0610, 0x8a3018],
        hemiSky: 0xffb08a,
        hemiGround: 0x3a1a10,
        sun: 0xffc8a0,
        glowSea: true,
    },
};

export interface TribeLook {
    name: string;
    primary: number;
    accent: number;
}
export const TRIBES: TribeLook[] = [
    { name: "Dawn tribe", primary: 0x2a66d8, accent: 0xf4c430 },
    { name: "Dusk tribe", primary: 0xc0302a, accent: 0x2a2026 },
];

export const SKINS = [0xf2cda6, 0xdca474, 0xa86c42, 0x6e4426];
export const HAIRS = [0x3a2414, 0x7a4a1e, 0xd8b060, 0x161214];

const mix = (a: number, b: number, t: number) => {
    const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t) << s;
    return ch(16) | ch(8) | ch(0);
};

export function topColor(p: BiomePalette, h: number, sea: number) {
    if (h <= sea) return p.seabed;
    if (h === sea + 1) return p.sand;
    if (h >= MAX_H) return p.snow;
    if (h === MAX_H - 1) return p.rock;
    return mix(p.low, p.high, (h - sea - 2) / Math.max(1, MAX_H - sea - 4));
}

export const cssHex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

export function shadeHex(c: number, k: number) {
    const ch = (s: number) => Math.min(255, Math.round(((c >> s) & 255) * k)) << s;
    return ch(16) | ch(8) | ch(0);
}
