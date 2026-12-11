import { describe, expect, it } from "vitest";
import { audioLevelFromBytes, audioLevelTone, normalizeAudioLevel, smoothAudioLevel } from "@/lib/audio-level";

describe("medidores de áudio do painel principal", () => {
  it("permanece em zero no silêncio e reage à voz", () => {
    expect(audioLevelFromBytes(new Uint8Array(128).fill(128))).toBe(0);
    expect(audioLevelFromBytes(new Uint8Array([128, 192, 128, 192]))).toBeCloseTo(0.8838834764);
  });

  it("limita picos sem ultrapassar a barra", () => {
    expect(normalizeAudioLevel(0.4)).toBe(1);
    expect(normalizeAudioLevel(-1)).toBe(0);
    expect(normalizeAudioLevel(Number.NaN)).toBe(0);
  });

  it("usa verde no nível normal, amarelo no alto e vermelho perto do pico", () => {
    expect(audioLevelTone(0.64)).toBe("success");
    expect(audioLevelTone(0.65)).toBe("warning");
    expect(audioLevelTone(0.85)).toBe("destructive");
  });

  it("sobe rapidamente e desce suavemente entre as sílabas", () => {
    expect(smoothAudioLevel(0, 0.5)).toBeCloseTo(0.4);
    expect(smoothAudioLevel(0.4, 0)).toBeCloseTo(0.32);
  });
});
