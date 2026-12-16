# AGENTS

Instructions for coding agents working in this repository. Explicit user instructions take priority.

## Project facts

- Voxel god game on a floating island: TypeScript, Vite, three.js; package manager npm. `CONTRIBUTING.md` is the design document; source file headers cite its sections (`CONTRIBUTING.md "4. Worlds"`).
- Commands:
  - `npm run dev`: dev server on port 5221 (`/tribal-lands/`).
  - `npm run typecheck`.
  - `npm run check`: headless asserts in `scripts/check.ts` (worlds, terraforming invariants, rules, AI games, GPU tiers). This is the test suite; there is no test framework.
  - `npm run build`.
  - `python scripts/smoke.py`: Playwright browser smoke test (desktop, tablets and phones in both orientations, including the whole tutorial); needs `npm run preview` running.
  - `npm run format`: Prettier (run it on the files you touch only).

## Architecture

The reference [cellular-life architecture](https://github.com/bhudiaxyz/cellular-life/blob/main/AGENTS.md)
currently specifies eight layers, including a separate GPU-compute layer. Tribal Lands has no
separate compute backend, so use these seven project layers and preserve their dependency direction:

| Layer | Area | Responsibility |
| --- | --- | --- |
| 1 | `core/` | Pure world generation, rules, simulation, difficulty, palette, and shared math; no DOM, Three.js, storage, network, or timers. |
| 2 | `player/` | Browser/device capabilities and input; sends actions into the game, never owns game rules. |
| 3 | `fx/` | Audio synthesis and scheduling. Three.js visual effects belong in `render/`. |
| 4 | `store/` | Local progress and remote score persistence; validate loaded data before use. |
| 5 | `render/` | Read-only projection of game state, all Three.js scene objects, geometry, environment and visual effects. |
| 6 | `ui/` | DOM presentation, menus, HUD, options, scores and tutorials; does not implement simulation rules. |
| 7 | `main.ts` | Composition root: constructs and connects the areas, owns the game/frame lifecycle. |

`core/` imports only within itself. `player/` and `fx/` may import `core/`; `store/` may import
`core/` at runtime (its `Quality` type is a deliberate type-only dependency on `render/tier.ts`);
`render/` may import `core/` and device capabilities from `player/`; `ui/` may import earlier
areas; and `main.ts` may import all areas. Keep imports one-way and avoid runtime cycles. A
type-only dependency is not permission for runtime coupling.

Put new code in the earliest area that owns its behavior. Keep Three.js geometry, shaders,
environmental visuals and particle pools with `render/`, even when they are called effects.
`core/` remains pure and contains the authoritative simulation data; `render/` only reads it.
Do not add an empty `compute/` or `app/` layer: introduce one only when a distinct implementation
needs that boundary. If the audio module grows beyond its current single purpose, consider a
dedicated `audio/` area; until then keep it in `fx/`. UI display catalogs that currently import
names from model modules may move to a shared presentation catalog if that dependency expands.
- `src/core/` is pure (no DOM, no three.js) so it runs headless in `scripts/check.ts`. `src/render/` reads game state and never writes it.
- Terrain must keep the one-step rule (`sim/world.ts`): every edit goes through `raise` / `lower` (or uses `relax`). `npm run check` asserts it.
- No TypeScript parameter properties in `src/core/` (Node's type stripping in `scripts/check.ts` can't run them).
- **Macro and micro voxels everywhere.** Every object in the world is built the same way: a chunky silhouette designed in macro voxels, each meshed as finer micro voxels with their own jitter (`render/voxel.ts`, CONTRIBUTING.md §9 has the size table). Design shapes as macro boxes and mesh them through `voxelFaces` / `geo` (or, for surfaces drawn another way, keep the same two-level grid: terrain tiles, water texels, cloud shading, overlay tiles, chips). Never add raw three.js primitives, flat sprites or smooth meshes to the world. Detail scales by tier (`setVoxelDetail` / `setTerrainDetail`, called once at boot before anything is meshed), so never hard-code `SUB` or `MICRO` assumptions.
- Where things live: people in `render/characters.ts`; settlements, banner, Wonder, totem and the hand in `render/buildings.ts`; trees, undergrowth, stones and wildlife in `render/nature.ts`; food (fruit, herbs, fungi, root crops) in `render/food.ts`, kept separate from scenery; shared shapes and the mesher in `render/voxel.ts`; every shared colour in `lib/colors.ts` and era palettes in `render/materials.ts`; particle looks in `render/fx.ts` and their pool in `render/effects.ts`; birds, clouds and weather visuals in `render/birds.ts`, `render/clouds.ts` and `render/weather.ts`; the day / night cycle, its lights and lightning in `render/daylight.ts`; the rules' tables, types and tuning constants in `sim/rules.ts` (the simulation is `sim/game.ts`); tutorials in `ui/tutorial.ts`; every HUD icon in `ui/icons.ts`; weather, holy-site and goal rules in `sim/rules.ts` / `sim/difficulty.ts`; rival personas in `sim/rival.ts`; the scene in `render/view.ts`, the camera in `render/camera.ts`, settlement props in `render/settlements.ts`, walkers and contact shadows in `render/walkers.ts`, tile layers in `render/tiles.ts`, stand-alone surfaces in `render/surfaces.ts`; High scores in `store/local_scores.ts` and the online Hall of Fame in `store/remote_scores.ts` (schema `tribal_lands`, `db/high_scores.sql`).
- Difficulty comes only from `sim/difficulty.ts` (bands of ten worlds, as in the sibling projects); device quality only from `render/tier.ts` (five tiers down to 2016-18 phones). Add a knob to the table there rather than branching on world numbers or GPUs elsewhere.
- The rival AI (`sim/rival.ts`) uses only `Game.cast` and public game state: no rule exceptions.
- Keep imports one way and free of runtime cycles: UI, input and models import tables from `sim/rules.ts`, not the `Game`; type-only links use `import type`.
- Shader-driven drops (weather, falls) and the sway materials patch three.js materials with `onBeforeCompile`; give each distinct shader its own `customProgramCacheKey`, because the default key is the patch function's source and shared closures would compile to one program.
- Unlit things in the world (particles, drops) must follow the day cycle's light (`Effects.light`, the `light` uniforms), or they glow at night.
- Particles: ask for an effect by name (`view.fx.play`) and add looks as presets in `render/fx.ts`; terrain changes already make their own digging particles. Keep them small, few and dim.
- New mechanics a newcomer must learn get a tutorial step (`ui/tutorial.ts`) as well as How to play.
- New building models or nature varieties need a How to play carousel entry (`ui/menu.ts`) so players can recognise them.
- Rendering quality is tiered (`render/tier.ts`); test with `?tier=high|mobile-high|mid|low`. The touch layout comes from `pointer: coarse` CSS in `src/styles/styles.css`.
- Keep the `tl-save` localStorage format backward-compatible (`store/local_scores.ts`: reached, won, stars, daily, mode, losses, seenHelp, name, scores, quality, lefty). Add fields with defaults; never rename or repurpose one. Don't invalidate players' progress.
- Keep the frame loop's idle behaviour (main.ts, CONTRIBUTING.md §15): anything that starts animation from outside the frame loop must call `wake()`.
- Main menu (`ui/menu.ts` `renderMainMenu`, the splash in `index.html` / `src/styles/styles.css`): never more than two columns; Options is always the last item, at the foot; the best line (`.ls-best`) always sits between the tagline and the menu, with clear space below the tagline. `scripts/smoke.py` asserts all three.
- All worlds, names, characters, art, sound and music are original. Don't copy layouts, names or assets from existing games.

## Working

- Read the files the user names first, then expand only as far as needed (callers, consumers, the related check). Use `rg` and targeted globs; skip `node_modules`, `dist` and lockfiles.
- Make the smallest change that fully solves the task. No unrelated refactors, cleanup, dependency changes or formatting.
- **Colours live in `lib/colors.ts`.** It is the one home for every colour shared across the project (models, effects, biome and tribe palettes, HUD, main.ts) and has no imports, so anything in any layer, core included, can import it without pulling in other code or creating a cycle. Keep it that way: plain named `0x` constants only, no imports, no logic. A colour a second file needs moves there; never re-type its literal.
- **Never copy a constant.** A value used in more than one place (a colour, a radius, a rule number, a limit) is declared once, in the module that owns it, and imported everywhere else. Don't redeclare it locally, re-type its literal, or restate it in a comment as a number ("radius 4 (BLESS_R)"); import `BLESS_R`. Text that quotes a rule (blurbs, How to play) is built from the constant. Homes: rule numbers in `sim/rules.ts`, difficulty in `sim/difficulty.ts`, world size and terrain in `sim/world.ts`, named colours in `lib/colors.ts` (biome and tribe palettes in `render/palettes.ts` reference them), era palettes in `render/materials.ts`, voxel sizes in `render/voxel.ts` / `render/terrain.ts`, device knobs in `render/tier.ts`. A value only one file uses stays private to it, named, not a bare magic number.
- Follow existing conventions and reuse existing helpers before adding new ones. Avoid abstractions for a single use.
- No `any`, `@ts-ignore` or loosened compiler settings to make code compile. Use assertions only where the invariant is real.
- Browser code: no Node-only APIs. Clean up listeners, observers, timers and GPU resources when their lifecycle ends. Avoid allocation and DOM queries in the frame loop.
- Insert names and labels with `textContent` or the existing escaper, never raw HTML.
- Don't add, remove or upgrade dependencies unless the task needs it.

## Comments and docs

- Substantive source files start with a structured header: Purpose, Usage, Highlights, See also. Do not add an `Operations` section. Keep the header accurate; don't add one to config or trivial files.
- Every exported function, including exported arrow functions, has a concise JSDoc immediately above it describing its intent or contract. Document public behavior and meaningful constraints, not implementation steps or obvious code.
- Inline comments explain non-obvious constraints, invariants and browser or GPU quirks, never what the code plainly does. No diary notes or instructions to agents in source.
- When a change invalidates documentation, update it in the same change. Technical detail goes in `CONTRIBUTING.md`; tuning numbers live in code, in their owning module (see "Never copy a constant"). `README.md` stays player-facing.

## Testing and verification

- New rules, terraforming or AI changes get an assert in `scripts/check.ts`. Keep checks deterministic. Never weaken an assert to make it pass.
- After a change, run the narrowest relevant check: usually `npm run typecheck` and `npm run check`. Add `npm run build` and the smoke test for UI, entry-point or build changes.
- Visual changes: look at the running app (Playwright screenshots work with `--use-angle=swiftshader`) on a desktop viewport and a touch phone in both orientations.
- If something can't be verified, say exactly what and why. Don't claim it works.

## Safety

- Preserve user changes unrelated to the task. Don't revert code because it differs from what you expected.
- Never commit, push, change branches, rewrite history or delete files unless asked.
- Don't bypass hooks or checks (`--no-verify`, disabled asserts).
- Never expose secrets. Browser-exposed env values are public.

## Reporting

- Be concise. Give the root cause first on failures, and state what was verified and what wasn't.
- Keep post-change summaries short (about five bullets). Reviews, plans and explanations the user asks for can be as long as they need.
