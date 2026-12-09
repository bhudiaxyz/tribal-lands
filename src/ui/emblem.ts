/**
 * Emblem — the splash screen's isometric voxel island, drawn as SVG.
 *
 * Purpose
 *   The title art: a 5 × 5 island built cube by cube, each face split into micro tiles with their
 *   own shade, under a turning sun (styles.css animates the cubes dropping in).
 *
 * Operations
 *   - drawEmblem(host): fills host (main.ts: .ls-emblem) with the SVG.
 *
 * See also: main.ts (boot), styles.css (.ls-emblem animations).
 */
import { BIOME_PALETTES, shadeHex } from "../core/palette";

/** The cubes' side faces as shares of the top's colour: the lit left, the shaded right. */
const SIDE_LIT = 0.76,
    SIDE_SHADE = 0.6;
import { voxelHash } from "../render/voxel";

/**
 * The splash emblem: an isometric voxel island built cube by cube (styles.css animates each one
 * dropping into place, then the island floats under a turning sun). Drawn first thing, so it
 * plays while the boot steps build the world.
 */
export function drawEmblem(host: HTMLElement) {
    // Heights of the 5 × 5 island (0 = sea), and each tier's top / left / right face colours.
    const H = [
        [0, 1, 1, 1, 0],
        [1, 2, 2, 1, 1],
        [1, 2, 3, 2, 1],
        [1, 1, 2, 2, 1],
        [0, 1, 1, 1, 0],
    ];
    // The meadow land's own colours (core/palette.ts), lit from the upper left like the game's cubes.
    const m = BIOME_PALETTES.meadow;
    const TOP = [m.sea, m.sand, m.low, m.rock],
        LEFT = TOP.map((c) => shadeHex(c, SIDE_LIT)),
        RIGHT = TOP.map((c) => shadeHex(c, SIDE_SHADE));
    /** Micro voxels per cube edge: each face is TILES × TILES micro tiles, each its own shade, as in the game. */
    const TILES = 3;
    const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
    // One face: its base colour, then the micro tiles over it, spanned by edges e1, e2 from corner o.
    const face = (c: number, o: [number, number], e1: [number, number], e2: [number, number], seed: number) => {
        const [ax, ay] = [e1[0] / TILES, e1[1] / TILES],
            [bx, by] = [e2[0] / TILES, e2[1] / TILES];
        let f = `<path fill="${hex(c)}" d="M${o[0]} ${o[1]}l${e1[0]} ${e1[1]}l${e2[0]} ${e2[1]}l${-e1[0]} ${-e1[1]}z"/>`;
        for (let i = 0; i < TILES; i++)
            for (let j = 0; j < TILES; j++) {
                const k = 0.9 + 0.18 * voxelHash(seed, i, j);
                const x = +(o[0] + i * ax + j * bx).toFixed(2),
                    y = +(o[1] + i * ay + j * by).toFixed(2);
                f += `<path fill="${hex(shadeHex(c, k))}" d="M${x} ${y}l${+ax.toFixed(2)} ${+ay.toFixed(2)}l${+bx.toFixed(2)} ${+by.toFixed(2)}l${+(-ax).toFixed(2)} ${+(-ay).toFixed(2)}z"/>`;
            }
        return f;
    };
    // Cube half-width, half-height of a top face, and side depth (SVG units); the island's origin.
    const W = 14,
        S = W / 2,
        D = 12,
        OX = 90,
        OY = 104;
    const cubes: [number, number, number, number][] = [];
    for (let gy = 0; gy < 5; gy++)
        for (let gx = 0; gx < 5; gx++) for (let gz = 0; gz <= H[gy][gx]; gz++) cubes.push([gx, gy, gz, H[gy][gx]]);
    // Back to front, bottom to top, so nearer cubes paint over farther ones.
    cubes.sort((a, b) => a[0] + a[1] - (b[0] + b[1]) || a[2] - b[2]);
    let out = "";
    for (const [gx, gy, gz, h] of cubes) {
        const x = OX + (gx - gy) * W,
            y = OY + (gx + gy) * S - gz * D;
        // Sea at the bottom; the summit stone; sand on the shore tier; grass between.
        const k = gz === 0 ? 0 : gz === h ? (h >= 3 ? 3 : h === 1 ? 1 : 2) : gz >= 2 ? 3 : 1;
        const delay = (gx + gy) * 0.07 + gz * 0.22;
        out +=
            `<g class="${gz === 0 ? "w" : "c"}" style="animation-delay:${delay.toFixed(2)}s">` +
            face(TOP[k], [x, y - S], [W, S], [-W, S], gx * 97 + gy * 31 + gz * 7) +
            face(LEFT[k], [x - W, y], [W, S], [0, D], gx * 89 + gy * 37 + gz * 11 + 1) +
            face(RIGHT[k], [x + W, y], [-W, S], [0, D], gx * 83 + gy * 41 + gz * 13 + 2) +
            "</g>";
    }
    // Summit: the totem pole and the tribe's banner, then the beam of light from the sun.
    const tx = OX,
        ty = OY + 4 * S - 3 * D - S;
    out +=
        `<g class="flag" style="animation-delay:1.5s"><rect x="${tx - 1.5}" y="${ty - 26}" width="3" height="26" fill="#7a4e2a"/>` +
        `<rect class="cloth" x="${tx + 1.5}" y="${ty - 26}" width="13" height="8" fill="#2a66d8"/>` +
        `<rect x="${tx + 1.5}" y="${ty - 22}" width="13" height="2" fill="#f4c430"/></g>`;
    const rays = Array.from(
        { length: 12 },
        (_, i) => `<rect x="88" y="-2" width="4" height="12" fill="#ffd25a" transform="rotate(${i * 30} 90 22)"/>`
    ).join("");
    const sun =
        `<g class="sun"><g class="rays">${rays}</g>` +
        `<rect x="78" y="10" width="24" height="24" fill="#ffd25a"/><rect x="82" y="6" width="16" height="32" fill="#ffd25a"/>` +
        `<rect x="74" y="14" width="32" height="16" fill="#ffd25a"/><rect x="82" y="14" width="8" height="8" fill="#fff2b0"/></g>` +
        `<path class="beam" d="M84 34h12l8 ${ty - 60}h-28z" fill="#fff2b0"/>`;
    host.innerHTML = `<svg viewBox="0 0 180 190" shape-rendering="crispEdges">${sun}<g class="isle">${out}</g></svg>`;
}
