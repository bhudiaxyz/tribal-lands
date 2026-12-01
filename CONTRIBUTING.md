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
| mayhem-miner | `core/random.ts` (rng), the voxel mesher (`render/voxel.ts`) and joint rig (`render/characters.ts`), `render/tier.ts`, the composer / Governor / context-loss handling in `render/view.ts`, `render/preview.ts`, `ui/menu.ts` (main menu, sheets, spatial focus, pager, carousels), `fx/audio.ts` (synth and scheduler), the pooled particles in `fx/effects.ts`, the `main.ts` flow, `scripts/ts-resolve.mjs`, `scripts/smoke.py` |
| voxel-planet | value noise and fbm (`core/random.ts`), `fx/clouds.ts` (instanced voxel clouds) and `fx/birds.ts` (flocks), ported with a `scale` option and changed to the macro / micro voxel look (§9) |
| thrust-force | the tier rules (via mayhem-miner) and the procedural-name approach (`worldName`) |

Voxel Planet's planet mesher (`core/voxel.ts`) streams a cube-sphere and doesn't fit a small
island, so terrain has its own mesher (`render/terrain.ts`).

## 3. Architecture

```text
src/core/      pure rules, no DOM or three.js: world.ts (land), game.ts (rules, AI), palette.ts, save.ts, random.ts
src/render/    reads game state, never writes it
  voxel.ts       shared: the macro / micro mesher, materials, Geo builder, roof and wall shapes, common colours
  characters.ts  people: the rigged walker models and their animation
  buildings.ts   settlements: six levels, variants, specialist buildings, the totem
  nature.ts      trees, undergrowth and boulders per biome
  terrain.ts     the chunked island mesh
  view.ts        the scene: instancing, walkers, camera, picking, post-processing
  preview.ts     How to play turntables
  tier.ts        GPU tiers and the Governor
src/fx/        effects.ts (chips), clouds.ts, birds.ts, audio.ts
src/ui/        hud.ts (HUD, toolbar, overview map), menu.ts (menus, sheets, How to play)
src/player/    input.ts (keyboard, mouse, touch, joystick, gamepad)
src/main.ts    composition root
```

The game ticks at 20 Hz (`TICK`). Rendering interpolates walkers by `game.alpha`.

## 4. Worlds

`makeWorld(n)` seeds the world with `n * 7919 + 1337`.

- **Shape:** fbm value noise is shaped into an island by a mixed radial / square falloff.
- **Sea and height:** sea level is a quantile, so 38-55% of cells are sea. Land heights follow
  `t^1.25 × MAX_H`. The edge ring is always sea. `relax()` then enforces the one-step rule.
- **Decor:** trees, rocks and undergrowth (`DECO_FLORA`) come from each biome's densities.
- **Starts:** two start cells sit at about (27%, 32%) and (73%, 68%) of the map. Their 5 × 5
  squares are cleared of trees and rocks.
- **Biome and name:** biome = `n % 4`. Names come from onset + mid + coda syllables (`worldName`).

## 5. Terraforming

One rule: **no two 8-neighbours differ by more than one level**. `raise` / `lower` change one
column, then `spread` pushes neighbours until the rule holds again. Every changed cell loses its
decor and is reported; the game ruins any building on a changed cell.

- **Quake:** 16 random raises / lowers in radius 3, plus boulders.
- **Volcano:** five raises at one point (the spread makes the cone), plus boulders.
- **Swamp:** marks up to 8 empty land cells.
- **Flood:** raises the sea (to `MAX_SEA` = 3) and ruins flooded buildings.

## 6. Rules

- **Decor:** trees and boulders block building. Swamp kills the next walker on it. Undergrowth is
  `openDeco`: it counts as free, flat land and is cleared when a settlement is founded on it.
- **Settling:** a walker founds a building on open land with no building within 2 cells, if at
  least 3 of the 24 cells around are flat and free. Level = `levelFor(flat)`, with thresholds
  `FLAT_FOR = [0, 4, 9, 14, 19, 24]` (tent … castle), re-checked every second.
- **Specialist buildings:** `roleFor(cell, seed)` gives each cell a fixed role. Half are homes; the
  rest are split between temple, armoury, house of healing, granary and watchtower. A role takes
  effect from `ROLE_LEVEL` (cottage) up (`roleOf`):

  | Role | Effect |
  | --- | --- |
  | temple | its people count twice for mana |
  | armoury | walkers it sends out are 30% stronger |
  | house of healing | its people grow 50% faster |
  | granary | holds 25% more people (`capOf`) |
  | watchtower | raise / lower influence reaches 3 cells further around it |

- **Growth:** each level has a capacity and a growth rate (`LEVELS`). A full building (half full
  while gathering) sends out a walker with half its people; the walker's kind is the building's
  level. A tribe has at most `MAX_WALKERS` (48) walkers, counted once per tick.
- **Combat:**
  - Enemy walkers within 0.6 cells fight. Each loses
    `2 + 0.25 × foe.str + 0.5 × foe.kind (+6 for a champion)` per second.
  - A walker on an enemy building storms it at once. If its strength (×2 for a champion) beats
    the people inside, it takes the building, leaves a garrison and marches on with what's left.
    Otherwise it dies and the defenders lose that much.
- **Pathfinding:** fighters step along a breadth-first search over walkable land (no water, no
  swamp, no cutting diagonally past water) to the nearest reachable enemy (`pathToFoe`). With no
  land route they count as `stuck`, and settle meanwhile.
- **Hazards:** a walker standing on water drowns; on swamp it sinks (the swamp is used up).
- **Mana:** `+(1 + pop × 0.01)` per second, with temple people counted twice, capped at 8/s and
  500 total. Costs are in `POWERS`.
- **Influence:** raise, lower and the totem only work within 5 cells (Chebyshev) of the tribe's
  buildings, walkers or totem, or 8 cells of a watchtower.
- **Behaviours:**
  - settle
  - gather: march to the totem and merge
  - fight: go for the nearest reachable enemy

  Champions always fight.
- **End:** a tribe with no buildings and no walkers has lost.

## 7. Rival AI

`Rival` thinks every `2.4 − 1.4 × skill` s, where `skillFor(n) = min(1, 0.15 + 0.06 n)`. It uses
the same `Game.cast` rules and costs as the player. Each think:

1. **Flatten:** `1 + 3 × skill` casts around a random settlement, toward that settlement's height.
   Skipped when **dominant** (more than 3 × the enemy's people).
2. **Miracles:** with chance `0.1 + 0.3 × skill` (every think when dominant), a swamp or quake on
   the enemy's best settlement (any settlement when dominant). Volcano becomes an option above
   skill 0.35, flood above 0.6. A champion comes at skill > 0.4 with 200+ mana.
3. **Causeways:** if its fighters reported `stuck`, it raises the first water cell on the line from
   its settlement nearest the enemy toward the nearest enemy settlement or walker.
4. **Behaviour:**
   - It settles until strong: `pop > foe × (1.7 − 0.7 × skill)`, with 4+ walkers.
   - Then, above skill 0.45, it plants its totem at the settlement nearest the enemy and gathers
     for 15 s before fighting for 40 s.
   - It keeps fighting while it has 2.5 × the enemy's people.

In attract mode both tribes are AI.

## 8. Rendering

- **Terrain:** 36 chunks of 8 × 8 cells. Only chunks whose cells, or their neighbours, changed
  are rebuilt (`dirtyChunks` against a snapshot); a sea change rebuilds them all.
- **Water:** one box over the island, its top at `(sea + 0.62) × STEP`. Lava (ember) is an HDR
  `MeshBasicMaterial`, so it blooms.
- **Instancing:** decor and buildings are InstancedMeshes, one per model and tribe plus one for
  its glow voxels. Buildings are refilled every frame and skip frustum culling; decor is
  refilled when the terrain changes.
- **Walkers:** rigged models cloned from cached templates (§10).
- **Camera:** orbits the target cell. The player turns it (any angle), tilts it from 18°
  (`PITCH_MIN`, low across the land) to 81° (`PITCH_MAX`, nearly top-down; default 53°) and zooms
  from distance 10 to 62. `resetView()` eases all three back to the defaults, turning the
  shortest way round; any real input takes over. A slow sway in yaw and pitch keeps the land
  reading in 3D (off under reduced motion). The camera never sinks below the ground beneath it.
  Attract mode turns slowly and returns to the default tilt. Quakes and volcanoes shake it.
- **Sky:** clouds drift below the island (`createClouds(…, scale 0.24, lift −30)`) and birds cross
  above it (`scale 0.13`).
- **Post:** RenderPass → UnrealBloomPass (bloom tiers) → OutputPass on a HalfFloat MSAA target.
- **Tiers:** `?tier=high|mobile-high|mid|low`. The Governor sheds resolution, then bloom, then
  shadows when frames stay slow.

## 9. Look and feel

**Macro / micro voxels.** Every object in the world is built the same way. A chunky silhouette
is designed in **macro** voxels, and each macro voxel is made of finer **micro** voxels. The
macro voxel sets the base shade and its micro voxels add finer jitter.

| Object | Macro | Micro | Where |
| --- | --- | --- | --- |
| Terrain columns | 1 cell (a level is 0.5 tall) | 1/4 tiles, plus a few tufts and pebbles | `render/terrain.ts` (`MICRO`) |
| Water and lava | 1 cell shade | 1/4 texels, drifting in whole texels | `render/view.ts` (`waterTexture`) |
| Buildings, trees, undergrowth, boulders, totem, cursor | 1/12 (`BV`) | 1/36 (`SUB` = 3) | `render/voxel.ts` |
| Walkers | 1/28 (`VOX`) | 1/84 | `render/characters.ts` |
| Birds | 0.14 × flock scale | ÷ 3 | `fx/birds.ts` |
| Clouds | 2 × scale (snapped puffs) | ÷ 3, sampled in the shader | `fx/clouds.ts` |
| Chips (particles) | — | loose 1/8 cubes | `fx/effects.ts` |

- **Biomes** (`core/palette.ts`): meadow, dunes, frost, ember. Each defines sea, sand, a low-to-high
  land gradient, rock, snow, earth, stone, swamp, sky and lights.
- **Nature** (`render/nature.ts`): four trees, four undergrowth plants and four boulder types per
  biome (names in `NATURE_NAMES`). Frost stones carry snow and ember stones lava veins.
- **UI theme:** a "book of worlds". Parchment panels with dark ink and gold-leaf frames over a dawn
  sky, Cinzel Decorative titles, Cinzel headings, Pixelify Sans text. Toolbar icons are 8 × 8
  pixel-art SVGs (`ui/hud.ts` `ICONS`).
- **Splash emblem:** an isometric voxel island built by an inline script in `index.html`. CSS drops
  the cubes in tier by tier, then the island floats, the sun turns, the beam pulses and the banner
  waves. The app icon (`public/icons/icon.svg`) is the same island; `python scripts/icons.py`
  renders the PNGs.

## 10. Characters and buildings

**People** (`render/characters.ts`). Tribes: Dawn (blue / gold) and Dusk (crimson / soot).
Walker kinds, by the building they left:

- forager (tent)
- farmer (hut: straw hat, hoe)
- hunter (cottage: fur hood, bow)
- spearman (longhouse: shield, spear)
- knight (keep: helm, plume, sword, kite shield)
- lord (castle: crown, cape, sceptre)
- champion (a miracle: gold armour, glowing blade, 1.35× size)
- shaman (dances at the totem)

Skin and hair vary per walker.

**Animation.** Every joint eases toward its mode's target pose, and each walker is offset in time
so crowds never move in step.

| Mode | Motion |
| --- | --- |
| idle | breathing, weight shift, looking about, a periodic scratch, wave or stretch |
| walk | stride matched to distance walked, shoulder counter-twist, head bob, forward lean; shields half raised |
| fight | braced stance, shield up, and the kind's style: chop (wind up, strike), jab (alternating fists), thrust (spear driven forward) or wave (sceptre) |
| cheer | arms up and jumping while gathered |
| dance | the shaman |
| die | a backward topple with flung arms |

The view adds the rest (`syncWalkers`):

- new walkers pop in at their doorway
- walkers face their foe in a fight
- walkers hop as they step between terrace levels
- fallen walkers (`die` / `drown` / `sink` events carry the walker id; `View.fall`) topple, then
  sink into the ground
- walkers who settle, go home or merge shrink away

**Buildings** (`render/buildings.ts`). `BUILDING_MODELS`:

- the six levels
- the yurt and shed variants (about 40% of tents and huts, fixed per cell)
- one model per specialist role: temple (stepped platform, marble shrine, gold roof, flame),
  armoury (stone hall, iron roof, shields, spear rack, forge), house of healing (white walls,
  green roof, herb garden, green lamps; deliberately no cross), granary (silo on stilts, thatch,
  sacks), watchtower (braced legs, platform, beacon, roof, flag)

`buildingModel(b)` picks a building's model.

## 11. Input and UI

See `player/input.ts` for every binding.

The view controls work on every device:

| Action | Desktop | Touch | Gamepad |
| --- | --- | --- | --- |
| Turn | Q / E, right- or middle-drag sideways | two-finger twist | right stick sideways |
| Tilt | R / V, PgUp / PgDn, right-drag up / down | two-finger slide up / down | right stick up / down |
| Zoom | wheel, Z / X, + / − | pinch | triggers |
| Reset | 0 / Home | ⌂ button | R3 |

The `#view-ctl` buttons (turn, tilt, zoom; hold to repeat; ⌂ resets) are shown on desktop and
touch alike: a column on the right edge on desktop, a 2-column grid under the pause button in
touch portrait, a row along the bottom centre in touch landscape. Menus are plain buttons (`ui/menu.ts`) driven by mouse,
touch, arrows and gamepad.

How to play has six pages: rules, powers, controls, then three carousels with live voxel
previews (`render/preview.ts`). The carousels are Settlements, Trees, plants & stones, and The
people; walkers cycle walk, fight, idle and cheer.

Touch layout: joystick bottom-left. The toolbar sits bottom-right in portrait and top-right in
landscape.

## 12. Checks and tooling

- `npm run check` (`scripts/check.ts`) covers:
  - worlds 0-39: land share, the one-step rule, starts, names
  - terraforming invariants
  - settlement levels, ruin, influence, mana, combat
  - undergrowth, specialist roles, pathfinding round water and the stuck report
  - deterministic replays and AI-vs-AI growth
  - an idle player surviving world 1, and a strong rival beating an idle player on at least 6 of
    8 worlds within 30 minutes
  - the GPU tiers
- `python scripts/smoke.py`, with `npm run preview` running: a browser smoke test on desktop and
  on phones in portrait and landscape. It checks the menu, How to play, casting, panning, the
  view buttons (on screen, clear of the toolbar, tilt and reset working) and pause.
- `npm run typecheck`, `npm run build`, `npm run format`.
