import { describe, expect, it } from "vitest";
import { clampCallPosition, computeAttachedPanelRect, parseCallPosition, readCallPosition, saveCallPosition, WEB_CALL_POSITION_KEY } from "@/lib/call-position";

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

describe("painel fixo à esquerda sem alterar o telefone", () => {
  const monitor = { x: 0, y: 0, width: 1920, height: 1080 };

  it("mantém o telefone no canto direito e abre compacto centralizado à esquerda", () => {
    const owner = { x: 1620, y: 200, width: 300, height: 600 };
    expect(computeAttachedPanelRect(owner, 1, monitor, 120))
      .toEqual({ x: 1396, y: 440, width: 224, height: 120 });
    expect(owner).toEqual({ x: 1620, y: 200, width: 300, height: 600 });
  });

  it("mantém o painel visível encostado na borda esquerda em vez de sumir quando falta espaço", () => {
    expect(computeAttachedPanelRect({ x: 50, y: 200, width: 300, height: 600 }, 1, monitor, 200))
      .toEqual({ x: 0, y: 400, width: 224, height: 200 });
  });

  it("respeita a escala 150% e limita a altura ao tamanho do dono", () => {
    expect(computeAttachedPanelRect({ x: 1410, y: 650, width: 510, height: 353 }, 1.5, monitor, 260))
      .toEqual({ x: 1074, y: 650, width: 336, height: 353 });
  });

  it("respeita a área útil do monitor à esquerda e a barra de tarefas", () => {
    expect(computeAttachedPanelRect({ x: -300, y: 900, width: 300, height: 235 }, 1, { x: -1920, y: 0, width: 1920, height: 1040 }, 200))
      .toEqual({ x: -524, y: 840, width: 224, height: 200 });
  });
});