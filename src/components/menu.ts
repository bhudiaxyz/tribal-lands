/**
 * Menu — the generic menu, dialog and card plumbing: the main menu grid, the modal sheet, button
 * rows, spatial focus for keys and pads, and the world intro card.
 *
 * Purpose
 *   Screen furniture that knows nothing about the game: the app and ui/ hand it labels, bodies and
 *   actions, and it renders them over the hosts in index.html (.ls-menu, #sheet, #pause, #intro)
 *   and reports choices back. Follows mayhem-miner's menu module.
 *
 * Usage
 *   app/app.ts builds the main menu and sheets with renderMainMenu / showSheet and routes arrows,
 *   select and back to menuNav / menuSelect / menuBack; ui/ modules fill sheets and button rows.
 *
 * Highlights
 *   - Labels go in through esc(); nothing is injected raw.
 *   - The main menu keeps Options last (MENU_LAST), at the foot of its grid (scripts/smoke.py).
 *
 * See also: components/dom.ts, ui/pages.ts, app/app.ts, index.html.
 */
import { $, esc } from "./dom";

export interface MenuItem {
    label: string;
    hint?: string;
    /** Longer explanation (tooltip and accessible description). */
    title?: string;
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

/** The item that always comes last in the main menu, at the foot of the grid. */
const MENU_LAST = "Options";

/** Renders the main-menu choices while preserving the splash layout contract. */
export function renderMainMenu(items: MenuItem[]) {
    const nav = $(".ls-menu");
    const ordered = [...items.filter((it) => it.label !== MENU_LAST), ...items.filter((it) => it.label === MENU_LAST)];
    nav.replaceChildren(
        ...ordered.map((it) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "menu-btn";
            b.disabled = !!it.disabled;
            if (it.title) b.title = it.title;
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

/** Replaces a sheet's action area with buttons wired to the supplied actions. */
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

/** Reports whether the shared modal sheet is currently open. */
export const sheetOpen = () => $("#sheet").classList.contains("open");

/** Opens the shared modal sheet with a title, body, actions and optional back callback. */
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

/** Closes the modal sheet and restores focus to its opener. */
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

/** Activates the currently focused menu or sheet action. */
export function menuSelect() {
    const el = document.activeElement as HTMLElement | null;
    if (el && focusables().includes(el)) el.click();
}

/** Handles the menu's back action, closing the active sheet when appropriate. */
export function menuBack() {
    if (!sheetOpen()) return false;
    (onSheetBack ?? closeSheet)();
    return true;
}

/** Shows the short introductory overlay for the selected world. */
export function showIntro(label: string, name: string, facts: string) {
    $("#intro-num").textContent = label;
    $("#intro-name").textContent = name;
    $("#intro-facts").textContent = facts;
    const el = $("#intro");
    el.classList.add("show");
    clearTimeout(introTimer);
    introTimer = window.setTimeout(() => el.classList.remove("show"), 3000);
}

/** Hides the introductory world overlay. */
export function hideIntro() {
    clearTimeout(introTimer);
    $("#intro").classList.remove("show");
}
