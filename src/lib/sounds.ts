import type { RingKind } from "@/lib/softphone";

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
export function incomingAlert(volume = 100, kind: RingKind = "external") {
  const v = 0.2 * volume / 100;
  if (kind === "internal") {
    // Toque interno suave e curto (ramal de colega ou supervisão).
    tone([660], 0, 0.1, v * 0.85);
    tone([880], 0.13, 0.14, v * 0.85);
    return;
  }
  // Toque externo/condomínio mais nítido com 3 notas ascendentes.
  tone([880], 0, 0.14, v);
  tone([1175], 0.17, 0.14, v);
  tone([1320], 0.34, 0.22, v);
}
/** Traditional double ring, with cancellable oscillators and no downloaded media. */
export function startTraditionalRing(volume = 100): () => void {
  if (volume <= 0) return () => {};
  const c = ac();
  if (!c) return () => {};
  const nodes = new Set<OscillatorNode>();
  const gains = new Set<GainNode>();
  const pulse = (delay: number) => {
    const gain = c.createGain();
    gains.add(gain);
    gain.connect(c.destination);
    const start = c.currentTime + delay;
    const level = 0.07 * Math.min(100, volume) / 100;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + 0.02);
    gain.gain.setValueAtTime(level, start + 0.38);
    gain.gain.linearRampToValueAtTime(0, start + 0.42);
    let remaining = 2;
    for (const freq of [440, 480]) {
      const oscillator = c.createOscillator();
      nodes.add(oscillator);
      oscillator.frequency.value = freq;
      oscillator.connect(gain);
      oscillator.onended = () => {
        nodes.delete(oscillator);
        oscillator.disconnect();
        if (--remaining === 0) { gains.delete(gain); gain.disconnect(); }
      };
      oscillator.start(start);
      oscillator.stop(start + 0.42);
    }
  };
  const ring = () => { pulse(0); pulse(0.65); };
  ring();
  const timer = setInterval(ring, 3000);
  return () => {
    clearInterval(timer);
    for (const gain of gains) gain.disconnect();
    for (const oscillator of nodes) { try { oscillator.stop(); } catch {} }
    gains.clear();
    nodes.clear();
  };
}
/** Sinal curto de ocupado / recusa do Issabel (3 pulsos de 425 Hz). */
export function busyAlert(volume = 100) {
  const v = 0.16 * volume / 100;
  tone([425], 0, 0.15, v);
  tone([425], 0.24, 0.15, v);
  tone([425], 0.48, 0.18, v);
}
/** Cutucada do supervisor: três pulsos rápidos para chamar atenção. */
export function nudgeAlert(volume = 100) {
  const v = 0.22 * volume / 100;
  tone([988], 0, 0.11, v);
  tone([1318], 0.14, 0.11, v);
  tone([988, 1318], 0.28, 0.18, v);
}
/** Mensagem rápida do supervisor: dois tons suaves. */
export function messageAlert(volume = 100) {
  const v = 0.16 * volume / 100;
  tone([660], 0, 0.12, v);
  tone([880], 0.14, 0.16, v);
}
/** Reação rápida do supervisor: toque curto e discreto. */
export function reactionAlert(volume = 100) {
  tone([1046], 0, 0.09, 0.12 * volume / 100);
}
/** Pedido de apoio urgente (SOS da ligação): dois pulsos duplos agudos para chamar atenção da supervisão. */
export function sosAlert(volume = 100) {
  const v = 0.24 * volume / 100;
  tone([1175, 1568], 0, 0.14, v);
  tone([1397, 1760], 0.17, 0.16, v);
  tone([1175, 1568], 0.38, 0.14, v);
  tone([1397, 1760], 0.55, 0.22, v);
}
