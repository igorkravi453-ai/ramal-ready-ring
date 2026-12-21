import { describe, expect, it, vi } from "vitest";
import { transitionQueueDnd } from "@/lib/queue-dnd";

describe("DND nativo sem códigos extras de fila", () => {
  it("ativa somente *78, sem pausar a fila ou enviar toggle", async () => {
    const send = vi.fn(async (_code: string) => {});
    await transitionQueueDnd(true, send);
    expect(send.mock.calls.map(([code]) => code)).toEqual(["*78"]);
  });
  it("remove somente DND com *79; repetir não alterna a pausa da fila", async () => {
    const send = vi.fn(async (_code: string) => {});
    await transitionQueueDnd(false, send);
    await transitionQueueDnd(false, send);
    expect(send.mock.calls.map(([code]) => code)).toEqual(["*79", "*79"]);
  });
  it.each([true, false])("propaga recusa ou timeout sem tentar código alternativo (DND=%s)", async (next) => {
    const send = vi.fn(async () => { throw new Error("timeout"); });
    await expect(transitionQueueDnd(next, send)).rejects.toThrow("permanece bloqueado");
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("identifica *79 no aviso quando o retorno do DND é recusado", async () => {
    const send = vi.fn(async () => { throw new Error("recusado"); });
    await expect(transitionQueueDnd(false, send)).rejects.toThrow("*79");
    expect(send).toHaveBeenCalledExactlyOnceWith("*79");
  });
});
