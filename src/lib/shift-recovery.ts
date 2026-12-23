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
  const { data, error } = await withShiftDeadline(supabase.rpc("save_shift_recovery", {
    p_token: token, p_ext: ext, p_name: name, p_count: count, p_end: end,
  }));
  if (error || data !== true) throw new Error("Não foi possível salvar os atendimentos na nuvem. Mantenha o Softphone aberto e tente novamente.");
}

export async function createShiftTransfer(token: string): Promise<string> {
  const { data, error } = await supabase.rpc("create_shift_transfer", { p_token: token });
  if (error || typeof data !== "string" || !/^\d{4}$/.test(data)) throw new Error("Não foi possível gerar o código. Mantenha esta estação aberta e tente novamente.");
  return data;
}
export async function claimShiftTransfer(code: string, name: string, ext: string, token: string): Promise<number> {
  const { data, error } = await supabase.rpc("claim_shift_transfer", { p_code: code, p_name: name, p_ext: ext, p_token: token });
  const count = validRecoveredCount(data);
  if (error || count === null) throw new Error("Código inválido, expirado ou já usado. Informe o mesmo nome da estação anterior. Limite: 5 tentativas por hora.");
  return count;
}

/** A slow cloud connection must return control without discarding saved data. */
export async function withShiftDeadline<T>(operation: PromiseLike<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([Promise.resolve(operation), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("A conexão demorou demais. O Softphone permanece aberto; confira a conexão e tente novamente.")), 12000);
    })]);
  } finally { clearTimeout(timer); }
}
