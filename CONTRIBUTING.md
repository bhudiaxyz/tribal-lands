# Tribal Lands — design and contributor guide

Technical notes for anyone changing the game. Source file headers cite these sections.

## 1. Overview

A god game on a 48 × 48 floating voxel island. The player is a god: they terraform the land,
and their tribe settles, grows and fights on its own. Mechanics follow the genre (terraform,
settle by flat land, mana from population, divine powers, a rival god). Everything else is
original: worlds, names, art, sound.

## 2. Sources and reuse

The structure, style and much of the code come from the sibling projects:

| From | Reused as |
| --- | --- |
| mayhem-miner | `core/random.ts` (rng), the voxel mesher and joint rig (`render/characters.ts`), `render/tier.ts` (copied verbatim), the composer / Governor / context-loss handling in `render/view.ts`, `render/preview.ts`, `ui/menu.ts` (main menu, sheets, spatial focus, pager, carousels), `fx/audio.ts` (synth and scheduler), `fx/effects.ts` (spark pool), `main.ts` flow, `scripts/ts-resolve.mjs`, `scripts/smoke.py` |
| voxel-planet | value noise and fbm (`core/random.ts`), `fx/clouds.ts` (instanced voxel clouds) and `fx/birds.ts` (flocks), ported with a `scale` option |
| thrust-force | the tier rules (via mayhem-miner) and the procedural-name approach (`worldName`) |

Voxel Planet's planet mesher (`core/voxel.ts`) streams a cube-sphere and doesn't fit a small
island, so terrain has its own mesher (`render/terrain.ts`).

## 3. Architecture

- `src/core/` is pure: no DOM and no three.js, so `scripts/check.ts` runs it headless.
  `world.ts` holds the land, `game.ts` the rules and the AI, `palette.ts` the colours, `save.ts` progress.
- `src/render/` reads game state and never writes it.
- `src/ui/` holds the DOM HUD and menus. `src/player/input.ts` handles devices. `main.ts` wires it all together.
- The game ticks at 20 Hz (`TICK`). Rendering interpolates walkers by `game.alpha`.

## 4. Worlds

`makeWorld(n)`: seed `n * 7919 + 1337`. fbm value noise is shaped into an island by a mixed
radial / square falloff. Sea level is a quantile, so 38-55% of cells are sea, and the land
heights follow `t^1.25 × MAX_H`. The edge ring is always sea. `relax()` then enforces the
one-step rule. Trees and rocks come from the biome's densities. Two start cells sit at about
(27%, 32%) and (73%, 68%) of the map with their 5 × 5 squares cleared. Biome = `n % 4`.
Names come from onset + mid + coda syllables (`worldName`).

## 5. Terraforming

One rule: **no two 8-neighbours differ by more than one level**. `raise` / `lower` change one
column, then `spread` pushes neighbours until the rule holds again. Every changed cell loses
its decor and is reported, and the game ruins any building on a changed cell. Quake = 16
random raises / lowers in radius 3 plus boulders. Volcano = five raises at one point (the
spread makes the cone) plus boulders. Swamp marks up to 8 empty land cells. Flood raises the
sea (max 3) and ruins flooded buildings.

## 6. Rules

- **Settling:** a walker founds a building on land with no decor and no building within 2
  cells, if at least 3 of the 24 cells around are flat and free. Level = `levelFor(flat)` with
  thresholds `FLAT_FOR = [0, 4, 9, 14, 19, 24]` (tent … castle), re-checked every second.
- **Growth:** each level has a capacity and growth rate (`LEVELS`). A full building (half full
  while gathering) sends out a walker with half its people; walker kind = building level. A
  tribe has at most `MAX_WALKERS` (48) walkers.
- **Combat:** enemy walkers within 0.6 cells fight. Each loses
  `2 + 0.25 × foe.str + 0.5 × foe.kind (+6 champion)` per second. A walker on an enemy building
  storms it at once: if its strength (×2 for a champion) beats the people inside, it takes the
  building, leaves a garrison and marches on with what's left; otherwise it dies and the
  defenders lose that much.
- **Hazards:** a walker standing on water drowns, and on swamp sinks (the swamp is used up).
  Walkers steer around both.
- **Mana:** `+(1 + pop × 0.01)` per second, capped at 8/s and 500 total. Costs are in `POWERS`.
- **Influence:** raise, lower and the totem only work within 5 cells (Chebyshev) of the
  tribe's buildings, walkers or totem.
- **Behaviours:** settle; gather (march to the totem and merge); fight (go for the nearest enemy,
  with buildings counting as closer, ×0.6). Champions always fight.
- **End:** a tribe with no buildings and no walkers has lost.

## 7. Rival AI

`Rival` thinks every `2.4 − 1.4 × skill` s, where `skillFor(n) = min(1, 0.15 + 0.06 n)`. Each
think it does `1 + 3 × skill` flatten casts around a random settlement (toward that settlement's
height). With chance `0.1 + 0.3 × skill` it works a miracle on the enemy's best settlement:
swamp or quake, volcano above skill 0.35, flood above 0.6. A champion comes at skill > 0.4 with
200+ mana. Behaviour: it settles until strong (`pop > foe × (1.7 − 0.7 × skill)` with 4+
walkers). Then, above skill 0.45, it plants its totem at the settlement nearest the enemy and
gathers for 15 s before fighting for 40 s, and it keeps fighting while it has 2.5 × the
enemy's people. It casts with the same rules and costs as the player. In attract mode both
tribes are AI.

## 8. Rendering

- Terrain: 36 chunks of 8 × 8 cells. Only chunks whose cells (or their neighbours) changed are
  rebuilt (`dirtyChunks` against a snapshot). A sea change rebuilds all of them.
- Water is one box over the island, its top at `(sea + 0.62) × STEP`, with a scrolling pixel
  texture. Lava (ember) is an HDR `MeshBasicMaterial`, so it blooms.
- Decor and buildings are InstancedMeshes (one per model, plus one for its glow voxels),
  refilled every frame for buildings and on terrain change for decor.
- Walkers are rigged models cloned from cached templates. Facing follows movement, height
  eases to the column under them, and the pose comes from fight, walk, cheer (gathered) or idle.
- Camera: orbit at pitch ≈ 53°, distance 10-62, with a slow sway in yaw and pitch (off under
  reduced motion). Attract mode turns slowly. Quakes and volcanoes shake it.
- Clouds drift below the island (`createClouds(…, scale 0.24, lift −30)`) and birds cross
  above it (`scale 0.13`).
- Post: RenderPass → UnrealBloomPass (bloom tiers) → OutputPass on a HalfFloat MSAA target.

## 9. Look and feel

- **Micro-voxels:** model voxels ("macro") are meshed as `SUB = 3` micro-voxels per axis. The
  macro voxel sets the shade and the micro-voxels add finer jitter. Terrain uses `MICRO = 4`
  tiles per cell edge (a level is 2 tiles tall), with a few half-height tufts and pebbles on top.
- **Biomes** (`core/palette.ts`): meadow, dunes, frost, ember. Each defines sea, sand, a low-to-high
  land gradient, rock, snow, earth, stone, swamp, sky and lights.
- **UI theme:** a "book of worlds". Parchment panels with dark ink and gold-leaf frames over a
  dawn sky, Cinzel Decorative titles, Cinzel headings, Pixelify Sans text. Toolbar icons are
  8 × 8 pixel-art SVGs (`ui/hud.ts` `ICONS`).
- **Splash emblem:** an isometric voxel island built by an inline script in `index.html`. CSS
  drops the cubes in tier by tier, then the island floats, the sun turns, the beam pulses and
  the banner waves. It plays before the game's JS has loaded. The app icon
  (`public/icons/icon.svg`) is the same island; `python scripts/icons.py` renders the PNGs.

## 10. Characters

Tribes: Dawn (blue / gold) and Dusk (crimson / soot). Walker kinds, by the building they left:
forager (tent), farmer (hut: straw hat, hoe), hunter (cottage: fur hood, bow), spearman
(longhouse: shield, spear), knight (keep: helm, plume, sword, kite shield), lord (castle: crown,
cape, sceptre), plus the champion (a miracle: gold armour, glowing blade, 1.35× size) and the
shaman (dances at the totem). Skin and hair vary per walker. Buildings are six voxel models per
tribe, with roofs, banners and flags in its colours.

## 11. Input and UI

See `player/input.ts` for every binding. Menus are plain buttons (`ui/menu.ts`) driven by mouse,
touch, arrows and gamepad. How to play has five pages, including two carousels with live
voxel previews (`render/preview.ts`). Touch layout: joystick bottom-left. The toolbar sits
bottom-right in portrait and top-right in landscape.

## 12. Checks and tooling

- `npm run check`: `scripts/check.ts`. It covers worlds 0-39 (land share, one-step rule, starts,
  names), terraforming invariants, settlement levels, ruin, influence, mana, combat,
  deterministic replays, AI-vs-AI growth, an idle player surviving world 1, a strong rival
  beating an idle player, and the GPU tiers.
- `python scripts/smoke.py` with `npm run preview` running: browser smoke on desktop and on
  phones in portrait and landscape.
- `npm run typecheck`, `npm run build`, `npm run format`.
