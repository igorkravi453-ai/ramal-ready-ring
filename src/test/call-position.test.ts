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

  it("mantém o telefone de 300px no canto direito e abre somente à esquerda", () => {
    const owner = { x: 1620, y: 200, width: 300, height: 600 };
    expect(computeAttachedPanelRect(owner, 1, monitor))
      .toEqual({ x: 1392, y: 200, width: 228, height: 400 });
    expect(owner).toEqual({ x: 1620, y: 200, width: 300, height: 600 });
  });

  it("não sobrepõe o telefone nem troca de lado quando falta espaço à esquerda", () => {
    expect(computeAttachedPanelRect({ x: 50, y: 200, width: 300, height: 600 }, 1, monitor)).toBeNull();
  });

  it("respeita a escala 150% e a altura compacta da janela flutuante", () => {
    expect(computeAttachedPanelRect({ x: 1410, y: 650, width: 510, height: 353 }, 1.5, monitor))
      .toEqual({ x: 1068, y: 650, width: 342, height: 353 });
  });

  it("respeita a área útil do monitor à esquerda e a barra de tarefas", () => {
    expect(computeAttachedPanelRect({ x: -300, y: 900, width: 300, height: 235 }, 1, { x: -1920, y: 0, width: 1920, height: 1040 }))
      .toEqual({ x: -528, y: 805, width: 228, height: 235 });
  });
});