/**
 * DOM — the small element and text helpers every screen shares.
 *
 * Purpose
 *   One home for looking up the page's fixed hosts and for the text formatting the screens repeat,
 *   so no module redefines them.
 *
 * Usage
 *   Imported by components/menu.ts, ui/ and app/.
 *
 * Highlights
 *   - esc() is the one escaper for generated markup; plain labels go in through textContent.
 *
 * See also: components/menu.ts, index.html.
 */

/** The element matching `sel` (the page's fixed hosts in index.html always exist). */
export const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;

/** The element with id `id`: the HUD's per-frame lookups, cheaper than a selector. */
export const byId = (id: string) => document.getElementById(id)!;

/** Seconds as m:ss. */
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Escapes text for safe insertion into generated markup. */
export const esc = (s: string) =>
    s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
