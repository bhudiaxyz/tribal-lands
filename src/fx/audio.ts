/**
 * Audio — tiny WebAudio synth: effects for every game event and a procedural tribal soundtrack.
 * No audio files. Follows mayhem-miner's synth (same voices, buses and look-ahead scheduler).
 *
 * Operations
 *   - unlock(): creates the AudioContext (master → sfx and music buses) and the noise buffer,
 *     and starts the music scheduler; or resumes a suspended context. Call from a user gesture.
 *   - tone() / noise() / drum(): an oscillator with glide and decay; a filtered noise slice;
 *     a pitch-dropping sine "tom".
 *   - sfx: one entry per game event and power (build, clash, quake, flatten, banner, blessing,
 *     wonder, era, donate, defect, …) plus UI ticks. sfxAt(name, pan, vol): one of them from a
 *     place (main.ts: panned by where it is on screen, quieter the further off).
 *   - Music: an original 8-bar loop in D minor pentatonic: a triangle "flute" lead from MELODY
 *     (scale degrees, 0 = rest), a pulse bass on each bar's root, toms and shaker. setWar(0..1)
 *     raises the tempo (96 → 132 BPM) and the drums as battles rage.
 *   - toggleMute() / isMuted(): master on / off, persisted in localStorage 'tl-muted'.
 *   - suspendAudio() / resumeAudio(): the idle loop (main.ts) stops the audio clock while asleep.
 *
 * Highlights
 *   - Before unlock() every call is a silent no-op. Timing uses the audio clock.
 *
 * See also: main.ts (event routing).
 */
import { clamp } from "../core/math";
const now = () => ctx?.currentTime ?? 0;
/** Seconds from a lightning flash to its thunder. */
const THUNDER_S = 0.7;

export const sfx: Record<string, () => void> = {
    build: () => [523, 784].forEach((f, i) => tone(f, 0.12, "triangle", 0.07, f, now() + i * 0.07)),
    grow: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.12, "triangle", 0.06, f, now() + i * 0.06)),
    spawn: () => tone(880, 0.06, "sine", 0.03, 1200),
    clash: () => (noise(0.08, 0.08, 3000), tone(220, 0.08, "square", 0.04, 110)),
    die: () => tone(330, 0.3, "sawtooth", 0.05, 80),
    drown: () => (noise(0.3, 0.06, 1200), tone(400, 0.4, "sine", 0.05, 120)),
    sink: () => tone(180, 0.5, "sine", 0.07, 50),
    conquer: () => [392, 523, 659].forEach((f, i) => tone(f, 0.18, "square", 0.05, f, now() + i * 0.08)),
    ruin: () => (noise(0.35, 0.1, 900), drum(90, 0.3, 0.12)),
    raise: () => tone(300, 0.07, "triangle", 0.06, 420),
    lower: () => tone(300, 0.07, "triangle", 0.06, 200),
    totem: () => (drum(160, 0.2, 0.12), tone(660, 0.25, "sine", 0.05, 660)),
    quake: () => (noise(1.4, 0.22, 400), drum(50, 1.2, 0.25)),
    swamp: () => [0, 1, 2, 3].forEach((i) => tone(140 + i * 30, 0.2, "sine", 0.05, 90, now() + i * 0.09)),
    volcano: () => (noise(1.8, 0.25, 700), drum(40, 1.5, 0.3), tone(120, 1.2, "sawtooth", 0.05, 40)),
    flood: () => noise(2.2, 0.18, 2400),
    // Thunder rolls in a moment after the flash.
    thunder: () => (noise(1.8, 0.14, 260, now() + THUNDER_S), drum(42, 1.4, 0.16, now() + THUNDER_S)),
    hero: () => [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, 0.22, "square", 0.05, f, now() + i * 0.08)),
    won: () =>
        [523, 659, 784, 1046, 784, 1046, 1318].forEach((f, i) => tone(f, 0.25, "triangle", 0.1, f, now() + i * 0.14)),
    lost: () => [392, 330, 294, 262, 196].forEach((f, i) => tone(f, 0.45, "triangle", 0.1, f, now() + i * 0.3)),
    deny: () => tone(160, 0.12, "square", 0.05, 120),
    flatten: () => (noise(0.08, 0.05, 700), tone(220, 0.08, "triangle", 0.05, 260)),
    banner: () => (drum(130, 0.15, 0.1), tone(392, 0.2, "square", 0.04, 392)),
    blessing: () => [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.4, "sine", 0.05, f, now() + i * 0.09)),
    wonder: () => [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, 0.35, "triangle", 0.08, f, now() + i * 0.12)),
    era: () =>
        [262, 330, 392, 523].forEach(
            (f, i) => (tone(f, 0.3, "square", 0.05, f, now() + i * 0.1), drum(80, 0.2, 0.1, now() + i * 0.1))
        ),
    donate: () => tone(660, 0.08, "sine", 0.04, 880),
    defect: () => [523, 659, 784].forEach((f, i) => tone(f, 0.25, "sine", 0.06, f, now() + i * 0.08)),
    uiMove: () => tone(990, 0.035, "sine", 0.035, 1100),
    uiSelect: () => tone(587, 0.09, "triangle", 0.07, 880),
};

// D minor pentatonic from D4 (MIDI 62). Degrees 1..10 index SCALE; 0 is a rest.
const SCALE = [0, 62, 65, 67, 69, 72, 74, 77, 79, 81, 84];
const BASS = [38, 38, 41, 43, 38, 36, 41, 43]; // D D F G D C F G
// 8 bars × 8 eighth notes, written for this project.
const MELODY = [
    6, 0, 5, 4, 5, 0, 0, 0, 4, 0, 3, 2, 3, 0, 1, 0, 3, 0, 4, 5, 6, 0, 7, 6, 5, 0, 4, 0, 0, 0, 0, 0, 6, 0, 7, 8, 7, 0, 6,
    5, 4, 0, 5, 4, 3, 0, 2, 0, 1, 0, 3, 0, 2, 3, 4, 0, 5, 0, 4, 3, 1, 0, 0, 0,
];
const TOMS = [1, 0, 0, 1, 0, 0, 1, 0];

let ctx: AudioContext | null = null;
let master: GainNode;
let sfxBus: GainNode;
/** Where effects play into: the sfx bus, or a sound's own pan and gain while sfxAt plays it. */
let out: AudioNode;
let musicBus: GainNode;
let noiseBuf: AudioBuffer;
let muted = localStorage.getItem("tl-muted") === "1";
let war = 0;
let nextNote = 0;
let step = 0;

export function unlock() {
    if (ctx) return void ctx.resume();
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.6;
    master.connect(ctx.destination);
    sfxBus = ctx.createGain();
    musicBus = ctx.createGain();
    musicBus.gain.value = 0.32;
    sfxBus.connect(master);
    out = sfxBus;
    musicBus.connect(master);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    nextNote = ctx.currentTime + 0.1;
    setInterval(schedule, 25);
}

export function toggleMute() {
    muted = !muted;
    localStorage.setItem("tl-muted", muted ? "1" : "0");
    if (ctx) master.gain.value = muted ? 0 : 0.6;
    return muted;
}
export const isMuted = () => muted;

/** Suspend the audio clock while the game idles (main.ts), and resume it on wake. */
export function suspendAudio() {
    if (ctx?.state === "running") void ctx.suspend();
}
export function resumeAudio() {
    if (ctx?.state === "suspended") void ctx.resume();
}

/** 0 = peace, 1 = war on every front. */
export function setWar(v: number) {
    war += (clamp(v, 0, 1) - war) * 0.03;
}

const midi = (m: number) => 440 * 2 ** ((m - 69) / 12);

/**
 * Play effect `name` from a place: pan -1 (left) .. 1 (right), vol its loudness there (0..1).
 * Every voice an effect starts, even the later notes of a run, is scheduled during the call, so
 * all of them go through this one panner. Browsers without StereoPannerNode get the gain alone.
 */
export function sfxAt(name: string, pan: number, vol: number) {
    const play = sfx[name];
    if (!ctx || !play) return;
    const g = ctx.createGain();
    g.gain.value = vol;
    if (ctx.createStereoPanner) {
        const p = ctx.createStereoPanner();
        p.pan.value = clamp(pan, -1, 1);
        g.connect(p).connect(sfxBus);
    } else g.connect(sfxBus);
    out = g;
    try {
        play();
    } finally {
        out = sfxBus;
    }
}

function tone(freq: number, dur: number, type: OscillatorType, vol: number, to = freq, at = 0, bus = out) {
    if (!ctx) return;
    const t = at || ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + dur);
}

function drum(freq: number, dur: number, vol: number, at = 0, bus = out) {
    tone(freq * 2, dur, "sine", vol, freq * 0.5, at, bus);
}

function noise(dur: number, vol: number, cutoff: number, at = 0, bus = out) {
    if (!ctx) return;
    const t = at || ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(cutoff, t);
    lp.frequency.exponentialRampToValueAtTime(60, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(lp).connect(g).connect(bus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur);
}

function schedule() {
    if (!ctx || ctx.state !== "running" || muted) return;
    const eighth = 60 / (96 + 36 * war) / 2;
    while (nextNote < ctx.currentTime + 0.12) {
        const i = step % MELODY.length;
        const bar = Math.floor(i / 8);
        const deg = MELODY[i];
        if (deg) tone(midi(SCALE[deg]), eighth * 1.6, "triangle", 0.07, midi(SCALE[deg]), nextNote, musicBus);
        if (i % 4 === 0) tone(midi(BASS[bar]), eighth * 3, "square", 0.035, midi(BASS[bar]), nextNote, musicBus);
        if (TOMS[i % 8]) drum(i % 16 === 0 ? 70 : 110, 0.18, 0.12 + 0.08 * war, nextNote, musicBus);
        if (i % 2 === 1) noise(0.025, 0.015 + 0.03 * war, 7000, nextNote, musicBus);
        nextNote += eighth;
        step++;
    }
}
