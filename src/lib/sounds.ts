let ctx: AudioContext | null = null;
function ac() { if (typeof window === "undefined") return null; ctx ??= new AudioContext(); if (ctx.state === "suspended") ctx.resume(); return ctx; }
function tone(freqs: number[], start: number, dur: number, vol = 0.15) {
  const c = ac(); if (!c) return;
  const g = c.createGain(); g.connect(c.destination);
  const t = c.currentTime + start;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.setValueAtTime(vol, t + dur - 0.02); g.gain.linearRampToValueAtTime(0, t + dur);
  for (const f of freqs) { const o = c.createOscillator(); o.frequency.value = f; o.connect(g); o.start(t); o.stop(t + dur); }
}
const DTMF: Record<string, [number, number]> = { "1": [697, 1209], "2": [697, 1336], "3": [697, 1477], "4": [770, 1209], "5": [770, 1336], "6": [770, 1477], "7": [852, 1209], "8": [852, 1336], "9": [852, 1477], "*": [941, 1209], "0": [941, 1336], "#": [941, 1477] };
export function keyTone(k: string, volume = 100) { const f = DTMF[k]; if (f) tone(f, 0, 0.09, 0.08 * volume / 100); }
/** Aviso de chamada entrando: dois bipes curtos ascendentes. */
export function incomingAlert(volume = 100) { const v = 0.2 * volume / 100; tone([880], 0, 0.15, v); tone([1320], 0.2, 0.22, v); }
