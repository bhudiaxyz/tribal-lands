# Tribal Lands — design and contributor guide

Technical notes for anyone changing the game. Source file headers cite these sections.

## 1. Overview

A god game on a floating voxel island of up to 48 × 48 cells (`MAX_N`). The player is a god: they terraform the land,
and their tribe settles, grows and fights on its own. Mechanics follow the genre (terraform,
settle by flat land, mana from population, divine powers, a rival god). Everything else is
original: worlds, names, art, sound.

## Contents

1. [Overview](#1-overview)
2. [Sources and reuse](#2-sources-and-reuse)
3. [Architecture](#3-architecture)
4. [Worlds](#4-worlds)
5. [Terraforming](#5-terraforming)
6. [Rules](#6-rules)
7. [Rival AI](#7-rival-ai)
8. [Rendering](#8-rendering)
9. [Look and feel](#9-look-and-feel)
10. [Characters and buildings](#10-characters-and-buildings)
11. [Input and UI](#11-input-and-ui)
12. [Checks and tooling](#12-checks-and-tooling)
13. [Difficulty](#13-difficulty)
14. [Device tiers](#14-device-tiers)
15. [Frame loop and idle](#15-frame-loop-and-idle)

## 2. Sources and reuse

The structure, style and much of the code come from the sibling projects:

| From | Reused as |
| --- | --- |
| mayhem-miner | `rng` (`lib/math.ts`), the voxel mesher (`render/voxel.ts`) and joint rig (`render/characters.ts`), `render/tier.ts`, the composer / Governor / context-loss handling in `render/view.ts`, `render/preview.ts`, `ui/menu.ts` (main menu, sheets, spatial focus, pager, carousels), `components/audio.ts` (synth and scheduler), the pooled particles in `render/effects.ts`, the `main.ts` flow, `scripts/ts-resolve.mjs`, `scripts/smoke.py` |
| voxel-planet | value noise and fbm (`lib/noise.ts`), `render/clouds.ts` (instanced voxel clouds) and `render/birds.ts` (flocks), ported with a `scale` option and changed to the macro / micro voxel look (§9) |
| thrust-force | the tier rules (via mayhem-miner), the banded difficulty curve (with mayhem-miner, `sim/difficulty.ts`) and the procedural-name approach (`worldName`) |
| voxel-planet (tiers) | the fifth `very-low` tier, its mobile GPU classification and its world-detail knobs (clouds, birds, ground / foliage detail) in `render/tier.ts` |

Voxel Planet's planet mesher (`core/voxel.ts`) streams a cube-sphere and doesn't fit a small
island, so terrain has its own mesher (`render/terrain.ts`).

## 3. Architecture

```text
src/core/      pure rules, no DOM or three.js
  world.ts       the land: generation, terraforming, decor (trees, rocks, undergrowth, food, swamp)
  rules.ts       the rules' vocabulary: powers, levels, roles, eras, types, tuning constants
  game.ts        the simulation: settlements, walkers, casting, eras, wonders, alignment, overlays' data
  rival.ts       the rival god's AI (only Game.cast)
  difficulty.ts  the difficulty curve: bands of ten worlds
  colors.ts      every shared colour, named (pure, no imports)
  math.ts        shared numeric helpers (clamp, lerp) and the seeded rng (after trench-run)
  palette.ts (biome and tribe colours, cssHex), noise.ts (value noise, fbm)
src/render/    reads game state, never writes it; owns all Three.js scene and visual-effect code
  voxel.ts       shared: the macro / micro mesher (with surface relief), materials, Geo builder,
                 roof and wall shapes, the tier's voxel detail
  materials.ts   shared: the era palettes (forEra)
  characters.ts  people: the rigged walker models and their animation
  buildings.ts   settlements (six levels, variants, specialists), totem, war banner, Wonder, hand
  nature.ts      trees, undergrowth and boulders per biome
  food.ts        food patches per biome: fruit, herbs, fungi, root crops (kept apart from scenery)
  terrain.ts     the chunked island mesh
  fx.ts          particle presets: digging, rubble, dust, eruptions, quakes, spray, farming
  effects.ts     the pooled micro-voxel particles used by those presets
  birds.ts       voxel bird flocks
  clouds.ts      drifting voxel clouds
  weather.ts     weather drops and waterfalls
  view.ts        the scene: world build, decor, wildlife, hand, picking, post-processing, Governor
  camera.ts      the god's-eye camera: orbit, tilt, zoom, glide, follow, reset, shake
  settlements.ts the view's buildings (instanced per model / tribe / era), torches, smoke,
                 banners, Wonders, holy sites, totems, scaffolding, the idle warm-up
  walkers.ts     the view's walker models: pop-in, poses, falls, contact shadows
  tiles.ts       the view's tile layers: planning overlay, cast preview, impact rings, ice, fog
  surfaces.ts    the view's stand-alone parts: water (shore, sun glints, rain rings), sky, fog /
                 ice / overlay / preview tiles, cursor, contact-shadow blob, the diorama pass
  territory.ts   the marks tribes leave: borders round each tribe's land, worn paths
  daylight.ts    the day and night cycle: lights, sky, fog and cloud tints, lightning, lava
                 light, seasons, torches' and windows' glow
  preview.ts     How to play turntables
  tier.ts        GPU tiers and the Governor
src/fx/        audio.ts (sound synthesis and scheduling; no scene or geometry code)
src/ui/        hud.ts (HUD, toolbar, overview map, overlay colours, hover info), menu.ts (menus,
               sheets, How to play), scores.ts (High scores, Hall of Fame, name prompt),
               emblem.ts (the splash art), tutorial.ts (the basic, intermediate and advanced tutorials),
               options.ts (the Options sheet)
src/player/    input.ts (keyboard, mouse, touch, joystick, gamepad), device.ts (touch, reduced motion,
               phone browser, wake lock, full screen; after trench-run and thrust-force)
src/store/     local_scores.ts (the tl-save localStorage record: progress, stars, the High scores table),
               remote_scores.ts (the online Hall of Fame over Supabase's REST API; db/high_scores.sql)
src/main.ts    composition root
```

The game ticks at 20 Hz (`TICK`). Rendering interpolates walkers by `game.alpha`.

Imports run one way: `core` imports nothing outside it; `player` and `fx` may import `core`;
`render` may import `core` and device capabilities from `player`; `store` depends on `core` at
runtime (its `Quality` type is a type-only import from `render/tier.ts`); `ui` may import
`core`, `player`, `fx`, `render` and `store`; and `main.ts` is the composition root. Keep
Three.js scene effects in `render`, not `fx`, so the renderer owns their geometry and lifecycle.
The UI, input and models import the rules' tables from `sim/rules.ts`, never the simulation, and
`sim/rival.ts` imports the Game only as a type, so there are no runtime import cycles.

**Constants live in one place.** A value used in more than one module is declared once, in the
module that owns it, and imported everywhere else; text that quotes a rule (role blurbs, the
tutorial) is built from the constant. Rule numbers are in `sim/rules.ts` (the `ROLES` blurbs use
`ARMOURY_STR`, `HEALER_GROW` ...; `MAX_MANA` fills the HUD bar; `PLAYER` / `RIVAL` name the
tribes), terrain radii in `sim/world.ts` (`QUAKE_R`, `SWAMP_R`), colours in `lib/colors.ts`
(the biome palettes, models, effects and HUD all import them), the island's half width in `render/terrain.ts` (`H0`).

## 4. Worlds

`makeWorld(n)` seeds the world with `n * 7919 + 1337`.

- **Size:** world n is `worldSize(n)` cells square (`sim/difficulty.ts`): 36 on the first
  world, growing `SIZE_BAND_STEP` (2) cells at the start of every band and `SIZE_MID_STEP` (1)
  halfway through, so it is full size (`MAX_N`) from band 5 on. The mode and the adaptive ease
  don't change it, so a world is the same island on every try. `N` in `sim/world.ts` is the
  size of the world made last, read live by every module: one world is in play at a time.
  Cells are indices `y × N + x`: convert with `idx` / `xOf` / `yOf`, and a walker's or event's
  fractional position with `cellAt`, rather than by hand.
  Buffers that outlive a world (the pathfinding scratch in `sim/world.ts` `firstStep`, the decor instance caps) are
  sized `MAX_N × MAX_N`; the view re-derives its chunk grid and half-width (`fitTerrain`) and the
  overview map resizes on each new world.
- **Shape:** fbm value noise is shaped into an island by a mixed radial / square falloff.
- **Sea and height:** sea level is a quantile, so 38-55% of cells are sea. Land heights follow
  `t^1.25 × MAX_H`. The edge ring is always sea. `relax()` then enforces the one-step rule.
- **Sea share:** from the world's difficulty band (`difficulty(n).sea`, 38% rising to 55%), ± 3%.
- **Decor:** trees, rocks, food (`DECO_FOOD`) and undergrowth (`DECO_FLORA`) come from each
  biome's densities.
- **Starts:** two start cells sit at about (27%, 32%) and (73%, 68%) of the map. Their 5 × 5
  squares are cleared of trees and rocks.
- **Holy sites** (`placeSites`): `SITES` standing stones, one near the middle and the rest on
  high land at least `SITE_APART` cells from the starts and each other, cleared of decor. Nothing
  is built on a site cell (`canBuild`, `wonderSite`).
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
  each settlement level-up adds `ALIGN_GROW` (+0.004), and it drifts back toward 0 by `ALIGN_FADE`
  (0.004) a second. Past
  `ALIGN_ON` (0.35): benevolent tribes grow 15% faster, and each of their keeps and castles may win
  over an enemy tent or hut within `CONVERT_R` (5) cells (`CONVERT_RATE`, 2% × align a second); wrathful tribes' walkers hit 25%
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
  - A walker on an enemy building storms it at once. If its strength (× `HERO_STORM` for a champion) beats
    the people inside, it takes the building, leaves a garrison and marches on with what's left.
    Otherwise it dies and the defenders lose that much.
- **Pathfinding:** walkers step along a breadth-first search over walkable land (no water, no
  swamp, no cutting diagonally past water), `pathTo(from, goal)`. Fighters first march to their
  tribe's war banner (until within 3 cells; each walker remembers the banner it reached, `rally`,
  so it is then free to fight), then to the nearest reachable enemy walker, settlement or wonder.
  With no land route they count as `stuck`, and settle meanwhile.
- **Hazards:** a walker standing on water drowns; on swamp it sinks (the swamp is used up).
- **Mana:** `+(1 + pop × MANA_PER_POP)` per second, with temple people counted twice, capped at
  `MANA_RATE_MAX` (8/s) and 500 total. Costs are in `POWERS`.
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
- **Weather** (`weatherAt`, `WEATHER` in `sim/rules.ts`; `Game.weather`, 0-1, on above
  `WEATHER_ON`): rain speeds growth (`RAIN_GROW`), ash slows it (`ASH_GROW`), sand slows walkers
  (`SAND_SLOW`). Snow from `ICE_AT` freezes the sea next to the land (not the edge ring): walkers
  may cross thick ice (`walkable`), nothing is built on it, and when it melts anyone on it drowns.
  `WEATHER_NOTE` words each for messages and How to play.
- **Fog of war** (`difficulty(n).fog`, from band 2; `Game.explored`, `explore()` once a
  second): the player's settlements, walkers and start uncover the land within `FOG_R`, for good.
  It is the player's view only: the rules and the rival AI ignore it.
- **Holy sites** (`holdSites`, once a second): a tribe holds a site while it alone has a
  settlement within `SITE_R`; each held site adds `SITE_MANA` mana a second and reach
  `SITE_REACH` round it (`inInfluence`, `influenceMap`).
- **End:** a tribe with no buildings and no walkers has lost (`victory` "conquest"); a complete
  Wonder wins at once ("wonder"). Some worlds add a goal (§13): "stones" (hold every site for
  `GOAL_HOLD` s) or "raid" (take `GOAL_RAID` enemy settlements); either tribe can win by it.
- **Boons** (`opts.boons`, §13): the player's extra walkers and mana at the start, a cheaper
  Blessing (`costOf`) and reach (`reachBase`).

## 7. Rival AI

`Rival` (`sim/rival.ts`) thinks every `2.4 − 1.4 × skill` s, with skill from the world's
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

**Personas** (`PERSONAS`, `personaFor(n, seed)`): each world's rival has a character that
leans on the same weights, no rule exceptions: Oshra the Mason (builds and goes for Wonders, slow
to war), Karrok the Wolf (marches early), Vesh of the Mire (more miracles, swamps first). The
intro card names it, and it taunts the player (`taunt` events) as it acts, and once each when it
first takes a settlement, when it falls behind (under `BEHIND` of the player's people, once the
player has `BEHIND_MIN`) and on every new era (`lines.conquer`, `behind`, `era`). The remarks
spend no randomness, so games replay the same.

In attract mode both tribes are AI.

## 8. Rendering

- **Terrain:** chunks of 8 × 8 cells (`CHUNKS` per side, from the world's size, `fitTerrain`). Only chunks whose cells, or their neighbours, changed
  are rebuilt (`dirtyChunks` against a snapshot); a sea change rebuilds them all.
- **Water:** one box over the island, its top at `(sea + SEA_TOP) × STEP` (`SEA_TOP` 0.62). Lava (ember) is an HDR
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
- **Day and night** (`Daylight` in `render/daylight.ts`): a day lasts `DAY_S` (240 game seconds) and a
  world starts mid-morning. Daylight fades as the sun's height falls from `DUSK_FROM` to `DUSK_TO`,
  so nights are short. The sun follows its arc (never grazing the land, so shadows stay short),
  warms at dusk (`DUSK_TINT`) and fades to `NIGHT_SUN`. A second, shadowless moon light rises on
  the opposite side from `MOONRISE`, as the sun gets low, while the sky's ambient light cools
  (`NIGHT_TINT`). The sky (`backgroundIntensity`), fog and clouds dim with the hour, and unlit things
  (particles, drops, falls) dim to `NIGHT_LIT`. Windows and torches glow on: every building has a
  torch at its front corner (`torchGeo`, `TORCH_AT` in `render/buildings.ts`), lit with a flicker as
  night falls, and every glowing part (windows, the totem's sun, champions) brightens by up to
  `WINDOW_NIGHT` after dark. Settlements with a smoke hole, chimney or forge (`SMOKE_AT`) send up wisps of smoke
  (`fx.chimney`).
- **Weather** (`render/weather.ts`, `WEATHER` in `render/view.ts`): rain in meadows, blowing sand in
  dunes, snow in frost worlds, ash with glowing embers in ember worlds. It comes and goes on a slow
  wave (`WEATHER_S`, 170 s; each biome sets how often) and dims the sun a little. Every drop is a
  loose micro-voxel cube moved entirely in the vertex shader from a per-drop seed, in a box
  (`BOX`) around the camera's target that wraps anchored to the world, so the CPU only sets
  uniforms. The tier sets the number of drops (`weather`, 0 = none). In strong rain or ash (past
  `STORM`, tier `extras`, not under reduced motion) lightning strikes now and then (`BOLT_RATE`):
  the sky light and sky flash (`FLASH_HEMI`, `FLASH_SKY`) and fade, and main.ts plays the thunder
  (`view.daylight.onThunder`, `sfx.thunder` a moment later).
- **Waterfalls:** wherever the sea reaches the island's edge, water (lava in ember worlds, glowing)
  pours off it as falling micro-voxel drops (`createFalls`, `falls` drops per edge cell), thrown
  outward and shrinking as they fall. Rebuilt only when the edge cells change.
- **Wind:** trees and undergrowth use `SWAY` / `SWAY_GLOW` (`render/voxel.ts`): the shared materials
  with a vertex shader that leans each instance from its foot by the square of the height, in
  world space, in gusts that roll across the island (`SWAY_UNIFORMS`; off under reduced motion).
- **Sky:** clouds drift below the island (`createClouds(…, scale 0.24, lift −30)`) and birds cross
  above it (`scale 0.13`).
- **Terrain edits ease in:** rebuilt chunks keep each vertex's old height and its column's own
  random (`Buf.rise`), and the terrain shader (`terrainMaterial`, cache key "terrain-rise") pops
  each column into place after its own short wait (up to `STAGGER_S`) with a small overshoot,
  over `RISE_S` (off under reduced motion). Columns move whole; while they move, walls reach down
  to every neighbour's old height as well (`column(…, prevH)`), so no gap opens between them.
- **Quakes and craters** (`view.quakeAt` / `view.hotAt`): a quake sends a ripple through the land
  from its epicentre for `QUAKE_S` (`TERRAIN_QUAKES`, up to `QUAKES` at once; a function of position
  only, so shared corners move together), and the micro tiles crack, flickering darker (`Buf.tile`,
  a random per micro tile). A volcano's crater tiles glow ember as they cool, for `HOT_S`
  (`TERRAIN_HOT`, bloom). Reduced motion keeps the glow and drops the ripple.
- **Shore:** `layShore` bakes a texture at one texel per micro voxel: depth by distance from land
  (deeper water darker) and foam along the shore, read by the water shader (`shoreWater`, cache key
  "water-shore-" + the tier's `extras`). With extras, single micro texels of the sea glint in
  the sun (`WATER_FX.glint`, `GLINT_SHARE`), and at extras 2 rings spread from rain drops
  (`WATER_FX.rain`); both are emissive, so they bloom.
- **Territory** (`render/territory.ts`): every `BORDER_S` a strip of micro voxels in the tribe's
  colour along each edge of its ground (`Game.territoryMap`), following the day's light. With tier
  extras, paths wear into the grass: wear per cell under walkers that moved (`PATH_ADD` every
  `PATH_S`, fading over `PATH_FADE_S`), a byte texture (`TERRAIN_WEAR`) that turns that share of a
  cell's top micro tiles to the land's dirt (`terrainMaterial(true)`, cache key
  "terrain-rise-paths").
- **Night motes** (tier extras, `fx.motes`): fireflies over meadow land after dusk and embers
  rising on ember worlds, round the camera's centre.
- **Footfalls** (tier extras, `fx.steps`): walkers on the move over loose ground (all land on dune
  and frost worlds, beaches elsewhere) kick up a little puff of it, round the camera's centre
  (`STEP_TRIES` walkers tried a second).
- **Sky in the sea** (tier extras, `waterExtras`): the sea's top mirrors the horizon's colour (the
  fog colour, so it follows the hour) and turns opaque as the view lowers across it, by
  `(1 − cos)^SKY_POW`; seen from above it stays deep.
- **Stars** (tier extras, `Daylight`): `STARS` loose micro cubes on a sphere round the eye, added on
  top so they show only on the dark sky, fading in with the square of the night and hidden by
  cloud (`STAR_CLOUD`). They lie all round the floating island, below the horizon too.
- **Rainbow** (tier extras, rainy worlds, `Daylight`): a half ring of `BOW` bands in macro voxels,
  meshed as micro voxels, standing `BOW_D` from the island opposite the sun with its feet in the
  cloud sea. It eases in by day while the rain dies away (weather falling between `BOW_FROM` and
  `BOW_TO`) and out after; blended normally, as added to a bright sky its colours wash out.
- **Shadows fit the view** (`fitShadow`): the sun's shadow box shrinks to the ground on screen
  (the four screen corners cast onto the target's height, plus `SHADOW_PAD`, in `SHADOW_STEP`
  steps), so zoomed in the same map draws up to three times sharper shadows; zoomed out, or with
  the horizon in view, it covers the whole island (`SHADOW_R`) as before. Its centre snaps to whole
  texels along the light's own axes, so edges don't crawl while panning. Same cost on every tier
  with shadows.
- **Follow cam** (`view.cam.follow(id)`, `render/camera.ts`): the camera eases after one walker until it is gone or the
  player pans; main.ts cycles the player's walkers, champions first then by strength.
- **Ice:** frozen sea cells (`Game.ice`) are instanced micro-voxel tiles (`syncIce`, `render/tiles.ts`).
- **Holy sites:** a ring of standing stones round a glowing altar (`siteGeo(owner)`), tinted by
  holder.
- **Cast preview:** with a power selected, a translucent tile on every cell it reaches round the
  cursor (`castRadius` in `ui/hud.ts`, from `BLESS_R`, `QUAKE_R`, `SWAMP_R`, `VOLCANO_RISE`),
  gold or `REFUSE` red like the cursor.
- **Impact rings:** a miracle that lands sweeps a square of tiles in the caster's colour out over
  the area it hit, fading over `RING_S` (`view.impact`). It shows the hit as it happens: the rules
  apply a miracle at once, so there is no warning before it.
- **Cloud shadows:** soft shade drifting downwind over the land (the terrain shader, sampled once
  per micro tile so its edges keep the grid; `TERRAIN_CLOUD`, `CLOUD_SHADE` × daylight).
- **Scaffolding:** a settlement that grows a level stands in scaffolding for `SCAFFOLD_S`
  (`scaffoldGeo` in `render/buildings.ts`, one InstancedMesh; `view.scaffold` on "grow" events);
  one of yours also sends out a gold impact ring.
- **Wildlife:** `WILD_N` animals per world (`WILDLIFE` / `wildlifeGeo` in `render/nature.ts`: red
  deer, sand hares, snow hares, ember beetles) graze and trot between nearby land cells. Scenery
  only: the rules never see them.
- **Lava light:** on ember worlds a second hemisphere light glows `EMBER` from below, flickering
  and stronger at night (`LAVA_I`).
- **Seasons** (meadows): a year of four seasons over `SEASON_DAYS` days tints the swaying plants
  (`uSeason` in `SWAY_UNIFORMS`, lit parts only): spring, a drier summer, a russet autumn, a frosted
  winter.
- **Underside:** a column of rock under every cell (`undersideGeometry`), hanging up to `UNDER_D`
  levels and ragged, deep almost to the rim so it shows below the edges at a low tilt.
- **Fog of war:** a cell-wide column of cloud voxels over each unexplored cell (`syncFog` in `render/tiles.ts`, on
  `fogVersion`), low and faint beside explored land and thickening to opaque `FOG_FADE` cells out
  (per-instance opacity, `FOG_MATERIAL`, cache key "fog-fade"; blended, not hashed, which read as
  grain). The overview map paints unexplored cells `CLOUD` and hides the rival's there.
- **Contact shadows:** while there is no shadow map (the tier has none, or the Governor turned it
  off), a dark micro-voxel blob under each walker (`blobs` in `render/walkers.ts`, one InstancedMesh).
- **Post:** RenderPass → UnrealBloomPass (bloom tiers) → the diorama pass (tilt-shift blur at
  the top and bottom of the screen and a per-biome colour grade, `GRADE`; tier knob `diorama`,
  the first thing the governor drops; also a soft `VIGNETTE`) → OutputPass on a HalfFloat MSAA target.
- **Shaders compile off the main thread:** `compile()` (`compileAsync`, parallel shader compile
  where the browser has it) at boot (`warmup`), on each world build and when the Governor turns
  shadows off; frames are skipped, not stalled, until the programs are ready, and a lost context
  settles it. Production builds skip three.js's shader-log checks (`checkShaderErrors`, dev only),
  which block on the driver after every compile.
- **Building warm-up:** each world build meshes every settlement model (both tribes, every era)
  in idle time, `WARM_MS` at a time (`Settlements.warm`, `render/settlements.ts`, `requestIdleCallback` where there is one),
  so a settlement growing or a new era never stalls a frame meshing it. A newer world stops an
  older warm-up. `pick` and `screenOf` read the canvas box cached on resize, not every frame.
- **Tiers:** five, down to 2016-18 phones (§14).

## 9. Look and feel

**Macro / micro voxels.** Every object in the world is built the same way. A chunky silhouette
is designed in **macro** voxels, and each macro voxel is made of finer **micro** voxels. The
macro voxel sets the base shade and its micro voxels add finer jitter.

| Object | Macro | Micro | Where |
| --- | --- | --- | --- |
| Terrain columns | 1 cell (a level is 0.5 tall) | 1/6 tiles (high tier) or 1/4, plus a few tufts and pebbles | `render/terrain.ts` (`MICRO` in `render/voxel.ts`) |
| Water and lava | 1 cell shade | 1/6 or 1/4 texels, drifting in whole texels | `render/surfaces.ts` (`waterTexture`) |
| Buildings, banner, Wonder, totem, trees, undergrowth, food, boulders, hand, cursor | 1/12 (`BV`) | 1/24 (`SUB` = 2) | `render/voxel.ts` |
| Overlay tiles | 11/12 cell | 1/24 (`SUB` = 2) | `render/surfaces.ts` (`overlayMesh`) |
| Walkers | 1/28 (`VOX`) | 1/112 or 1/84 | `render/characters.ts` |
| Birds | 0.14 × flock scale | ÷ 3 | `render/birds.ts` |
| Clouds | 2 × scale (snapped puffs) | ÷ 3, sampled in the shader | `render/clouds.ts` |
| Particles | — | loose cubes, 0.085 at size 1 (dust and smoke up to 1.6×) | `render/effects.ts`, `render/fx.ts` |

- **Biomes** (`render/palettes.ts`): meadow, dunes, frost, ember. Each defines sea, sand, a low-to-high
  land gradient, rock, snow, earth, stone, swamp, sky and lights.
Models get `SUB` 2 on every tier but the lowest (1): at the game's camera distance finer micro
voxels fall under a couple of pixels and their jitter reads as fuzzy edges. The terrain keeps
more (`MICRO` 6 on high, 4 → 2 below; §14). The macro shapes never change.

**Corner shading** (ambient occlusion, `AO` in `render/voxel.ts`): every face corner darkens by how
many of the three cells in front of it are solid (`AO` = 1, 0.82, 0.68, 0.56), and each quad is
split along its brighter diagonal (`quadTriangles`) so the shading doesn't streak. Models get it
in `voxelFaces` (glowing voxels stay evenly lit); the terrain where a top meets a higher
neighbour's wall and at the foot of each wall. Baked into vertex colours at meshing time: no cost
per frame.

**Surface relief** (`voxelFaces`): micro voxels don't just shade a flat face. From `SUB` 3, 22% of
the micro voxels on an outside edge are knocked off (`NOTCH`), so edges read as hewn stone, rough
wood and worn cloth. Only edges of something at least a block thick (three or more solid
neighbours) are notched, so ropes and staffs stay whole. From `SUB` 2, 5% of upward faces carry one
micro voxel standing proud (`BUMP`): grain, moss, thatch. Glowing voxels (eyes, windows, embers)
keep their exact shape. No tier uses `SUB` 3 or more now (§9: finer micro voxels
read as fuzz at the game's distance), so models carry the `SUB` 2 relief only (+3% model
triangles, measured on the attract world); the notches return if a tier raises `sub`. The grid
uses numeric keys, so meshing every model at boot is quick.

**Particles** (`render/effects.ts` pool, `render/fx.ts` presets). One InstancedMesh of loose micro
cubes. A `Spray` gives the motion (speed, upward share, gravity, drag, spawn radius, life, size)
and the look: glowing sparks dim and bloom as they die, while dust, rubble, smoke and water keep
their colour (darkened to sit in the lit scene) and shrink away. `stream` keeps an emitter going
for a few seconds. Counts scale with the tier's particle budget, times `DENSITY` (0.6): kept
small, few and dim, so they accent the land rather than cover it.

- **Digging:** the view diffs each terrain change against its snapshot, so every raise, lower,
  flatten, quake and volcano, by either god, throws clods and dust from exactly the cells that
  moved. Cleared trees splinter, boulders chip, new swamp bubbles, cleared crops scatter, and a
  rising sea sprays along the new shore. No game event is needed.
- **Destroying:** ruined or conquered settlements burst into wood, stone and tribe-coloured rubble
  with a dust cloud; drowning walkers splash, sinking ones bubble.
- **Miracles:** volcano (a blast, a lava fountain and a grey plume), earthquake (dust and clods
  across its circle), flood (spray), swamp (bubbles), Blessing (gold motes rising over its
  circle), champion (a column of light), Wonder (fireworks and motes).
- **Farming:** food patches that feed a settlement give off pollen now and then; people leaving a
  settlement fed by food carry out a little harvest; building and growing raise dust.

- **Nature** (`render/nature.ts`): six trees, six undergrowth plants and six boulder shapes per
  biome (names in `NATURE_NAMES`): meadow oak, pine, birch, apple, weeping willow, autumn maple;
  dunes cactus, date palm, acacia, Joshua tree, baobab, dragon tree; frost snow pine, fir, snow
  birch, larch, spruce, frozen tree; ember dead tree, obsidian spire, burnt pine, ash tree,
  cinder oak, glass tree. Boulders everywhere: boulder, slabs, standing stone, scree, cairn, split
  boulder, in the biome's rock. Frost stones carry snow and ember stones lava veins.
- **Food** (`render/food.ts`, separate from scenery): fruit, herbs and fungi, and root crops (leafy
  tops above the soil, the root showing at the crown): meadow mushrooms, raspberries, herbs,
  strawberries, carrots, potatoes, turnips; dune figs, dates, melons, sage, onions, sweet
  potatoes; frost lingonberries, cloudberries, snowcaps, juniper, beets, swedes; ember fire
  peppers, cinder beans, ash truffles, ash millet, ember-root, ash yams (names in `FOOD_NAMES`).
- **Colours** (`lib/colors.ts`): one value per material and shared colour (wood, stone, door, window,
  gold, steel, leaf, birch, snow, char, ember, and every other colour more than one file uses),
  shared by people, buildings, nature, food, effects, the biome palettes and the HUD. A pure
  module, so `render/palettes.ts` imports it too. Foliage also varies per species (`render/nature.ts`)
  and per tree: the view tints every tree and plant slightly by cell (`TINT_BRIGHT`, `TINT_WARM`).
- **Eras** (`forEra` in `render/materials.ts`, matching those exact values): the same models in each age's materials. Stone: flint
  and rough stone. Bronze: bronze metal, dressed sandstone, terracotta tiles. Iron: steel,
  blue-grey granite, slate.
- **UI theme:** a modernised "book of worlds". Frosted parchment panels (`--parchment`, blurred
  behind except on the `low` / `very-low` tiers, where a blur over the live canvas costs every
  frame) with dark ink, a thin gold line and rounded corners (`--frame`, `--radius`) over a dawn
  sky. The panels holding icons (toolbar, view controls) are see-through glass (`--glass`) round
  solid, borderless keys; every button (toolbar, view, main menu, dialogs, world cards, coach)
  shares the key look (`--key`, `--key-on`, `--key-shadow`, `--key-glow`), so the game has one
  palette. Outfit (a clean geometric sans; weights 600 and 800 load: titles 800, headings 600)
  for titles and headings (`--display`, `--head`); Inter for everything else (`--text`: built for
  screens, clear at small sizes on every device; no text below 11 px; weights 400 and 600 load),
  HUD labels in small sans capitals and numbers with even-width digits (`tabular-nums`). Bars are slim and rounded: the
  balance is a tug-of-war between the tribes' shields (`--split`), the mana bar (`--mana-track`,
  `--mana-fill`, shared with the splash's loading gauge) has a tick at each power's cost.
  Messages are toasts; the event log is cards with a red edge. Every icon (toolbar, view
  buttons, How to play) is a 16 × 16 macro-voxel design meshed as 2 × 2 micro voxels with jitter,
  corner shading and an ink outline (`ui/icons.ts`, `icon(id)`, cached SVG sized by CSS `.vicon`), in
  the game's colours: miracles in gold and their element, camera controls in slate over a floating
  island. An unaffordable power's icon turns grey and a ring round its key fills towards the
  cost (`--p`, in `RING_STEPS` steps so the toolbar isn't rewritten every frame); costs are mana
  badges on the keys' corners, and key hints show only while the pointer is over the toolbar.
- **Splash emblem:** an isometric voxel island built by `drawEmblem()` in `ui/emblem.ts`, first thing
  at load, before the boot steps. Each cube face is `TILES` × `TILES` micro tiles, each its own
  shade (`voxelHash`), as in the game. CSS drops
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

The view adds the rest (`Walkers.sync`, `render/walkers.ts`):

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

See `app/input.ts` for every binding.

The view controls work on every device:

| Action | Desktop | Touch | Gamepad |
| --- | --- | --- | --- |
| Turn | Q / E, right- or middle-drag sideways | two-finger twist | right stick sideways |
| Tilt | R / V, PgUp / PgDn, right-drag up / down | two-finger slide up / down | right stick up / down |
| Zoom | wheel, Z / X, + / − | pinch | triggers |
| Reset | 0 / Home | ⌂ button | R3 |
| Follow a walker | C | walker button | none |

The `#view-ctl` buttons (turn, tilt, zoom; hold to repeat; overlay, speed, follow; ⌂ resets) are shown on desktop and
touch alike: a column on the right edge on desktop, a 2-column grid under the pause button in
touch portrait, a row along the bottom centre in touch landscape. Menus are plain buttons (`ui/menu.ts`) driven by mouse,
touch, arrows and gamepad. The main menu keeps three rules, asserted by `scripts/smoke.py`: at most two
columns (`--menu-cols`), Options always last (`MENU_LAST`, moved to the end by `renderMainMenu`),
and the best line (`.ls-best`, hidden while empty) between the tagline and the menu, 20 px below
the tagline.

**Feedback.** Event sounds come from where they happen (`sfxAt` in `components/audio.ts`, `hear` in
main.ts): panned by where they lie across the screen (at most `PAN`) and fading with distance from
the camera's centre, both in units of `HEAR` × the zoom; miracles, eras, Wonders and settlements
changing hands pan but never fade. On touch devices (Android; iOS has no vibration) quakes,
volcanoes, a settlement of yours lost and a refused cast buzz briefly (`buzz`, `BUZZ`; off under
reduced motion). At full mana the bar glows and the keys bob once (`.full`), so mana isn't wasted.

How to play has eight pages: rules, powers, controls, then five carousels with live voxel
previews (`render/preview.ts`): Settlements (levels and variants), Buildings (specialists, the
Wonder, the war banner, the totem), Trees, plants & stones, Food, and The people (walkers cycle
walk, fight, idle and cheer).

Touch layout: joystick bottom-left. The toolbar sits bottom-right in portrait and top-right in
landscape.

**Event log** (`#h-log`, `mapAlert` in `ui/hud.ts`): under the overview map, the last few events
that also ping the map (the rival's area miracles, battles, a settlement lost, the rival
marching or gathering; `LOG_N`, 3 on touch screens, each for `LOG_MS`). Choosing one moves the
camera there. A new world clears it.

**End screen:** won or lost, the pause dialog draws both tribes' population over the world
(`drawChart` from `Game.history`, sampled every `HISTORY_S`), and names the peaks for screen readers.

Main menu: Continue, New game, Tutorials (a sub-menu in the menu's place: Basic, Intermediate,
Advanced, Back; Esc or the pad's back returns), Daily world, Book of Worlds, High scores, Hall of fame, How to play,
Difficulty (the mode as its hint, its description as the tooltip), Options. Every item is the same size
(`--menu-w` × `--menu-h`), so a hint never stretches one. After bedrock-dash: two centred
columns everywhere. On phones held upright the whole menu shows: compact buttons (38 px, at most
172 px wide) with each hint under its label, and a smaller emblem on shorter screens. Only short
landscape screens (about 3½ rows, the emblem hidden first, as trench-run) scroll it, in a short
window that fades at the foot, so most of the live island stays in view.

**Options** (`ui/options.ts`, after clucky-egg; from the main menu and the pause dialog): Sound
(M anywhere), Graphics (Auto, showing the detected tier, or High / Medium / Low / Very low; High
is `mobile-high` on touch screens; read once at boot by `detectTier(save.quality)`, so a change
offers Reload now; `?tier=` still wins) and, on touch screens, the joystick side (`save.lefty`:
the stick on the right, the powers on the left, and in landscape the HUD and pause move over).

**High scores and Hall of Fame** (after bedrock-dash): two top-ten tables of each player's world
stars (`totalStars` in `store/local_scores.ts`), with the furthest world as the level text, shown alike
(`scoresBody`), the row just signed highlighted. **High scores** is this device's: `tl-save`
`scores` (`localQualifies`, `addLocalScore`; best first, ties to the earlier row, `LOCAL_MAX`
kept; asserted in `scripts/check.ts`). **Hall of fame** is online (`src/store/remote_scores.ts`, copied
as-is from trench-run). A won world whose score (§13) makes either table asks for a name once (kept in
`tl-save` as `name`) and signs each table it qualifies for; Skip still keeps the row on this
device, under the last name used. The tutorial and the daily world never count. The Hall of Fame
needs `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` at build time (`.env.local` locally,
git-ignored); without them it says it isn't available and nothing is sent. The board lives in the `tribal_lands` schema on the shared
games project: run `db/high_scores.sql` once in the Supabase SQL editor, then add the schema under
Data API → Exposed schemas (else every request answers 406). The anon key is public, so the SQL
lets it read and insert only.

**Alerts:** the overview map pulses a red ring (`mapAlert`, `ALERT_MS`, merged within
`ALERT_APART` cells) where a clash starts, a settlement of yours falls, the rival lands a miracle
or gathers or marches. Its behaviour changes ("behave" events from `Game.setBehaviour`, only on a
change) also bring a warning message: "Karrok gathers the Dusk warriors…".

**Game speed:** the » view button (T) cycles `SPEEDS` (1×, 2×, 3×) by scaling the frame's
`dt`; par and times stay in game time.

**Intermediate and advanced tutorials** (`COURSES` in `ui/tutorial.ts`: each course's world and
steps, the same coach and calm rival). Intermediate (world 2) is mostly doing: found a Wonder
and Gather to build it, cast a miracle of wrath on the Dusk tribe, make a Champion; then ages and
the weather. Advanced (world 4, the first with standing stones) is mostly explaining: game
speed, holding a standing stone, fog, world goals, the rival's persona, its bigger miracles by
band (`RIVAL_UNLOCKS`) and the event log, the score and boons. Winning either offers "Play on"
(the furthest world).

**Basic tutorial** (`ui/tutorial.ts`): world 1 at its gentlest, with a calm rival
(`new Game(n, { calm })`: no rival god, so the Dusk tribe only settles). A coach card walks through
ten steps: your people; looking around; shaping land; flattening for bigger homes; the overlay;
growing to four settlements; Blessing; Gather and the totem; Fight and the war banner; winning.
Each step highlights its control, and a labelled marker bobs over its place in the world while the
camera glides there (`GodCamera.glideTo`, until the player pans; `View.screenOf` places the marker).
Step 1 also shows the reach overlay, a gold patch on the land around your people, so a newcomer
sees at once where they are. Steps that ask for an action advance when it is done (main.ts reports
casts and the overlay; the rest is read from the game every few frames) and can be skipped. The
wording follows the device (tap / click, swipe / drag), and the card sits clear of each layout's
controls and of the screen centre. A tutorial win records no world, but marks help as seen.

## 12. Checks and tooling

- `npm run check` (`scripts/check.ts`) covers (see also §13 and §14):
  - worlds 0-39: land share, the one-step rule, starts, names
  - terraforming invariants
  - settlement levels, ruin, influence, mana, combat
  - undergrowth, specialist roles, pathfinding round water and the stuck report
  - flatten, the war banner, adjacency, eras, the Wonder win, alignment, Blessing, food, the
    overlays (they match the rules), the difficulty curve
  - the daily world, modes, stars, the score and every band challenge
  - weather (rain, ash, sand, sea ice: freezing, crossing, melting), holy sites, world goals
    (stones, raid), rival personas, boons, fog of war, the local High scores table, island size
  - the tutorial's calm world (the rival god never acts; the Dusk tribe still settles)
  - deterministic replays and AI-vs-AI growth
  - an idle player surviving world 1, and a strong rival beating an idle player on at least 6 of
    8 worlds within 30 minutes
  - the GPU tiers
- `python scripts/smoke.py`, with `npm run preview` running: a browser smoke test on desktop,
  tablets in portrait and landscape, and phones in portrait and landscape. It checks the menu
  (every item on screen and one width, the Daily world, Tutorials and the Difficulty cycle; the
Tutorials sub-menu lists the three courses and Esc leaves it; a scrolling menu's items must each
be reachable, fully on screen once scrolled to), How to
  play, casting, panning, the view buttons (on screen, clear of the toolbar, tilt and reset
  working), pause, and the whole basic tutorial with real clicks and taps (the card on screen and clear
  of the HUD's controls and the centre, each step advancing, highlights and the marker).
- `npm run typecheck`, `npm run build`, `npm run format`.

## 13. Difficulty

`sim/difficulty.ts` follows the sibling projects (mayhem-miner's caverns, thrust-force's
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
| Island size (`worldSize`, not shifted by the mode) | 36 → 48 cells by band 5 (§4) |
| Fog of war (`fog`) | off in band 1, on from band 2 (§6) |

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
- **Score** (`scoreFor`, `Game.score()`): on a win, `SCORE_WIN`, plus up to `SCORE_FAST` for
  speed (falling to 0 at twice par), up to `SCORE_CARE` for few settlements lost (0 at twice
  `STAR_LOSSES`), `SCORE_WONDER` for a Wonder and `SCORE_ERA` per era, all times
  `1 + SCORE_BAND × (band − 1)`. It goes on the High scores and the Hall of Fame (§11).
- **World goals** (`goalFor`, `GOALS`): the 4th world of each band is a stones world, the 7th a
  raid (§6); the daily world has none. The intro card states it.
- **Boons** (`BOONS`, `boonsFor(stars)`): total stars (`totalStars`) unlock lasting help on
  campaign worlds (not the daily world or tutorials): a walker, mana, a cheaper Blessing, reach.
  The Book of Worlds lists them, earned or locked, and a win that unlocks one says so.
- **Band challenges** (`challengeFor`, `CHALLENGES`): the tenth world of each band has a twist, in
  turn: the drowning isle (sea starts a level high; the rival floods from band 1), the race (the
  rival starts with a Wonder), scarce land (10% more sea), the champion (a rival champion from the
  start), barren land (no food), the war chest (the rival starts with 400 mana).
- **The daily world** (after thrust-force's daily planet): `todaySeed()` (yyyymmdd) replaces the
  layout seed, so everyone gets the same island and name that day, with difficulty from bands 3-6
  (`dailyN`) and no band challenge. The aim is to win within par; the fastest win per day is saved
  (`save.daily`).

## 14. Device tiers

`render/tier.ts` extends mayhem-miner's four tiers with voxel-planet's fifth, `very-low`, and its
world-detail knobs. `classifyGpu` reads the WebGL renderer string, cores and memory; `?tier=`,
then Options' Graphics choice, override it (both only once WebGL2 is known to work). The Governor steps resolution, then the diorama, bloom, a smaller shadow map (down to
`SHADOW_MIN`, redrawn every other frame), then shadows off, at runtime if frames stay slow (its bar
is relaxed on the 30 fps tier). Only the last step recompiles, in the background. main.ts keeps
how many steps a device needed per tier (`QUALITY_KEY`, its own localStorage key, not `tl-save`)
and starts the next visit one step short, so an old device doesn't stutter down the whole ladder
each time yet can recover. Phones and `mid` redraw shadows every other frame (`shadowEvery`),
and always when the map is missing (the first frame, or just after the Governor freed it), or lit
materials would sample a colour texture through their shadow sampler (a WebGL error per draw).
`extras` gates the quick wins that cost GPU or particle time: at 1 (`mid` and up) sun glints on the
sea and the sky mirrored in it, worn paths, lightning in storms, night motes (fireflies on
meadows, embers on ember worlds), stars, the rainbow after rain and footfall puffs; at 2 (`high`, `mobile-high`) rain rings on the sea as well. `low` and `very-low` have
none; territory borders, night-lit windows and the rest show on every tier.

| Tier | Typical devices | DPR / pixels | MSAA, bloom, shadows | Micro voxels (`sub`, `micro`) | Undergrowth, clouds, birds | Weather drops, falls per cell | Extras | fps |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| high | desktop discrete GPU, Apple Silicon | 2 / 8.3 MP | 4×, on, 2048 soft | 2, 6 | 100%, 30, 9 | 7000, 28 | 2 | display |
| mobile-high | 2021+ flagships, any WebGL2 iPhone / iPad | 2 / 3.7 MP | 2×, on, 1024 soft | 2, 4 | 100%, 20, 7 | 3500, 18 | 2 | 60 |
| mid | modern integrated, Adreno 630-690, Mali G76-78 / G610+ | 1.5 / 2.1 MP | 2×, on, 1024 hard | 2, 4 | 100%, 16, 6 | 3000, 16 | 1 | 60 |
| low | old Intel UHD/HD, Adreno 610-620, Mali G52 / G57 / G72 | 1 / 1.3 MP | off | 2, 2 | 80%, 10, 5 | 1500, 10 | 0 | 60 |
| very-low | 2016-18 phones: Adreno 5xx, Mali G71 / T-series, PowerVR, ≤ 4 cores or ≤ 2 GB | 1 / 0.9 MP | off | 1, 2 | 50%, 6, none | none, 6 | 0 | 30 |

Voxel detail is set once at boot, before anything is meshed (`setVoxelDetail`, `setTerrainDetail`),
because every model's geometry is cached. `scripts/check.ts` asserts reference devices, including
2016-18 phones landing on `very-low`, the Galaxy S22 Ultra (Adreno 730 / Xclipse 920) and iPads
on `mobile-high`, and common laptop GPUs.

## 15. Frame loop and idle

After thrust-force: the loop only runs while something animates. When nothing does (paused, game
over, a sheet open over the menu, reduced motion behind the menu, or on touch devices `MENU_SLEEP`
(90 s) without input behind the menu), it renders `SETTLE` (1.5 s) more so dialogs finish
animating, then stops requesting frames and suspends the audio clock. `wake()` restarts it: any
key, pointer, wheel or resize event, every flow change (menu, sheet, pause, resume, a new run),
and a 120 ms gamepad poll while asleep (gamepads can't wake a page by events). On touch devices,
play that has gone quiet (`CALM_AFTER`, 15 s without input) renders at `CALM_FPS` (30): the game
ticks at 20 Hz, so nothing is lost, and the next touch restores the full rate. The How to play
previews run their own loop only while the sheet is open; a hidden tab stops everything. Boot
steps yield two frames each (a timeout in a hidden tab, which gets none), and the audio context is
created on the first press rather than inside the click that builds a world. A world in hand holds a
Screen Wake Lock (`keepAwake`, `components/device.ts`; taken again when the tab returns, released at
the main menu), so a phone left watching the island doesn't dim, and touch devices go full screen
on starting one. Both frame loops step by `frameStep` (`render/tier.ts`, at most `MAX_FRAME_S`).
When a world ends the loop runs on while `view.settling` (particles, impact rings, falling models,
a lightning flash) so they land instead of freezing on screen; nothing new starts once the world
is over (no smoke, pollen, motes or lightning). A new world clears the pool, rings, shake, quake
and crater uniforms, the flash and the follow cam (`View.build`).
