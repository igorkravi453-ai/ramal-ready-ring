import { supabase } from "@/integrations/supabase/client";

export function validRecoveredCount(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10000 ? value : null;
}
export async function recoverShiftCount(token: string, ext: string, name: string): Promise<number | null> {
  const { data, error } = await supabase.rpc("recover_shift_count", { p_token: token, p_ext: ext, p_name: name });
  if (error) throw new Error("Não foi possível consultar o plantão salvo. Tente novamente sem iniciar outro plantão.");
  return validRecoveredCount(data);
}
export async function saveShiftCount(token: string, ext: string, name: string, count: number, end = false): Promise<void> {
  const { data, error } = await supabase.rpc("save_shift_recovery", {
    p_token: token, p_ext: ext, p_name: name, p_count: count, p_end: end,
  });
  if (error || data !== true) throw new Error("Não foi possível salvar os atendimentos na nuvem. Mantenha o Softphone aberto e tente novamente.");
}
