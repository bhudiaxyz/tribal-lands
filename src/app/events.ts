/**
 * Events — what each game event shows and sounds like: sounds from where they happen, particles,
 * impact rings, map alerts, toasts and phone buzzes, and the end of a world (scores, stars, the
 * end dialog).
 *
 * Purpose
 *   Keeps the composition root (app/app.ts) to the flow: the Game reports what happened, this
 *   routes it to the view, the HUD, audio and the store.
 *
 * Usage
 *   app/app.ts, once the view exists: onEvent = routeEvents(view, session, { refreshOverlay,
 *   showPause }); every Game it starts gets game.onEvent = onEvent.
 *
 * Highlights
 *   - The rival terraforms constantly: only its miracles are heard and announced.
 *   - Positional sound (hear): panned across the screen and fading with distance, scaled by zoom;
 *     news pans but never fades.
 *
 * See also: app/app.ts, render/fx.ts (particle presets), components/audio.ts, ui/hud.ts.
 */
import {
    ERAS,
    HERO,
    PLAYER,
    SITE_MANA,
    WEATHER,
    WEATHER_NOTE,
    powerInfo,
    type GameEvent,
    type Power,
} from "../sim/rules";
import { BOONS, GOAL_HOLD } from "../sim/difficulty";
import { cellAt } from "../sim/world";
import { clamp } from "../lib/math";
import { CLAY, GLOW_AMBER, GLOW_GOLD, GLOW_PALE, WHITE } from "../lib/colors";
import { DAILY, type Session } from "../state/session";
import { markHelpSeen, recordDaily, recordLoss, recordWin, totalStars } from "../store/local_scores";
import { sfx, sfxAt } from "../components/audio";
import { buzz } from "../components/device";
import { TRIBES } from "../render/palettes";
import type { FxKind } from "../render/fx";
import type { View } from "../render/view";
import { castRadius, mapAlert, message } from "../ui/hud";
import type { PauseKind } from "../ui/pause";
import { offerScore } from "../ui/scores";
import { noteTutorial, stopTutorial } from "../ui/tutorial";

/** Glowing sparks for casts without a particle preset (terrain casts' clods come from the view itself). */
const POWER_FX: Partial<Record<Power, [number, number, number]>> = {
    totem: [GLOW_GOLD, 24, 2],
    banner: [GLOW_GOLD, 16, 2],
    wonder: [GLOW_AMBER, 60, 4],
    flatten: [CLAY, 6, 1.5],
};
/** Casts with a particle preset (render/fx.ts): eruption, quake dust, spray, bubbles, motes. */
const POWER_PRESET: Partial<Record<Power, FxKind>> = {
    quake: "quake",
    volcano: "volcano",
    flood: "flood",
    swamp: "swamp",
    blessing: "blessing",
};

/**
 * Positional sound: an event pans by where it lies across the screen (at most PAN) and fades with
 * its distance from the camera's centre, both in units of HEAR × the zoom, so zoomed out the wider
 * view is heard. News (miracles, eras, Wonders, settlements changing hands) pans but never fades.
 */
const HEAR = 0.5,
    PAN = 0.7;
const NEWS = new Set(["era", "wonder", "conquer", "defect", "won", "lost"]);
/** Phone vibrations (ms, components/device.ts buzz): quakes and volcanoes, a settlement of yours lost, a refused cast. */
export const BUZZ = { quake: 120, volcano: 200, lost: 60, deny: 15 };

/** What the router calls back into the app for: the overlay and the end dialog. */
export interface EventHooks {
    refreshOverlay(): void;
    showPause(kind: PauseKind): void;
}

/** The handler for the session's game events, drawing on `view`. */
export function routeEvents(view: View, session: Session, hooks: EventHooks) {
    const { refreshOverlay, showPause } = hooks;

    /** Plays a sound from where `e` happened: panned across the screen and, unless it is news, fading with distance. */
    function hear(name: string, e: GameEvent, news = NEWS.has(name)) {
        const [cx, cy] = view.cam.centre();
        const dx = e.x - cx,
            dy = e.y - cy,
            r = view.cam.distance * HEAR,
            yaw = view.cam.yaw;
        const pan = clamp((dx * Math.cos(yaw) - dy * Math.sin(yaw)) / r, -1, 1) * PAN;
        sfxAt(name, pan, news ? 1 : 1 / (1 + (Math.hypot(dx, dy) / r) ** 2));
    }

    /** Shows and sounds one game event; ends the world on win or loss. */
    function onEvent(e: GameEvent) {
        const g = session.game!;
        const mine = e.tribe === PLAYER;
        if (e.type === "cast") {
            if (mine) noteTutorial(e.power!);
            // The rival terraforms constantly: only its miracles are heard.
            const terraform = ["raise", "lower", "flatten", "totem", "banner"].includes(e.power!);
            if (mine || !terraform) hear(e.power!, e, !terraform);
            if (e.power === "quake" || e.power === "volcano") buzz(BUZZ[e.power]);
            const fx = POWER_FX[e.power!],
                preset = POWER_PRESET[e.power!];
            if (preset) view.fx.play(preset, e.x + 0.5, e.y + 0.5);
            else if (fx) view.burst(e.x + 0.5, e.y + 0.5, fx[0], fx[1], fx[2]);
            else if (e.power !== "hero") view.burst(e.x + 0.5, e.y + 0.5, GLOW_PALE, 6, 1.5);
            if (e.power === "quake") view.quakeAt(e.x, e.y);
            if (e.power === "volcano") view.hotAt(e.x, e.y);
            // Miracles show the area they hit; the rival's also ring the map.
            if (!terraform && e.power !== "hero" && e.power !== "wonder") {
                view.impact(e.x, e.y, castRadius(e.power!), TRIBES[e.tribe].primary);
                if (!mine && castRadius(e.power!) > 0)
                    mapAlert(e.x + 0.5, e.y + 0.5, `Dusk ${powerInfo(e.power!).name.toLowerCase()}`);
            }
            if (e.power === "hero") {
                // The rival casts it anywhere: the column rises from the new champion.
                const k = g.walkers
                    .filter((w) => w.tribe === e.tribe && w.kind === HERO)
                    .sort((a, b) => b.str - a.str)[0];
                if (k) view.fx.play("hero", k.x, k.y);
            }
            if (e.power === "quake") view.cam.shake(0.8);
            if (e.power === "volcano") view.cam.shake(1.2);
            if (!mine && !terraform)
                message(
                    `The Dusk god sends ${e.power === "hero" ? "forth a champion" : `a ${powerInfo(e.power!).name.toLowerCase()}`}!`
                );
            if (mine && e.power === "hero") message("A champion rises!");
            if (e.power === "wonder")
                message(
                    mine ? "A Wonder is founded! Gather your people to build it." : "The Dusk tribe begins a Wonder!"
                );
            if (mine && e.power === "blessing") message("A blessing falls on your people.");
            if (e.power === "banner" && mine)
                message(
                    g.tribes[PLAYER].banner >= 0
                        ? "The war banner is planted: fighters rally to it."
                        : "Banner lowered."
                );
            if (session.overlayMode) refreshOverlay();
            return;
        }
        if (e.type !== "spawn") hear(e.type, e);
        if ((e.type === "ruin" && mine) || ((e.type === "conquer" || e.type === "defect") && !mine)) buzz(BUZZ.lost);
        const col = TRIBES[e.tribe].primary;
        if (e.type === "build" || e.type === "grow") {
            view.burst(e.x, e.y, mine ? GLOW_GOLD : col, e.type === "grow" ? 18 : 10, 2);
            if (e.type === "grow") (view.scaffold(e.x, e.y), mine && view.impact(e.x, e.y, 1, GLOW_GOLD));
            view.fx.play("build", e.x, e.y);
        }
        // Farming: people leaving a settlement fed by food patches carry the harvest out.
        if (e.type === "spawn" && g.at[cellAt(e.x, e.y)]?.food) view.fx.play("harvest", e.x, e.y);
        if (e.type === "clash") (view.burst(e.x, e.y, WHITE, 8, 2), session.clashes++, mapAlert(e.x, e.y, "Battle"));
        if (e.type === "die" || e.type === "drown" || e.type === "sink") {
            view.burst(e.x, e.y, col, 12, 2);
            if (e.type !== "die") view.fx.play(e.type, e.x, e.y);
            view.fall(e.id!);
        }
        if (e.type === "conquer") {
            view.burst(e.x, e.y, col, 30, 3);
            view.fx.play("rubble", e.x, e.y, col);
            message(mine ? "A settlement taken!" : "The Dusk tribe takes a settlement!");
            if (!mine) mapAlert(e.x, e.y, "Settlement lost");
        }
        // The rival's intent: a warning (and a ring on the map) when it gathers or marches.
        if (e.type === "behave" && !mine && g.tribes[e.tribe].behaviour !== "settle") {
            const fight = g.tribes[e.tribe].behaviour === "fight";
            message(
                fight
                    ? `${g.persona.name} sends the Dusk tribe to war!`
                    : `${g.persona.name} gathers the Dusk warriors…`,
                2600
            );
            mapAlert(e.x, e.y, fight ? "The Dusk tribe marches" : "The Dusk tribe gathers");
        }
        if (e.type === "ruin") view.fx.play("rubble", e.x, e.y, col);
        if (e.type === "weather") message(WEATHER_NOTE[WEATHER[g.world.biome].kind], 3200);
        if (e.type === "site") {
            view.burst(e.x, e.y, mine ? GLOW_GOLD : col, 24, 3);
            message(
                mine
                    ? `Your people hold a standing stone: +${SITE_MANA} mana a second, and your reach spreads round it`
                    : `The ${TRIBES[e.tribe].name} holds a standing stone`,
                2600
            );
        }
        if (e.type === "hold")
            message(
                mine
                    ? `You hold every standing stone: keep them ${GOAL_HOLD} s to win`
                    : `The ${TRIBES[e.tribe].name} holds every standing stone: take one back within ${GOAL_HOLD} s!`,
                3200
            );
        if (e.type === "taunt") message(`${g.persona.name}: “${e.text}”`, 3200);
        if (e.type === "thaw") message("The ice melts: anyone still on it drowns", 2600);
        if (e.type === "era") {
            view.burst(e.x, e.y, GLOW_GOLD, 50, 4);
            message(`The ${TRIBES[e.tribe].name} enters the ${ERAS[g.tribes[e.tribe].era].name}!`, 2600);
        }
        if (e.type === "donate") view.burst(e.x, e.y, mine ? GLOW_AMBER : col, 8, 2);
        if (e.type === "defect") {
            view.burst(e.x, e.y, GLOW_PALE, 30, 3);
            message(
                mine ? "A Dusk settlement turns to you, won by your kindness!" : "One of your settlements defects!"
            );
        }
        if (e.type === "wonder") view.fx.play("wonder", e.x, e.y, col);
        if (e.type === "won") {
            sfx.won();
            // A tutorial win (against a calm rival) unlocks nothing; it does count as having learnt.
            if (session.run.tutorial) (stopTutorial(), markHelpSeen());
            else if (session.run.daily) session.run.record = recordDaily(DAILY.key, g.time);
            else {
                const before = totalStars();
                recordWin(g.n, g.stars());
                const boon = BOONS.find((b) => before < b.stars && totalStars() >= b.stars);
                if (boon) message(`New boon · ${boon.name}: ${boon.blurb}`, 3600);
                offerScore(
                    g,
                    () => session.game === g,
                    () => showPause("won")
                );
            }
            showPause("won");
        }
        if (e.type === "lost") {
            sfx.lost();
            stopTutorial();
            session.run.losses = session.run.daily || session.run.tutorial ? 0 : recordLoss(g.n);
            showPause("lost");
        }
    }
    return onEvent;
}
