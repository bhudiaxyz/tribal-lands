/**
 * Daylight — the day and night cycle, the weather's light and lightning: the scene's lights, the
 * sky, fog and cloud colours by the hour, the torches' and windows' glow, the lava light and the
 * meadow seasons.
 *
 * Purpose
 *   One owner for everything the hour and the weather light, so the view only asks for the light
 *   on unlit things (particles, drops, falls) and the share of night.
 *
 * Operations
 *   - new Daylight(scene, clouds, extras): adds the sky light, lava light, sun and moon to the
 *     scene; extras is the tier's (render/tier.ts), which allows lightning.
 *   - sun: the shadow-casting light (the view sets up and steps down its shadow map).
 *   - torchFlame: the torches' flame material (the view's torch instances), lit at night.
 *   - setWorld(world, palette): a new world's sky, sun and cloud colours; the flash is cleared.
 *   - update(game, dt, t): sets everything for this moment (t: the view's clock, for flickers);
 *     returns the light on unlit things, 0..1. night: the share of night after it.
 *   - flashing: lightning's flash is still fading; onThunder: lightning struck (main.ts plays it).
 *
 * Highlights
 *   - Nights are short (the sun's height must fall from DUSK_FROM to DUSK_TO); a shadowless moon
 *     rises opposite as the sun gets low, and the sky's light cools with it.
 *   - Glowing windows (GLOW) brighten after dark; the sea's glints and rain rings (WATER_FX) and
 *     the cloud shadows (TERRAIN_CLOUD) follow the light.
 *   - Lightning only in strong rain or ash, never under reduced motion; it spends no game rng.
 *
 * See also: render/view.ts (owner), fx/weather.ts, render/surfaces.ts (WATER_FX), render/terrain.ts;
 * CONTRIBUTING.md "8. Rendering".
 */
import * as THREE from "three";
import type { Game } from "../core/game";
import { WEATHER, type WeatherKind } from "../core/rules";
import type { BiomePalette } from "../core/palette";
import type { World } from "../core/world";
import type { createClouds } from "../fx/clouds";
import { REDUCED_MOTION } from "../player/device";
import { CLOUD, EMBER, WHITE } from "../core/colors";
import { GLOW, SWAY_UNIFORMS } from "./voxel";
import { WATER_FX } from "./surfaces";
import { TERRAIN_CLOUD } from "./terrain";

/** Light intensities at noon. */
const SUN_I = 2.4,
    HEMI_I = 1.4;
/**
 * Day and night (game seconds): a day lasts DAY_S; a world starts DAWN_AT of the way through one
 * (mid-morning). Daylight fades as the sun's height (sin of the day's angle) falls from DUSK_FROM
 * to DUSK_TO, so nights are short and day dominates. At full night the sun keeps NIGHT_SUN of its
 * strength, the sky NIGHT_HEMI / NIGHT_SKY, and unlit things (dust, rain, falls) NIGHT_LIT.
 * Moonlight (MOON_I, from MOON_AT, opposite the sun, no shadows) rises from MOONRISE, as the sun
 * gets low, to full at DUSK_TO, and the sky's ambient light cools with it.
 */
const DAY_S = 240,
    DAWN_AT = 0.1,
    DUSK_FROM = -0.3,
    DUSK_TO = -0.72;
const MOONRISE = -0.05,
    MOON_I = 0.9,
    MOON_AT: [number, number, number] = [24, 36, -12];
const NIGHT_SUN = 0.06,
    NIGHT_HEMI = 0.42,
    NIGHT_SKY = 0.12,
    NIGHT_LIT = 0.4;
/** Moonlight, the night sky's tint, and the low sun's glow at dusk and dawn. */
const MOON = 0x8494d0,
    NIGHT_TINT = 0x22305a,
    DUSK_TINT = 0xff9a5a;
/** How much each weather dims the sun at full strength (when and how strong: core/rules.ts WEATHER). */
const OVERCAST: Record<WeatherKind, number> = { rain: 0.4, sand: 0.15, snow: 0.3, ash: 0.15 };
/**
 * Lightning (tier extras): weather strength it needs, strikes a second at that or more, the flash's
 * fade (per second), its boost to the sky light (× HEMI_I) and the sky, and when it counts as over.
 */
const STORM = 0.6,
    BOLT_RATE = 0.12,
    FLASH_FADE = 7,
    FLASH_HEMI = 1.6,
    FLASH_SKY = 0.6,
    FLASH_OFF = 0.01;
/** How much brighter glowing windows and lamps are at full night. */
const WINDOW_NIGHT = 0.5;
/** Cloud shadows' darkening of the land in full daylight (render/terrain.ts TERRAIN_CLOUD). */
const CLOUD_SHADE = 0.35;
/** Lava light's strength from below (ember worlds), before the flicker and the night boost. */
const LAVA_I = 0.55;
/** A year: four seasons over SEASON_DAYS days (meadows only), as tints on swaying plants. */
const SEASON_DAYS = 4;
const SEASON_TINTS: [number, number, number][] = [
    [1, 1, 1], // spring
    [1.04, 1, 0.82], // summer: drier
    [1.3, 0.82, 0.5], // autumn: russet
    [0.92, 0.96, 1.04], // winter: frosted
];

export class Daylight {
    readonly sun = new THREE.DirectionalLight(WHITE, SUN_I);
    readonly torchFlame = GLOW.clone();
    /** Share of night after the last update, 0..1. */
    night = 0;
    /** Lightning struck (tier extras): main.ts plays the thunder. */
    onThunder = () => {};
    private scene: THREE.Scene;
    private clouds: ReturnType<typeof createClouds>;
    private extras: number;
    private hemi = new THREE.HemisphereLight(WHITE, 0x404040, HEMI_I);
    /** Lava light: a warm glow from below on ember worlds, flickering, strongest at night. */
    private lavaLight = new THREE.HemisphereLight(0x000000, EMBER, 0);
    private moon = new THREE.DirectionalLight(MOON, 0);
    private lavaOn = false;
    private seasons = false;
    /** Lightning's flash, 1 at the strike, fading. */
    private flash = 0;
    /** The world's own sky, fog, light and cloud colours, which the day cycle dims and tints. */
    private sky = {
        fog: new THREE.Color(),
        sun: new THREE.Color(),
        hemi: new THREE.Color(),
        lit: new THREE.Color(),
        shade: new THREE.Color(),
    };
    private c = new THREE.Color();
    private c2 = new THREE.Color();

    constructor(scene: THREE.Scene, clouds: ReturnType<typeof createClouds>, extras: number) {
        this.scene = scene;
        this.clouds = clouds;
        this.extras = extras;
        this.moon.position.set(...MOON_AT);
        scene.add(this.hemi, this.lavaLight, this.sun, this.sun.target, this.moon);
    }

    get flashing() {
        return this.flash > FLASH_OFF;
    }

    setWorld(w: World, p: BiomePalette) {
        this.sky.fog.setHex(p.sky[1]);
        this.sky.hemi.setHex(p.hemiSky);
        this.hemi.groundColor.setHex(p.hemiGround);
        this.sky.sun.setHex(p.sun);
        this.lavaOn = w.biome === "ember";
        this.lavaLight.intensity = 0;
        this.seasons = w.biome === "meadow";
        SWAY_UNIFORMS.uSeason.value.setRGB(1, 1, 1);
        this.sky.lit.setHex(w.biome === "ember" ? 0x8a5a5a : CLOUD);
        this.sky.shade.setHex(w.biome === "ember" ? 0x3a1a20 : 0xb3a6c4);
        this.flash = 0;
    }

    /**
     * Light, sky and fog by the hour, dimmed under cloud; lightning; the torches' and windows'
     * glow; the lava light and seasons. Returns the light on unlit things (dust, drops, falls), 0..1.
     */
    update(g: Game, dt: number, t: number): number {
        const a = (g.time / DAY_S + DAWN_AT) * Math.PI * 2;
        const height = Math.sin(a);
        const day = THREE.MathUtils.smoothstep(height, DUSK_TO, DUSK_FROM);
        // The low sun's warm glow, strongest halfway through dusk (and dawn).
        const dusk = Math.max(0, 1 - Math.abs(height - (DUSK_FROM + DUSK_TO) / 2) * 2.2) * 0.45;
        const amount = g.weather;
        const kind = WEATHER[g.world.biome].kind;
        const sky = 1 - OVERCAST[kind] * amount;
        const mix = (k: number, night: number) => night + (1 - night) * k;
        // The sun along its arc (never grazing the land, so shadows stay short), warm as it sets,
        // fading out; the moon rising opposite as the sun gets low.
        const moon = 1 - THREE.MathUtils.smoothstep(height, DUSK_TO, MOONRISE);
        this.sun.position.set(-Math.cos(a) * 30, Math.max(0.5, Math.abs(height)) * 40, 16);
        this.sun.intensity = SUN_I * mix(day, NIGHT_SUN) * sky;
        this.sun.color
            .copy(this.sky.sun)
            .lerp(this.c.setHex(MOON), (1 - day) * 0.5)
            .lerp(this.c.setHex(DUSK_TINT), dusk);
        this.moon.intensity = MOON_I * moon * (0.7 + 0.3 * sky);
        // Lightning in storms (tier extras): the sky flashes, then thunder rolls (onThunder).
        this.flash *= Math.exp(-dt * FLASH_FADE);
        if (
            this.extras > 0 &&
            !REDUCED_MOTION &&
            (kind === "rain" || kind === "ash") &&
            amount > STORM &&
            Math.random() < dt * BOLT_RATE
        ) {
            this.flash = 1;
            this.onThunder();
        }
        this.hemi.intensity = HEMI_I * (mix(day, NIGHT_HEMI) * (0.85 + 0.15 * sky) + FLASH_HEMI * this.flash);
        this.hemi.color.copy(this.sky.hemi).lerp(this.c.setHex(NIGHT_TINT), moon * 0.6);
        const bg = mix(day, NIGHT_SKY) * (0.8 + 0.2 * sky) + FLASH_SKY * this.flash;
        this.scene.backgroundIntensity = bg;
        (this.scene.fog as THREE.Fog).color
            .copy(this.sky.fog)
            .lerp(this.c.setHex(NIGHT_TINT), (1 - day) * 0.5)
            .lerp(this.c.setHex(DUSK_TINT), dusk * 0.4)
            .multiplyScalar(bg);
        this.clouds.setColors(
            this.c.copy(this.sky.lit).multiplyScalar(bg),
            this.c2.copy(this.sky.shade).multiplyScalar(bg),
            0.9
        );
        const lit = mix(day, NIGHT_LIT) * (0.85 + 0.15 * sky);
        // Torches light up as the day goes, and flicker; windows (and every glowing part) shine
        // brighter after dark; the sea glints by day and rings in rain.
        const night = 1 - day;
        this.torchFlame.color.setScalar(night * (0.85 + 0.15 * Math.sin(t * 13) * Math.sin(t * 7.3)));
        GLOW.color.setScalar(1 + WINDOW_NIGHT * night);
        WATER_FX.glint.value = day * sky;
        WATER_FX.rain.value = kind === "rain" ? amount : 0;
        TERRAIN_CLOUD.value = CLOUD_SHADE * lit;
        if (this.lavaOn) {
            const flicker = REDUCED_MOTION ? 1 : 0.85 + 0.1 * Math.sin(t * 1.3) + 0.05 * Math.sin(t * 4.1);
            this.lavaLight.intensity = LAVA_I * flicker * (1.6 - 0.6 * lit);
        }
        if (this.seasons) seasonTint(g.time, SWAY_UNIFORMS.uSeason.value);
        this.night = night;
        return lit;
    }
}

function seasonTint(time: number, out: THREE.Color) {
    const y = ((time / (DAY_S * SEASON_DAYS)) % 1) * SEASON_TINTS.length;
    const a = SEASON_TINTS[Math.floor(y)],
        b = SEASON_TINTS[(Math.floor(y) + 1) % SEASON_TINTS.length];
    // Each season holds, then turns quickly into the next.
    const t = THREE.MathUtils.smoothstep(y % 1, 0.75, 1);
    out.setRGB(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}
