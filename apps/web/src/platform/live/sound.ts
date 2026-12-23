// TM-4 (owner 23/12): the timer's sound on the projector — a tick for each of the last 5 seconds
// and a chime at zero. Web Audio only (no files); browsers start it after a tap on the page.
let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    return ctx;
  } catch {
    return null;
  }
}
/** Call from a tap: browsers allow sound only after one. */
export function unlockSound() {
  void audio()
    ?.resume()
    .catch(() => undefined);
}
function tone(freq: number, at: number, ms: number, vol: number) {
  const c = audio();
  if (!c || c.state !== "running") return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = "sine";
  o.frequency.value = freq;
  const t0 = c.currentTime + at;
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + ms / 1000);
  o.connect(g).connect(c.destination);
  o.start(t0);
  o.stop(t0 + ms / 1000 + 0.05);
}
export const tick = () => tone(880, 0, 120, 0.15);
export const chime = () => {
  tone(660, 0, 260, 0.25);
  tone(880, 0.22, 260, 0.25);
  tone(1320, 0.44, 600, 0.25);
};
const KEY = "ogc.liveSound";
export function soundPref(fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(KEY);
    return v === null ? fallback : v === "on";
  } catch {
    return fallback;
  }
}
export function saveSoundPref(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* private mode */
  }
}
/** What to play when the seconds left go from `prev` to `left`. */
export function timerSound(prev: number | null, left: number | null): "tick" | "chime" | null {
  if (left === null || prev === null || left === prev) return null;
  if (left === 0 && prev > 0) return "chime";
  if (left > 0 && left <= 5 && left < prev) return "tick";
  return null;
}
