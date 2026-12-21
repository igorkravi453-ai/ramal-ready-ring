import { DND_OFF_CODE, DND_ON_CODE } from "@/lib/softphone";

// Somente DND nativo: não confirma nem altera a pausa da fila.
export async function transitionQueueDnd(next: boolean, send: (code: string) => Promise<void>): Promise<void> {
  const code = next ? DND_ON_CODE : DND_OFF_CODE;
  try { await send(code); }
  catch { throw new Error(`O Issabel não confirmou ${code}. O ramal permanece bloqueado no Softphone; verifique o DND no Issabel e tente novamente.`); }
}
