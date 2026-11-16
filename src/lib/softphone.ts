import { z } from "zod";

export const AUTO_ANSWER_PIN = "1234";
export const DND_ON_CODE = "*78";
export const DND_OFF_CODE = "*79";
export function canDisableAutoAnswer(pin: string) {
  return pin === AUTO_ANSWER_PIN;
}
export const SUPERVISOR_PIN = "1234";
export function canEnableSupervisor(pin: string) {
  return pin === SUPERVISOR_PIN;
}

export type Presence = "unknown" | "offline" | "idle" | "ringing" | "busy" | "dnd";

/** Parse a SIP NOTIFY body (dialog-info+xml or pidf+xml) from Issabel/Asterisk. */
export function parsePresence(body: string, previous: Presence = "unknown"): Presence {
  const b = (body || "").toLowerCase();
  if (!b.trim()) return "unknown";
  if (b.includes("dnd") || b.includes("do not disturb") || b.includes("não perturbe")) return "dnd";
  if (b.includes("dialog-info")) {
    if (/<dialog-info[^>]*\bstate=["']terminated["']/.test(b)) return "offline";
    const states = [...b.matchAll(/<state[^>]*>\s*([a-z]+)\s*<\/state>/g)].map((m) => m[1]);
    if (states.includes("early") || states.includes("proceeding") || states.includes("trying")) return "ringing";
    if (states.includes("confirmed")) {
      // Uma chamada que tocou antes de confirmar é ocupação real, mesmo sem participantes no XML.
      const hasParticipants = b.includes("<local") || b.includes("<remote") || b.includes("direction=");
      return hasParticipants || previous === "ringing" || previous === "busy" ? "busy" : "dnd";
    }
    return "idle";
  }
  if (b.includes("<basic>closed</basic>")) return b.includes("on the phone") ? "busy" : "offline";
  if (b.includes("on the phone")) return "busy";
  if (b.includes("ringing")) return "ringing";
  if (b.includes("<basic>open</basic>")) return "idle";
  return "unknown";
}

/** Evita que eventos atrasados da chamada *78 apaguem o DND recém-ativado. */
export const DND_NOTIFY_GRACE_MS = 15_000;
export function settlePresence(current: Presence, incoming: Presence, dndElapsedMs: number): Presence {
  if (current === "dnd" && (incoming === "unknown" || (incoming === "idle" && dndElapsedMs < DND_NOTIFY_GRACE_MS))) return "dnd";
  return incoming;
}

const passwordSchema = z.object({
  current: z.string().min(1, "Informe a senha atual").max(128),
  next: z.string().min(1, "Informe a nova senha").max(128, "A nova senha deve ter até 128 caracteres"),
  confirmation: z.string().min(1, "Repita a nova senha").max(128),
}).refine((v) => v.next === v.confirmation, { message: "As novas senhas não coincidem" });

/** Valida a troca local da credencial SIP; a senha correspondente já deve existir no Issabel. */
export function passwordChangeError(savedPassword: string, current: string, next: string, confirmation: string): string | null {
  if (!current && !next && !confirmation) return null;
  if (current !== savedPassword) return "A senha atual está incorreta";
  const parsed = passwordSchema.safeParse({ current, next, confirmation });
  return parsed.success ? null : parsed.error.issues[0]?.message || "Revise as senhas";
}

/** Duração em mm:ss (ou h:mm:ss a partir de 1 hora). */
export function formatDuration(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}
