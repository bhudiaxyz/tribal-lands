/**
 * Scores — the High scores (this device) and Hall of Fame (online) sheets, and the name prompt.
 *
 * Purpose
 *   Shows both top-ten tables and, after a won world, signs every table its score qualifies for
 *   from one prompt (after bedrock-dash).
 *
 * Operations
 *   - highScores(then?, mine?): this device's table (store/local_scores.ts scores).
 *   - hallOfFame(then?, mine?): the online table (store/remote_scores.ts, schema tribal_lands).
 *   - offerScore(game, current, refocus): the name prompt after a win, when the score qualifies.
 *
 * See also: store/local_scores.ts, store/remote_scores.ts, ui/menu.ts (sheets), CONTRIBUTING.md "11. Input and UI".
 */
import type { Game } from "../core/game";
import { addLocalScore, localQualifies, save, setName } from "../store/local_scores";
import { NAME_MAX, scoreboard, type ScoreRow } from "../store/remote_scores";
import { closeSheet, esc, sheetOpen, showSheet } from "./menu";

/** The online Hall of Fame. */
const board = scoreboard("tribal_lands");

function scoresBody(rows: ScoreRow[], mine?: ScoreRow, empty = "No gods on the board yet. Be the first.") {
    if (!rows.length) return `<p class="cr-note">${empty}</p>`;
    const li = (r: ScoreRow) =>
        `<li${r === mine ? ` class="mine"` : ""}><span>${esc(r.username)}</span><em>${esc(r.level_reached ?? "")}</em><b>${r.score}</b></li>`;
    return `<ol class="scores">${rows.map(li).join("")}</ol>`;
}

/** A scores sheet; `then` runs on Back (the end-of-world panel gets its focus back). */
function scoresSheet(title: string, body: string, then?: () => void) {
    const back = () => (closeSheet(), then?.());
    showSheet({ title, body, actions: [{ label: "Back", primary: true, kbd: "Esc", action: back }], onBack: back });
}

/** This device's High scores (save.scores); `mine` is highlighted. */
export function highScores(then?: () => void, mine?: ScoreRow) {
    const note = `<p class="cr-note">On this device: your best worlds.</p>`;
    scoresSheet("High scores", note + scoresBody(save.scores, mine, "No scores yet. Win a world to set one."), then);
}

/** The online Hall of Fame (board); the row matching `mine` is highlighted. */
export async function hallOfFame(then?: () => void, mine?: { username: string; score: number }) {
    const open = (body: string) => scoresSheet("Hall of fame", body, then);
    if (!board.enabled) return open(`<p class="cr-note">The Hall of Fame isn't available in this version.</p>`);
    open(`<p class="cr-note">Loading&hellip;</p>`);
    try {
        const rows = await board.top();
        const hit = mine && rows.find((r) => r.username === mine.username && r.score === mine.score);
        if (sheetOpen()) open(scoresBody(rows, hit));
    } catch (err) {
        console.warn(err);
        if (sheetOpen()) open(`<p class="cr-note">The Hall of Fame can't be reached right now.</p>`);
    }
}

/**
 * After a world won: if its score (Game.score) makes this device's High scores or the online Hall
 * of Fame, one name prompt signs each it qualifies for, then shows the best table it made.
 * Skipping still keeps the row on this device (under the last name used). current(): is g still
 * the game in play (the Hall of Fame answers late); refocus(): back to the end-of-world panel.
 */
export async function offerScore(g: Game, current: () => boolean, refocus: () => void) {
    const score = g.score();
    const local = localQualifies(score);
    let fame = false;
    if (board.enabled)
        try {
            fame = board.qualifies(score, await board.top());
        } catch (err) {
            console.warn(err);
        }
    if (!current() || (!local && !fame) || sheetOpen()) return;
    const level = `World ${g.n + 1} · ${g.world.name}`;
    const form = document.createElement("form");
    form.className = "name-form";
    const made =
        fame && local ? "your High scores and the Hall of Fame" : fame ? "the Hall of Fame" : "your High scores";
    form.innerHTML = `<p class="cr-note">A score of ${score} makes ${made}. Sign it, god.</p>
<label for="hs-name">Name</label>
<input id="hs-name" name="name" maxlength="${NAME_MAX}" autocomplete="nickname" spellcheck="false" required />`;
    const input = form.querySelector("input")!;
    input.value = save.name;
    const send = async () => {
        const name = input.value.trim().slice(0, NAME_MAX);
        if (!name) return input.focus();
        setName(name);
        const row = local ? addLocalScore(name, score, level) : undefined;
        if (fame)
            try {
                await board.submit(name, score, level);
            } catch (err) {
                console.warn(err);
            }
        if (!sheetOpen()) return;
        if (fame) hallOfFame(refocus, { username: name, score });
        else highScores(refocus, row);
    };
    const skip = () => {
        if (local) addLocalScore(save.name || "God", score, level);
        closeSheet();
        refocus();
    };
    form.addEventListener("submit", (e) => (e.preventDefault(), send()));
    showSheet({
        title: "New high score",
        body: form,
        actions: [
            { label: "Submit", kbd: "Enter", primary: true, action: send },
            { label: "Skip", kbd: "Esc", action: skip },
        ],
        onBack: skip,
    });
    input.focus({ preventScroll: true });
    input.select();
}
