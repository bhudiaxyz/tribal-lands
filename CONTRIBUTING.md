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
| thrust-force | the tier rules (via mayhem-miner), the banded difficulty curve (with mayhem-miner, `core/difficulty.ts`) and the procedural-name approach (`worldName`) |
| voxel-planet (tiers) | the fifth `very-low` tier, its mobile GPU classification and its world-detail knobs (clouds, birds, ground / foliage detail) in `render/tier.ts` |

Voxel Planet's planet mesher (`core/voxel.ts`) streams a cube-sphere and doesn't fit a small
island, so terrain has its own mesher (`render/terrain.ts`).

## 3. Architecture

```text
src/core/      pure rules, no DOM or three.js
  world.ts       the land: generation, terraforming, decor (trees, rocks, undergrowth, food, swamp)
  game.ts        the rules: settlements, walkers, powers, eras, wonders, alignment, overlays' data
  rival.ts       the rival god's AI (only Game.cast)
  difficulty.ts  the difficulty curve: bands of ten worlds
  palette.ts, save.ts, random.ts
src/render/    reads game state, never writes it
  voxel.ts       shared: the macro / micro mesher, materials, Geo builder, roof and wall shapes,
                 common colours, era palettes, the tier's voxel detail
  characters.ts  people: the rigged walker models and their animation
  buildings.ts   settlements (six levels, variants, specialists), totem, war banner, Wonder, hand
  nature.ts      trees, undergrowth and boulders per biome
  food.ts        food patches per biome: fruit, herbs, fungi, root crops (kept apart from scenery)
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
- **Sea share:** from the world's difficulty band (`difficulty(n).sea`, 38% rising to 55%), ± 3%.
- **Decor:** trees, rocks, food (`DECO_FOOD`) and undergrowth (`DECO_FLORA`) come from each
  biome's densities.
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

- **Decor:** trees and boulders block building. Swamp kills the next walker on it. Undergrowth and
  food are `openDeco`: they count as free, flat land and are cleared when a settlement is founded
  on them.
- **Settling:** a walker founds a building on open land with no building within 2 cells, if at
  least 3 of the 24 cells around are flat and free. Level = `levelFor(flat)`, with thresholds
  `FLAT_FOR = [0, 4, 9, 14, 19, 24]` (tent … castle), re-checked every second.
- **Specialist buildings:** `roleFor(cell, seed)` gives each cell a fixed role. Half are homes; the
  rest are split between temple, armoury, house of healing, granary and watchtower. A role takes
  effect from `ROLE_LEVEL` (cottage) up (`roleOf`):

  | Role | Effect | Adjacency (`neighbours`, within `ADJ` = 3 cells, once a second) |
  | --- | --- | --- |
  | temple | its people count twice for mana | +25% more per own home around it, up to 4 |
  | armoury | walkers it sends out are 30% stronger | cancelled if another own armoury is near |
  | house of healing | its people grow 50% faster | own homes around it grow 20% faster |
  | granary | holds 25% more people (`capOf`) | — |
  | watchtower | shaping reach +3 cells around it | +5 on high ground (height ≥ `MAX_H` − 2) |

- **Food:** every food patch within `ADJ` of a settlement adds `FOOD_GROWTH` (5%) growth, up to
  `FOOD_MAX` (5) patches.
- **Eras** (`ERAS`): Stone, Bronze (peak population 600), Iron (1500). A tribe's era never falls.
  Walkers leave `× 1, 1.15, 1.3` stronger; the view dresses buildings and gear for the era.
- **Alignment** (`align`, −1 wrathful … +1 benevolent): each power has an `align` shift (Blessing
  +0.12, the Wonder +0.05, quake −0.06, swamp −0.05, volcano −0.1, flood −0.12, champion −0.02);
  each settlement level-up adds +0.004, and it drifts back toward 0 by 0.004 a second. Past
  `ALIGN_ON` (0.35): benevolent tribes grow 15% faster, and each of their keeps and castles may win
  over an enemy tent or hut within 5 cells (2% × align a second); wrathful tribes' walkers hit 25%
  harder and their warlike miracles (`wrath`) cost 15% less (`costOf`).
- **Wonder:** cast on a level, empty 3 × 3 site within reach (one per tribe). Gathering walkers
  march to it and give it their strength (`donate`); at `WONDER_GOAL` (800) its tribe wins.
  Enemy walkers storm it (progress − 2 × their strength); moving the ground under it, or a flood
  over it, destroys it. Nothing can be built on its cells.
- **Blessing:** own settlements within 4 cells grow twice as fast for 30 s; own walkers there
  gain 25% strength.
- **Flatten:** levels the 8 cells around a cell to its height, one raise or lower (1 mana) a step,
  skipping cells with buildings; the spread never moves the centre. A drag casts it on every new
  cell (main.ts).
- **Growth:** each level has a capacity and a growth rate (`LEVELS`). A full building (half full
  while gathering) sends out a walker with half its people; the walker's kind is the building's
  level. A tribe has at most `MAX_WALKERS` (48) walkers, counted once per tick.
- **Combat:**
  - Enemy walkers within 0.6 cells fight. Each loses
    `2 + 0.25 × foe.str + 0.5 × foe.kind (+6 for a champion)` per second.
  - A walker on an enemy building storms it at once. If its strength (×2 for a champion) beats
    the people inside, it takes the building, leaves a garrison and marches on with what's left.
    Otherwise it dies and the defenders lose that much.
- **Pathfinding:** walkers step along a breadth-first search over walkable land (no water, no
  swamp, no cutting diagonally past water), `pathTo(from, goal)`. Fighters first march to their
  tribe's war banner (until within 3 cells; each walker remembers the banner it reached, `rally`,
  so it is then free to fight), then to the nearest reachable enemy walker, settlement or wonder.
  With no land route they count as `stuck`, and settle meanwhile.
- **Hazards:** a walker standing on water drowns; on swamp it sinks (the swamp is used up).
- **Mana:** `+(1 + pop × 0.01)` per second, with temple people counted twice, capped at 8/s and
  500 total. Costs are in `POWERS`.
- **Influence:** raise, lower, flatten, the totem and the Wonder only work within 5 cells
  (Chebyshev) of the tribe's buildings, walkers or totem (7 for the player on the first difficulty
  band), more round watchtowers (`influenceMap` is the same rule as a map).
- **Behaviours:**
  - settle
  - gather: march to the totem and merge, or with a Wonder, build it
  - fight: rally at the war banner, then go for the nearest reachable enemy

  Champions always fight.
- **Overlays:** `flatMap()` (per cell: −1 or the flat free cells around), `influenceMap(t)`,
  `territoryMap()` (the tribe of the nearest settlement within `ADJ`, −1 for none or a tie).
- **End:** a tribe with no buildings and no walkers has lost (`victory` "conquest"); a complete
  Wonder wins at once ("wonder").

## 7. Rival AI

`Rival` (`core/rival.ts`) thinks every `2.4 − 1.4 × skill` s, with skill from the world's
difficulty (§13). It uses the same `Game.cast` rules and costs as the player. Each think:

1. **Flatten:** `1 + 2 × skill` flatten casts on its settlements. Skipped when **dominant** (more
   than 3 × the enemy's people), and held back below 260 mana while saving for a Wonder.
2. **Blessing:** on its biggest settlement when rich (160+) and at peace.
3. **Wonder** (from band 5): on the first level site near its settlements, at 230+ mana.
4. **Miracles:** with chance `0.1 + 0.3 × skill` (every think when dominant), a swamp or quake on
   the enemy's best settlement (any settlement when dominant); volcano from band 2, flood from
   band 4 (`RIVAL_UNLOCKS`). A champion from band 3, with 200+ mana.
5. **Causeways:** if its fighters reported `stuck`, it raises the first water cell on the line from
   its settlement nearest the enemy toward the nearest enemy settlement or walker.
6. **Behaviour:**
   - It settles until strong: `pop > foe × (1.7 − 0.7 × skill)`, with 4+ walkers, 4+ settlements
     and a minute of play (early walkers are still looking for land).
   - Then, above skill 0.45 or with a Wonder, it gathers for 15 s (at its Wonder, building it, or
     at a totem planted at the front) before fighting for 40 s.
   - While fighting, its war banner follows the front: the enemy's Wonder, else the enemy
     settlement nearest its own.
   - It keeps fighting while it has 2.5 × the enemy's people.

In attract mode both tribes are AI.

## 8. Rendering

- **Terrain:** 36 chunks of 8 × 8 cells. Only chunks whose cells, or their neighbours, changed
  are rebuilt (`dirtyChunks` against a snapshot); a sea change rebuilds them all.
- **Water:** one box over the island, its top at `(sea + 0.62) × STEP`. Lava (ember) is an HDR
  `MeshBasicMaterial`, so it blooms.
- **Instancing:** decor (trees, rocks, undergrowth, food) and buildings are InstancedMeshes, one
  per model plus one for its glow voxels. Buildings are keyed by model, tribe and era, created the
  first time one is needed, refilled every frame and skip frustum culling; decor is refilled when
  the terrain changes (and drawn at the tier's undergrowth share).
- **Banners, wonders, totems:** a war banner per tribe; a Wonder model per construction stage
  (`WONDER_STAGES`); the totem's sun disc swapped by alignment mood.
- **Cursor:** a glowing voxel rim on the cell, and the god's hand above it (`handGeo`), bobbing,
  slamming down on a cast (`strike`), clenched while sculpting (`setFist`).
- **Overlay:** one micro-voxel tile per cell (instanced, translucent, tinted per cell), refreshed
  every 0.5 s and on terrain changes; off → flat land → reach → territory (O / the overlay button).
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
- **Tiers:** five, down to 2016-18 phones (§14).

## 9. Look and feel

**Macro / micro voxels.** Every object in the world is built the same way. A chunky silhouette
is designed in **macro** voxels, and each macro voxel is made of finer **micro** voxels. The
macro voxel sets the base shade and its micro voxels add finer jitter.

| Object | Macro | Micro | Where |
| --- | --- | --- | --- |
| Terrain columns | 1 cell (a level is 0.5 tall) | 1/4 tiles, plus a few tufts and pebbles | `render/terrain.ts` (`MICRO`) |
| Water and lava | 1 cell shade | 1/4 texels, drifting in whole texels | `render/view.ts` (`waterTexture`) |
| Buildings, banner, Wonder, totem, trees, undergrowth, food, boulders, hand, cursor | 1/12 (`BV`) | 1/36 (`SUB` = 3) | `render/voxel.ts` |
| Overlay tiles | 11/12 cell | 1/36 | `render/view.ts` (`overlayMesh`) |
| Walkers | 1/28 (`VOX`) | 1/84 | `render/characters.ts` |
| Birds | 0.14 × flock scale | ÷ 3 | `fx/birds.ts` |
| Clouds | 2 × scale (snapped puffs) | ÷ 3, sampled in the shader | `fx/clouds.ts` |
| Chips (particles) | — | loose 1/8 cubes | `fx/effects.ts` |

- **Biomes** (`core/palette.ts`): meadow, dunes, frost, ember. Each defines sea, sand, a low-to-high
  land gradient, rock, snow, earth, stone, swamp, sky and lights.
On older devices the micro detail drops (`SUB` 3 → 2 → 1, terrain `MICRO` 4 → 2; §14); the macro
shapes never change.

- **Nature** (`render/nature.ts`): four trees, four undergrowth plants and four boulder types per
  biome (names in `NATURE_NAMES`). Frost stones carry snow and ember stones lava veins.
- **Food** (`render/food.ts`, separate from scenery): fruit, herbs and fungi, and root crops (leafy
  tops above the soil, the root showing at the crown): meadow mushrooms, raspberries, herbs,
  carrots, potatoes, turnips; dune figs, melons, sage, onions, sweet potatoes; frost
  lingonberries, snowcaps, juniper, beets, swedes; ember fire peppers, ash truffles, ember-root,
  ash yams (names in `FOOD_NAMES`).
- **Eras** (`forEra` in `render/voxel.ts`): the same models in each age's materials. Stone: flint
  and rough stone. Bronze: bronze metal, dressed sandstone, terracotta tiles. Iron: steel,
  blue-grey granite, slate.
- **UI theme:** a "book of worlds". Parchment panels with dark ink and gold-leaf frames over a dawn
  sky, Marcellus SC (chiselled Roman small capitals, one weight) for titles and headings, Pixelify
  Sans text. The splash title is made bold with a thin outline in the letters' own colour
  (`-webkit-text-stroke`), never `font-weight: bold`, which browsers fake differently. Toolbar icons are 8 × 8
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
- the war banner, the Wonder in `WONDER_STAGES` construction stages (scaffolding round the rising
  tier, a golden shrine and flame when complete), the totem with three sun-disc moods, and the
  god's hand (open and clenched)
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

How to play has eight pages: rules, powers, controls, then five carousels with live voxel
previews (`render/preview.ts`): Settlements (levels and variants), Buildings (specialists, the
Wonder, the war banner, the totem), Trees, plants & stones, Food, and The people (walkers cycle
walk, fight, idle and cheer).

Touch layout: joystick bottom-left. The toolbar sits bottom-right in portrait and top-right in
landscape.

## 12. Checks and tooling

- `npm run check` (`scripts/check.ts`) covers (see also §13 and §14):
  - worlds 0-39: land share, the one-step rule, starts, names
  - terraforming invariants
  - settlement levels, ruin, influence, mana, combat
  - undergrowth, specialist roles, pathfinding round water and the stuck report
  - flatten, the war banner, adjacency, eras, the Wonder win, alignment, Blessing, food, the
    overlays (they match the rules), the difficulty curve
  - the daily world, modes, stars and every band challenge
  - deterministic replays and AI-vs-AI growth
  - an idle player surviving world 1, and a strong rival beating an idle player on at least 6 of
    8 worlds within 30 minutes
  - the GPU tiers
- `python scripts/smoke.py`, with `npm run preview` running: a browser smoke test on desktop and
  on phones in portrait and landscape. It checks the menu (including the Daily world and the
  Difficulty cycle), How to play, casting, panning, the
  view buttons (on screen, clear of the toolbar, tilt and reset working) and pause.
- `npm run typecheck`, `npm run build`, `npm run format`.

## 13. Difficulty

`core/difficulty.ts` follows the sibling projects (mayhem-miner's caverns, thrust-force's
planets): one curve, every knob from the world number. With `band = ⌊n / 10⌋` and
`within = (n mod 10) / 9`, progress is `t = (band + 0.2 · within) / 9.2`. Inside a band the curve
creeps up only 20% of a band step; each new band is a clear step; it saturates at world 100.

| Band | Worlds | Name |
| --- | --- | --- |
| 1 | 1-10 | Very easy |
| 2 | 11-20 | Easy |
| 3 | 21-30 | Gentle |
| 4 | 31-40 | Steady |
| 5 | 41-50 | Tricky |
| 6 | 51-60 | Hard |
| 7 | 61-70 | Harder |
| 8 | 71-80 | Very hard |
| 9 | 81-90 | Brutal |
| 10 | 91-100+ | Godlike |

| Knob | Very easy → Godlike |
| --- | --- |
| Rival skill (`skill`) | 0.08 → 1 |
| Starting mana (player, rival) | 90, 25 → 30, 80 |
| Starting walkers (player, rival) | 4, 2 → 3, 5 |
| Sea share | 38% → 55% |
| Player's extra reach | +2 cells in band 1, then 0 |

The rival's tools arrive a band at a time (`RIVAL_UNLOCKS`): volcano from band 2, champion from 3,
flood from 4, Wonder from 5. The Book of Worlds and the intro card show each world's band.
`scripts/check.ts` asserts the curve never eases and the unlocks arrive in order.

**Grading on top of the curve:**

- **Modes** (`MODES`, main menu "Difficulty"): Pilgrim −1 band, Chieftain 0, God-king +1, applied
  to every world as `shift` (`difficulty(n, shift)`; the ends of the curve hold). Saved as
  `save.mode`.
- **Adaptive ease:** each loss on a world counts (`save.losses`); from the second loss in a row the
  defeat card also offers "Try again, one band easier" (shift −1 more, that attempt only, never
  forced). A win clears the count.
- **Stars** (`starsFor`, `Game.stars()`): one for winning, one for winning within par
  (`difficulty(n).par`, 8 minutes rising to 16), one for winning by Wonder or losing fewer than
  `STAR_LOSSES` (10) settlements. The best per world is saved (`save.stars`) and shown in the Book
  of Worlds; the victory card says what earned each star.
- **Band challenges** (`challengeFor`, `CHALLENGES`): the tenth world of each band has a twist, in
  turn: the drowning isle (sea starts a level high; the rival floods from band 1), the race (the
  rival starts with a Wonder), scarce land (10% more sea), the champion (a rival champion from the
  start), barren land (no food), the war chest (the rival starts with 400 mana).
- **The daily world** (after thrust-force's daily planet): `todaySeed()` (yyyymmdd) replaces the
  layout seed, so everyone gets the same island and name that day, with difficulty from bands 3-6
  (`dailyN`) and no band challenge. The aim is to win within par; the fastest win per day is saved
  (`save.daily`).

## 15. Frame loop and idle

After thrust-force: the loop only runs while something animates. When nothing does (paused, game
over, a sheet open over the menu, reduced motion behind the menu, or on touch devices `MENU_SLEEP`
(90 s) without input behind the menu), it renders `SETTLE` (1.5 s) more so dialogs finish
animating, then stops requesting frames and suspends the audio clock. `wake()` restarts it: any
key, pointer, wheel or resize event, every flow change (menu, sheet, pause, resume, a new run),
and a 120 ms gamepad poll while asleep (gamepads can't wake a page by events). On touch devices,
play that has gone quiet (`CALM_AFTER`, 15 s without input) renders at `CALM_FPS` (30): the game
ticks at 20 Hz, so nothing is lost, and the next touch restores the full rate. The How to play
previews run their own loop only while the sheet is open; a hidden tab stops everything.

## 14. Device tiers

`render/tier.ts` extends mayhem-miner's four tiers with voxel-planet's fifth, `very-low`, and its
world-detail knobs. `classifyGpu` reads the WebGL renderer string, cores and memory; `?tier=`
overrides it. The Governor steps resolution, then bloom, then shadows down at runtime if frames
stay slow (its bar is relaxed on the 30 fps tier).

| Tier | Typical devices | DPR / pixels | MSAA, bloom, shadows | Micro voxels (`sub`, `micro`) | Undergrowth, clouds, birds | fps |
| --- | --- | --- | --- | --- | --- | --- |
| high | desktop discrete GPU, Apple Silicon | 2 / 8.3 MP | 4×, on, 2048 soft | 3, 4 | 100%, 30, 9 | display |
| mobile-high | 2021+ flagships, any WebGL2 iPhone / iPad | 2 / 3.7 MP | 2×, on, 1024 soft | 3, 4 | 100%, 20, 7 | 60 |
| mid | modern integrated, Adreno 630-690, Mali G76-78 / G610+ | 1.5 / 2.1 MP | 2×, on, off | 3, 4 | 100%, 16, 6 | 60 |
| low | old Intel UHD/HD, Adreno 610-620, Mali G52 / G57 / G72 | 1 / 1.3 MP | off | 2, 2 | 80%, 10, 5 | 60 |
| very-low | 2016-18 phones: Adreno 5xx, Mali G71 / T-series, PowerVR, ≤ 4 cores or ≤ 2 GB | 1 / 0.9 MP | off | 1, 2 | 50%, 6, none | 30 |

Voxel detail is set once at boot, before anything is meshed (`setVoxelDetail`, `setTerrainDetail`),
because every model's geometry is cached. `scripts/check.ts` asserts reference devices, including
2016-18 phones landing on `very-low`.
