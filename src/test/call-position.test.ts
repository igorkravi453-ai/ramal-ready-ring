import { describe, expect, it } from "vitest";
import { clampCallPosition, computeDrawerWindowRect, parseCallPosition, readCallPosition, saveCallPosition, WEB_CALL_POSITION_KEY } from "@/lib/call-position";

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

describe("expansão lateral de gavetas na janela nativa", () => {
  const monitor = { x: 0, y: 0, width: 1920, height: 1080 };

  it("expande o ranking para a esquerda mantendo o telefone fixo no mesmo lugar", () => {
    expect(computeDrawerWindowRect({ x: 800, y: 200, width: 300, height: 600 }, 216, 0, monitor))
      .toEqual({ x: 584, y: 200, width: 516, height: 600 });
  });

  it("impede o ranking de sair para fora da borda esquerda do monitor", () => {
    expect(computeDrawerWindowRect({ x: 50, y: 200, width: 300, height: 600 }, 216, 0, monitor))
      .toEqual({ x: 0, y: 200, width: 516, height: 600 });
  });

  it("expande o mural para a direita e recua se encostar na borda direita do monitor", () => {
    expect(computeDrawerWindowRect({ x: 1620, y: 200, width: 300, height: 600 }, 0, 228, monitor))
      .toEqual({ x: 1392, y: 200, width: 528, height: 600 });
  });

  it("restaura exatamente a posição e largura originais ao recolher", () => {
    expect(computeDrawerWindowRect({ x: 800, y: 200, width: 300, height: 600 }, 0, 0, monitor))
      .toEqual({ x: 800, y: 200, width: 300, height: 600 });
  });
});