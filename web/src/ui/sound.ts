/** Küçük ses efektleri: WebAudio ile üretilir, dosya yok */
let ac: AudioContext | null = null;
let on = localStorage.getItem("pw-sound") !== "0";

export function unlockAudio() {
  if (!ac) ac = new AudioContext();
  if (ac.state === "suspended") void ac.resume();
}
export const soundOn = () => on;
export function setSound(v: boolean) { on = v; localStorage.setItem("pw-sound", v ? "1" : "0"); }

function tone(freq: number, dur = 0.08, type: OscillatorType = "square", vol = 0.05, slide = 0) {
  if (!on || !ac || ac.state !== "running") return;
  const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t); o.stop(t + dur);
}
const buzz = (ms: number | number[]) => { try { navigator.vibrate?.(ms); } catch { /* yok */ } };

export const sfx = {
  paint: () => tone(660, 0.05, "square", 0.03),
  capture: () => { tone(520, 0.06); setTimeout(() => tone(780, 0.09), 60); buzz(20); },
  deny: () => { tone(180, 0.12, "sawtooth", 0.04); buzz([30, 40, 30]); },
  spawn: () => { [440, 554, 659, 880].forEach((f, i) => setTimeout(() => tone(f, 0.1, "triangle", 0.06), i * 70)); buzz(40); },
  ping: () => { tone(988, 0.08, "sine", 0.07); setTimeout(() => tone(1318, 0.12, "sine", 0.07), 90); buzz([20, 30, 20]); },
  gong: () => tone(220, 0.8, "sine", 0.12, 0.5),
  fanfare: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.18, "triangle", 0.08), i * 120)),
};
