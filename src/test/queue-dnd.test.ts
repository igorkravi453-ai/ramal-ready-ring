import { describe, expect, it, vi } from "vitest";
import { transitionQueueDnd } from "@/lib/queue-dnd";

describe("DND e Least Recent com ações absolutas", () => {
  it("pausa a fila antes de ativar DND; nunca usa o toggle *46", async () => {
    const send = vi.fn(async (_code: string) => {});
    await transitionQueueDnd(true, send);
    expect(send.mock.calls.map(([code]) => code)).toEqual(["*461", "*78"]);
  });
  it("remove DND antes de despausar; repetir mantém as mesmas ações", async () => {
    const send = vi.fn(async (_code: string) => {});
    await transitionQueueDnd(false, send);
    await transitionQueueDnd(false, send);
    expect(send.mock.calls.map(([code]) => code)).toEqual(["*79", "*462", "*79", "*462"]);
  });
  it.each([true, false])("não executa a segunda ação após recusa ou timeout (DND=%s)", async (next) => {
    const send = vi.fn(async () => { throw new Error("timeout"); });
    await expect(transitionQueueDnd(next, send)).rejects.toThrow("permanece bloqueado");
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("retorno parcial continua falhando até a confirmação da despausa", async () => {
    const send = vi.fn(async (code: string) => { if (code === "*462") throw new Error("recusado"); });
    await expect(transitionQueueDnd(false, send)).rejects.toThrow("*462");
  });
});
