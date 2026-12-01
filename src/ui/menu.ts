/**
 * Menu — the main menu, dialog sheets (Book of Worlds, How to play) and the world intro card.
 *
 * Purpose
 *   Screen-level UI that isn't the HUD or pause dialog, as small DOM builders over the hosts in
 *   index.html: .ls-menu (the splash doubles as the main menu), #sheet and #intro. main.ts owns
 *   the flow; this module only renders and reports choices. Follows mayhem-miner's menu module.
 *
 * Operations
 *   - renderMainMenu(items) / renderButtons(host, actions): plain buttons; first enabled takes focus.
 *   - showSheet / closeSheet / sheetOpen: the modal sheet; Esc / gamepad B = onBack.
 *   - menuNav(dx, dy) / menuSelect() / menuBack(): arrows and pad move focus spatially.
 *   - worldSelectBody(reached, onPick): the Book of Worlds, worlds 1 .. reached + 1 with names
 *     and biomes.
 *   - howToBody(controls) / wireHowTo(root): How to play as pages with a pager: the rules, the
 *     powers, the controls, then two carousels with live voxel previews (render/preview.ts):
 *     "Settlements & land" (six levels, the totem, trees and rocks) and "The people" (every
 *     walker kind and the shaman). ◀ ▶ step through each.
 *   - showIntro(n, name, facts): the world title card.
 *
 * Highlights
 *   - Names and labels go in through textContent or esc(); nothing is injected raw.
 *
 * See also: main.ts, render/preview.ts, styles.css.
 */
import { FLAT_FOR, LEVELS, POWERS, skillFor } from "../core/game";
import { BIOME_NAMES, BIOMES, worldName } from "../core/world";
import { KINDS } from "../render/characters";
import { ICONS, pixelIcon } from "./hud";

export interface MenuItem {
    label: string;
    hint?: string;
    disabled?: boolean;
    action: () => void;
}
export interface Action {
    label: string;
    kbd?: string;
    primary?: boolean;
    action: () => void;
}

let onSheetBack: (() => void) | null = null;
let introTimer = 0;

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
export const esc = (s: string) =>
    s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function renderMainMenu(items: MenuItem[]) {
    const nav = $(".ls-menu");
    nav.replaceChildren(
        ...items.map((it) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "menu-btn";
            b.disabled = !!it.disabled;
            b.innerHTML = `<span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ""}`;
            b.addEventListener("click", (e) => {
                e.stopPropagation();
                it.action();
            });
            return b;
        })
    );
    nav.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus({ preventScroll: true });
}

export function renderButtons(host: HTMLElement, actions: Action[]) {
    host.replaceChildren(
        ...actions.map((a) => {
            const b = document.createElement("button");
            b.type = "button";
            if (a.primary) b.className = "primary";
            b.innerHTML = `<span>${esc(a.label)}</span>${a.kbd ? `<kbd>${esc(a.kbd)}</kbd>` : ""}`;
            b.addEventListener("click", a.action);
            return b;
        })
    );
}

export const sheetOpen = () => $("#sheet").classList.contains("open");

export function showSheet(o: { title: string; body: string | Node; actions: Action[]; onBack?: () => void }) {
    const sheet = $("#sheet");
    $("#sheet-title").textContent = o.title;
    const body = $("#sheet .sheet-body");
    if (typeof o.body === "string") body.innerHTML = o.body;
    else body.replaceChildren(o.body);
    renderButtons($("#sheet .sheet-actions"), o.actions);
    onSheetBack = o.onBack ?? null;
    sheet.classList.add("open");
    (
        sheet.querySelector<HTMLElement>(".sheet-actions .primary") ??
        sheet.querySelector<HTMLElement>(".sheet-body button, .sheet-actions button")
    )?.focus({ preventScroll: true });
}

export function closeSheet() {
    $("#sheet").classList.remove("open");
    onSheetBack = null;
}

function focusables(): HTMLElement[] {
    const root = sheetOpen() ? $("#sheet") : $("#pause").classList.contains("open") ? $("#pause") : $(".ls-menu");
    return [...root.querySelectorAll<HTMLElement>("button:not([disabled])")].filter((e) => e.offsetParent !== null);
}

/** Spatial focus move: the nearest control in direction (dx, dy); else step through document order. */
export function menuNav(dx: number, dy: number) {
    const els = focusables();
    if (!els.length) return;
    const cur = document.activeElement as HTMLElement;
    const i = els.indexOf(cur);
    if (i < 0) return els[0].focus({ preventScroll: true });
    const a = cur.getBoundingClientRect();
    let best: HTMLElement | undefined,
        bestD = Infinity;
    for (const e of els) {
        const b = e.getBoundingClientRect();
        const ex = b.left + b.width / 2 - (a.left + a.width / 2),
            ey = b.top + b.height / 2 - (a.top + a.height / 2);
        const along = ex * dx + ey * dy;
        const d = along + 2 * Math.abs(dx ? ey : ex);
        if (along > 1 && d < bestD) ((bestD = d), (best = e));
    }
    (best ?? els[(i + dx + dy + els.length) % els.length]).focus({ preventScroll: true });
}

export function menuSelect() {
    const el = document.activeElement as HTMLElement | null;
    if (el && focusables().includes(el)) el.click();
}

export function menuBack() {
    if (!sheetOpen()) return false;
    (onSheetBack ?? closeSheet)();
    return true;
}

const rivalWord = (n: number) => {
    const s = skillFor(n);
    return s < 0.3 ? "timid" : s < 0.5 ? "wary" : s < 0.7 ? "cunning" : s < 0.9 ? "fierce" : "merciless";
};
export const worldFacts = (n: number) => `${BIOME_NAMES[BIOMES[n % 4]]} · rival ${rivalWord(n)}`;

export function worldSelectBody(reached: number, onPick: (n: number) => void) {
    const grid = document.createElement("div");
    grid.className = "world-grid";
    for (let n = 0; n <= reached; n++) {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.biome = BIOMES[n % 4];
        b.innerHTML = `<b>${n + 1}</b><span>${esc(worldName(n))}</span><small>${esc(worldFacts(n))}</small>`;
        b.addEventListener("click", () => onPick(n));
        grid.append(b);
    }
    return grid;
}

const RULES = `
<ol class="howto">
  <li><b>Shape the land.</b> Raise and lower the earth near your people. Every step of land stays one level from its neighbours, so a single touch can move a whole hillside.</li>
  <li><b>Flat land grows towns.</b> Your walkers settle on free ground. The more flat, empty land around a settlement, the bigger it grows: tent, hut, cottage, longhouse, keep, castle.</li>
  <li><b>Full towns send out walkers.</b> They found new settlements, and their kind matches the town they left.</li>
  <li><b>People make mana.</b> The bigger your tribe, the faster your mana fills. Spend it on miracles.</li>
  <li><b>Lead them.</b> Settle spreads your people out; Gather marches them to your totem and joins them into one mighty walker; Fight sends them at the enemy.</li>
  <li><b>Win the land.</b> Wipe out the Dusk tribe to claim the world and open the next. Water drowns walkers and swamps swallow them: yours and theirs.</li>
</ol>`;

function powersPage() {
    return `<ul class="powers">${POWERS.map(
        (p, i) =>
            `<li>${pixelIcon(ICONS[p.id])}<div><b>${esc(p.name)}</b> <span class="cost">${p.cost ? `${p.cost} mana` : "free"} · key ${i + 1}</span><p>${esc(p.blurb)}</p></div></li>`
    ).join("")}</ul>
<p class="cr-note">Raise, lower and the totem only work within five steps of your own people. The rest reach anywhere.</p>`;
}

interface Slide {
    id: string;
    name: string;
    meta: string;
    blurb: string;
}
const LAND: Slide[] = [
    ...LEVELS.map((l, i) => ({
        id: `b${i}`,
        name: l.name,
        meta: `${FLAT_FOR[i]}+ flat cells · holds ${l.cap}`,
        blurb: [
            "The first shelter on rough ground. Flatten the land around it and it will grow.",
            "Mud walls and thatch. A few flat cells are enough.",
            "Timber and plaster under a tiled roof in your tribe's colour.",
            "A great hall with painted shields, for a broad stretch of level ground.",
            "A stone tower flying your banner. Its people march out as knights.",
            "Every cell around it flat and free: walls, towers and a keep. Its people are lords.",
        ][i],
    })),
    {
        id: "totem",
        name: "Totem",
        meta: "free to move",
        blurb: "Your tribe's rallying point, kept by a dancing shaman. Gathering walkers march here and merge.",
    },
    {
        id: "tree",
        name: "Trees",
        meta: "block building",
        blurb: "Forests fill the land; nothing is built on a tree. Raise or lower the ground to clear it.",
    },
    {
        id: "rock",
        name: "Boulders",
        meta: "block building",
        blurb: "Scattered stone. Earthquakes and volcanoes leave more; reshape the land to clear them.",
    },
];
const PEOPLE: Slide[] = [
    ...KINDS.map((k, i) => ({
        id: `w${i}`,
        name: k.name,
        meta: i === 6 ? "a miracle" : `from a ${LEVELS[i].name.toLowerCase()}`,
        blurb: k.blurb,
    })),
    {
        id: "shaman",
        name: "Shaman",
        meta: "keeper of the totem",
        blurb: "Dances by your totem wherever you plant it, calling the tribe together.",
    },
];
const SETS: Record<string, Slide[]> = { land: LAND, people: PEOPLE };

function carousel(set: string, title: string, note: string) {
    return `<h3 class="cr-title">${title}</h3>
<div class="cr-card" data-set="${set}">
  <button class="cr-nav" data-step="-1" aria-label="Previous">◀</button>
  <canvas data-preview="${SETS[set][0].id}" width="192" height="192" aria-hidden="true"></canvas>
  <button class="cr-nav" data-step="1" aria-label="Next">▶</button>
  <div class="cr-text" aria-live="polite"><b></b><span class="cr-meta"></span><p></p><span class="cr-count"></span></div>
</div>
<p class="cr-note">${note}</p>`;
}

const PAGES = ["The rules", "Powers", "Controls", "Settlements & land", "The people"];

export function howToBody(controls: string) {
    const pages = [
        RULES,
        powersPage(),
        controls,
        carousel(
            "land",
            "Settlements &amp; land",
            "A settlement counts the flat, empty cells in the 5 × 5 square around it. Ruin one by moving the ground beneath it."
        ),
        carousel(
            "people",
            "The people",
            "Walkers who meet an enemy fight; the stronger survives. A walker who storms a settlement stronger than its people takes it."
        ),
    ];
    return (
        pages
            .map((html, i) => `<section class="ht-page" data-page="${i}"${i ? " hidden" : ""}>${html}</section>`)
            .join("") +
        `<div class="ht-pager"><button class="cr-nav ht-prev" aria-label="Previous page">◀</button>` +
        `<span class="ht-step" aria-live="polite"></span>` +
        `<button class="cr-nav ht-next" aria-label="Next page">▶</button></div>`
    );
}

export function wireHowTo(root: HTMLElement) {
    for (const card of root.querySelectorAll<HTMLElement>(".cr-card")) {
        const slides = SETS[card.dataset.set!];
        let i = 0;
        const show = () => {
            const c = slides[i];
            card.querySelector("canvas")!.dataset.preview = c.id;
            card.querySelector(".cr-text b")!.textContent = c.name;
            card.querySelector(".cr-meta")!.textContent = c.meta;
            card.querySelector(".cr-text p")!.textContent = c.blurb;
            card.querySelector(".cr-count")!.textContent = `${i + 1} / ${slides.length}`;
        };
        card.querySelectorAll<HTMLButtonElement>(".cr-nav").forEach((b) =>
            b.addEventListener("click", () => {
                i = (i + Number(b.dataset.step) + slides.length) % slides.length;
                show();
            })
        );
        show();
    }
    const pages = [...root.querySelectorAll<HTMLElement>(".ht-page")];
    const step = root.querySelector<HTMLElement>(".ht-step")!;
    let i = 0;
    const show = () => {
        pages.forEach((p, k) => (p.hidden = k !== i));
        step.textContent = `${i + 1} / ${pages.length} · ${PAGES[i]}`;
    };
    root.querySelector(".ht-prev")!.addEventListener(
        "click",
        () => ((i = (i + pages.length - 1) % pages.length), show())
    );
    root.querySelector(".ht-next")!.addEventListener("click", () => ((i = (i + 1) % pages.length), show()));
    show();
}

export function showIntro(n: number, name: string, facts: string) {
    $("#intro-num").textContent = `World ${n + 1}`;
    $("#intro-name").textContent = name;
    $("#intro-facts").textContent = facts;
    const el = $("#intro");
    el.classList.add("show");
    clearTimeout(introTimer);
    introTimer = window.setTimeout(() => el.classList.remove("show"), 3000);
}

export function hideIntro() {
    clearTimeout(introTimer);
    $("#intro").classList.remove("show");
}
