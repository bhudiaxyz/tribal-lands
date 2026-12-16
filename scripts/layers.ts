/**
 * Source layer check.
 *
 * Purpose
 *   Enforce the source layer layout (AGENTS.md "Architecture"): every relative import follows the
 *   layers table, there are no runtime import cycles, and the
 *   pure layers (lib, sim) use no browser, storage, network or timer APIs.
 *
 * Usage
 *   `npm run layers`. Exits non-zero, listing each break, if any rule fails.
 *
 * Highlights
 *   - Type-only imports (`import type`) are erased at runtime, so they don't count as cycles.
 *
 * See also: ../AGENTS.md, ../CONTRIBUTING.md.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

/** What each layer may import, besides itself (in dependency order). */
const ALLOWED: Record<string, readonly string[]> = {
    lib: [],
    sim: ["lib"],
    state: ["lib", "sim"],
    components: ["lib"],
    store: ["lib", "sim", "components"],
    render: ["lib", "sim", "state", "components"],
    ui: ["lib", "sim", "state", "components", "store", "render"],
    app: ["lib", "sim", "state", "components", "store", "render", "ui"],
    "main.ts": ["app"],
};

/** Layers that must stay free of page, storage, network and timer APIs. */
const PURE = ["lib", "sim"];

const IMPURE =
    /\b(window|document|localStorage|sessionStorage|navigator|fetch|XMLHttpRequest|setTimeout|setInterval|requestAnimationFrame|addEventListener|dispatchEvent)\b/;

const IMPORT = /^(?:import|export)\s+(type\s+)?([^;]*?)\s+from\s+["'](\.{1,2}\/[^"']+)["']/gms;

/** Every .ts source under src/ (declaration files excluded), as posix paths relative to src/. */
function files(dir = SRC): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return files(path);
        return name.endsWith(".ts") && !name.endsWith(".d.ts") ? [relative(SRC, path).split(sep).join("/")] : [];
    });
}

/** The src-relative file an import names, or null when it is outside src/ or not a .ts module. */
function resolve(from: string, spec: string): string | null {
    const path = posix.normalize(posix.join(posix.dirname(from), spec));
    for (const candidate of [path, `${path}.ts`]) {
        try {
            if (candidate.endsWith(".ts") && statSync(join(SRC, candidate)).isFile()) return candidate;
        } catch {
            // Not this candidate.
        }
    }
    return null;
}

/** The layer of a src-relative path; files directly under src/ are their own layer. */
const layer = (path: string) => (path.includes("/") ? path.split("/")[0] : path);

/** Source text without comments, so prose about APIs doesn't trip the purity check. */
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

const breaks: string[] = [];
const graph = new Map<string, string[]>();
for (const file of files()) {
    const text = readFileSync(join(SRC, file), "utf8");
    const from = layer(file);
    if (!(from in ALLOWED)) breaks.push(`${file}: not in a known layer`);
    const runtime: string[] = [];
    for (const [, typeOnly, , spec] of text.matchAll(IMPORT)) {
        const target = resolve(file, spec);
        if (!target) continue;
        const to = layer(target);
        if (to !== from && !(ALLOWED[from] ?? []).includes(to))
            breaks.push(`${file}: ${from} may not import ${to} (${spec})`);
        if (!typeOnly) runtime.push(target);
    }
    graph.set(file, runtime);
    if (PURE.includes(from)) {
        const hit = IMPURE.exec(withoutComments(text));
        if (hit) breaks.push(`${file}: pure layer uses ${hit[1]}`);
    }
}

// Runtime import cycles, by depth-first search.
const state = new Map<string, "open" | "done">();

/** Visit a module's runtime imports, recording the path of any cycle found. */
function visit(file: string, path: string[]) {
    if (state.get(file) === "done") return;
    if (state.get(file) === "open") {
        breaks.push(`cycle: ${[...path.slice(path.indexOf(file)), file].join(" -> ")}`);
        return;
    }
    state.set(file, "open");
    for (const next of graph.get(file) ?? []) visit(next, [...path, file]);
    state.set(file, "done");
}
for (const file of graph.keys()) visit(file, []);

if (breaks.length) {
    for (const b of breaks) console.error("LAYER", b);
    process.exit(1);
}
console.log(`layers ok (${graph.size} modules)`);
