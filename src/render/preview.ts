/**
 * Preview — animated voxel turntables for How to play's carousels (after mayhem-miner's).
 *
 * Purpose
 *   Shows each walker kind, settlement level and land feature as the real in-game model, so
 *   players recognise them on the island.
 *
 * Operations
 *   - animatePreviews(root): animates every canvas[data-preview] under root with ONE small
 *     WebGL renderer. Ids: "w0".."w6" walker kinds, "shaman", "b:<model>" buildings
 *     (render/buildings.ts BUILDING_MODELS), "totem", "wonder", "banner", "site", "a:<biome>" (wildlife),
 *     "n:<biome>:<trees|flora|rocks>:<i>" nature, "f:<biome>:<i>" food.
 *     Each frame reads the canvas's current data-preview (a carousel just changes the attribute), poses / turns the model (walkers cycle walk, fight, idle and cheer every
 *     2.5 s; the shaman dances), renders, and copies the image into the canvas.
 *     Returns stop(), which ends the loop and frees the renderer and its context.
 *
 * Highlights
 *   - Geometry and materials are the game's shared caches, so stop() never disposes them
 *     (that would also evict them from the main renderer); it only drops this renderer.
 *   - No spare WebGL context: the canvas stays blank and the text still describes the model.
 *
 * See also: render/characters.ts, render/buildings.ts, render/nature.ts, render/food.ts,
 * ui/menu.ts (carousels).
 */
import * as THREE from "three";
import { BIOME_PALETTES } from "../core/palette";
import { SHAMAN, walkerModel, type Character, type Mode } from "./characters";
import { GLOW, SOLID, type Geo } from "./voxel";
import type { Biome } from "../core/world";
import { bannerGeo, buildingGeo, siteGeo, totemGeo, WONDER_STAGES, wonderGeo, type BuildingModel } from "./buildings";
import { foodGeos } from "./food";
import { natureGeos, wildlifeGeo, type NatureGeos } from "./nature";
import { WHITE } from "../core/colors";

const SIZE = 192;
const CYCLE: Mode[] = ["walk", "fight", "idle", "cheer"];

function still(g: Geo): Character {
    const group = new THREE.Group();
    group.add(new THREE.Mesh(g.solid, SOLID));
    if (g.glow) group.add(new THREE.Mesh(g.glow, GLOW));
    return { group, pose: () => {} };
}

function make(id: string): { c: Character; scale: number; mode: Mode } {
    if (id === "shaman") return { c: walkerModel(SHAMAN, 0, 1), scale: 2.6, mode: "dance" };
    if (id[0] === "w") return { c: walkerModel(+id.slice(1), 0, +id.slice(1)), scale: 2.6, mode: "walk" };
    if (id.startsWith("b:"))
        return { c: still(buildingGeo(id.slice(2) as BuildingModel, 0)), scale: 1.9, mode: "idle" };
    if (id === "totem") return { c: still(totemGeo(0)), scale: 1.2, mode: "idle" };
    if (id === "wonder") return { c: still(wonderGeo(0, WONDER_STAGES - 1)), scale: 0.55, mode: "idle" };
    if (id.startsWith("a:")) return { c: still(wildlifeGeo(id.slice(2) as Biome)), scale: 3.4, mode: "idle" };
    if (id === "site") return { c: still(siteGeo(0)), scale: 1.2, mode: "idle" };
    if (id === "banner") return { c: still(bannerGeo(0)), scale: 1.3, mode: "idle" };
    if (id.startsWith("f:")) {
        const [, biome, i] = id.split(":") as [string, Biome, string];
        return { c: still(foodGeos(biome)[+i]), scale: 3.4, mode: "idle" };
    }
    // "n:<biome>:<trees|flora|rocks>:<i>"
    const [, biome, group, i] = id.split(":") as [string, Biome, keyof NatureGeos, string];
    const g = natureGeos(biome, BIOME_PALETTES[biome].rock)[group][+i];
    return { c: still(g), scale: group === "flora" ? 3.4 : group === "rocks" ? 2 : 1.6, mode: "idle" };
}

export function animatePreviews(root: HTMLElement): () => void {
    const canvases = [...root.querySelectorAll<HTMLCanvasElement>("canvas[data-preview]")];
    if (!canvases.length) return () => {};
    let renderer: THREE.WebGLRenderer;
    try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    } catch {
        return () => {};
    }
    renderer.setPixelRatio(1);
    renderer.setSize(SIZE, SIZE, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xfff4e0, 0x4a3a28, 2.2));
    const key = new THREE.DirectionalLight(WHITE, 2.4);
    key.position.set(3, 5, 4);
    scene.add(key);
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
    camera.position.set(1.6, 1.8, 4.2);
    camera.lookAt(0, 0.8, 0);

    const models = new Map<string, ReturnType<typeof make>>();
    const modelFor = (id: string) => {
        let m = models.get(id);
        if (!m) {
            m = make(id);
            m.c.group.scale.setScalar(m.scale);
            m.c.group.visible = false;
            scene.add(m.c.group);
            models.set(id, m);
        }
        return m;
    };

    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0,
        last = performance.now(),
        t = 0;
    const frame = (now: number) => {
        const dt = reduced ? 0 : Math.max(0, Math.min(0.05, (now - last) / 1000));
        last = now;
        t += dt;
        for (const cv of canvases) {
            if (!cv.offsetParent) continue; // on a hidden page: skip the render
            const m = modelFor(cv.dataset.preview ?? "w0");
            m.c.group.visible = true;
            m.c.group.rotation.y = -0.5 + Math.sin(t * 0.6) * 0.8;
            // Walkers cycle through their moves: walk, fight, idle, cheer.
            const mode = m.mode === "walk" ? CYCLE[Math.floor(t / 2.5) % CYCLE.length] : m.mode;
            m.c.pose({ dt, t, phase: t * 6, mode });
            renderer.render(scene, camera);
            const ctx = cv.getContext("2d")!;
            ctx.clearRect(0, 0, cv.width, cv.height);
            ctx.drawImage(renderer.domElement, 0, 0, cv.width, cv.height);
            m.c.group.visible = false;
        }
        raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
        cancelAnimationFrame(raf);
        renderer.dispose();
        renderer.forceContextLoss();
    };
}
