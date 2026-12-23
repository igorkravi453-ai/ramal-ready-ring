import { describe, expect, it, vi } from "vitest";
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
import { createShiftTransfer, claimShiftTransfer } from "@/lib/shift-recovery";
describe("troca de estação", () => {
  it("gera código válido de quatro dígitos", async () => {
    rpc.mockResolvedValue({ data: "7462", error: null });
    await expect(createShiftTransfer("source")).resolves.toBe("7462");
    expect(rpc).toHaveBeenCalledWith("create_shift_transfer", { p_token: "source" });
  });
  it("importa o total usando código, mesmo nome e nova estação", async () => {
    rpc.mockResolvedValue({ data: 27, error: null });
    await expect(claimShiftTransfer("7462", "Igor", "2101", "new-token")).resolves.toBe(27);
    expect(rpc).toHaveBeenCalledWith("claim_shift_transfer", { p_code: "7462", p_name: "Igor", p_ext: "2101", p_token: "new-token" });
  });
  it.each([null, -1, 1.5, 10001])("não inicia importação com resposta inválida %s", async (data) => {
    rpc.mockResolvedValue({ data, error: null });
    await expect(claimShiftTransfer("7462", "Igor", "2101", "new-token")).rejects.toThrow("Código inválido");
  });
});

import { withShiftDeadline } from "@/lib/shift-recovery";
it("devolve controle após conexão lenta sem tratar o salvamento como concluído", async () => {
  vi.useFakeTimers();
  try {
    const pending = withShiftDeadline(new Promise<never>(() => {}));
    const check = expect(pending).rejects.toThrow("O Softphone permanece aberto");
    await vi.advanceTimersByTimeAsync(12000);
    await check;
  } finally { vi.useRealTimers(); }
});
