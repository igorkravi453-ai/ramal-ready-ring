import { describe, expect, it, vi } from "vitest";
import { requiresQueuePause, transitionQueueDnd } from "@/lib/queue-dnd";

describe("DND e pausa absoluta por motivo", () => {
  it.each(["Água", "Alimentação", "Banheiro", "Descanso", "Intervalo"])("%s usa pausa e DND, depois DND e retorno", async (reason) => {
    const send = vi.fn(async (_code: string) => {});
    expect(requiresQueuePause(reason)).toBe(true);
    await transitionQueueDnd(true, send, requiresQueuePause(reason), true);
    await transitionQueueDnd(false, send, true, true);
    expect(send.mock.calls.map(([code]) => code)).toEqual(["*461", "*78", "*79", "*462"]);
  });
  it("Atendimento usa apenas DND nativo", async () => {
    const send = vi.fn(async (_code: string) => {});
    expect(requiresQueuePause("Atendimento")).toBe(false);
    await transitionQueueDnd(true, send);
    await transitionQueueDnd(false, send);
    expect(send.mock.calls.map(([code]) => code)).toEqual(["*78", "*79"]);
  });
  it("não envia comandos de fila sem confirmação da configuração", async () => {
    const send = vi.fn(async (_code: string) => {});
    await expect(transitionQueueDnd(true, send, true, false)).rejects.toThrow("sem alternância");
    expect(send.mock.calls.map(([code]) => code)).toEqual(["*78"]);
    send.mockClear();
    await expect(transitionQueueDnd(false, send, true, false)).rejects.toThrow("permanece bloqueado");
    expect(send).not.toHaveBeenCalled();
  });
  it.each(["*461", "*78", "*79", "*462"])("interrompe no código recusado %s e permite retry absoluto", async (failed) => {
    const send = vi.fn(async (code: string) => { if (code === failed) throw new Error("timeout"); });
    const next = failed === "*461" || failed === "*78";
    await expect(transitionQueueDnd(next, send, true, true)).rejects.toThrow(failed);
    expect(send.mock.calls.map(([code]) => code)).toEqual(next ? (failed === "*461" ? ["*461"] : ["*461", "*78"]) : (failed === "*79" ? ["*79"] : ["*79", "*462"]));
    send.mockImplementation(async () => {});
    await transitionQueueDnd(next, send, true, true);
    expect(send.mock.calls.slice(-2).map(([code]) => code)).toEqual(next ? ["*461", "*78"] : ["*79", "*462"]);
  });
});
