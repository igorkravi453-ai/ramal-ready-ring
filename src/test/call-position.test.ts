import { describe, expect, it } from "vitest";
import { clampCallPosition, parseCallPosition, readCallPosition, saveCallPosition, WEB_CALL_POSITION_KEY } from "@/lib/call-position";

describe("posição da janela de chamadas", () => {
  it("reabre na última posição salva", () => {
    saveCallPosition(WEB_CALL_POSITION_KEY, { x: 420, y: 360 });
    expect(readCallPosition(WEB_CALL_POSITION_KEY)).toEqual({ x: 420, y: 360 });
  });
  it("traz a janela de um monitor desconectado para dentro da tela", () => {
    expect(clampCallPosition({ x: 2500, y: 1300 }, { x: 0, y: 0, width: 1920, height: 1080 }, { width: 340, height: 235 })).toEqual({ x: 1580, y: 845 });
  });
  it("preserva posições válidas em um monitor à esquerda", () => {
    expect(clampCallPosition({ x: -1200, y: 200 }, { x: -1920, y: 0, width: 1920, height: 1080 }, { width: 340, height: 235 })).toEqual({ x: -1200, y: 200 });
  });
  it("ignora coordenadas corrompidas", () => {
    expect(parseCallPosition('{"x":"abc","y":20}')).toBeNull();
    expect(parseCallPosition("invalid")).toBeNull();
  });
});