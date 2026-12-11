export type AudioLevels = { speaker: number; mic: number };
export type AudioLevelTone = "success" | "warning" | "destructive";

/** Converte RMS de áudio para uma escala visível sem amplificar o som da chamada. */
export function normalizeAudioLevel(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) return 0;
  return Math.min(1, rms * 2.5);
}

export function audioLevelFromBytes(data: Uint8Array): number {
  if (data.length === 0) return 0;
  let sum = 0;
  for (const value of data) {
    const sample = (value - 128) / 128;
    sum += sample * sample;
  }
  return normalizeAudioLevel(Math.sqrt(sum / data.length));
}

/** Ataque rápido para acompanhar a voz e queda suave para não piscar entre sílabas. */
export function smoothAudioLevel(previous: number, next: number): number {
  const current = Math.max(0, Math.min(1, next));
  return next > previous ? previous * 0.2 + current * 0.8 : previous * 0.8 + current * 0.2;
}

export function audioLevelTone(level: number): AudioLevelTone {
  if (level >= 0.85) return "destructive";
  if (level >= 0.65) return "warning";
  return "success";
}
