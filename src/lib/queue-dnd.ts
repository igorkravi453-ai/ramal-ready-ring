import { DND_OFF_CODE, DND_ON_CODE } from "@/lib/softphone";

// Contrato do Softphone: configurar no Issabel como ações absolutas, nunca toggle.
export const QUEUE_PAUSE_CODE = "*461";
export const QUEUE_RESUME_CODE = "*462";
export async function transitionQueueDnd(next: boolean, send: (code: string) => Promise<void>): Promise<void> {
  const codes = next ? [QUEUE_PAUSE_CODE, DND_ON_CODE] : [DND_OFF_CODE, QUEUE_RESUME_CODE];
  for (const code of codes) {
    try { await send(code); }
    catch { throw new Error(`O Issabel não confirmou ${code}. O ramal permanece bloqueado no Softphone; confirme os códigos de pausa/retorno da fila e tente novamente.`); }
  }
}
