import { DND_OFF_CODE, DND_ON_CODE } from "@/lib/softphone";

// Pausa e retorno confirmados pelo responsável na central utilizada pela equipe.
export const QUEUE_PAUSE_CODE = "*461";
export const QUEUE_RESUME_CODE = "*462";
export function requiresQueuePause(reason: string): boolean {
  return ["água", "alimentação", "banheiro", "descanso", "intervalo"].includes(reason.trim().toLowerCase());
}
export async function transitionQueueDnd(next: boolean, send: (code: string) => Promise<void>, queueRequired = false): Promise<void> {
  const dndCode = next ? DND_ON_CODE : DND_OFF_CODE;
  const codes = queueRequired ? (next ? [QUEUE_PAUSE_CODE, dndCode] : [dndCode, QUEUE_RESUME_CODE]) : [dndCode];
  for (const code of codes) {
    try { await send(code); }
    catch { throw new Error(`O Issabel não confirmou ${code}. O ramal permanece bloqueado no Softphone; verifique DND e pausa da fila e tente novamente.`); }
  }
}
