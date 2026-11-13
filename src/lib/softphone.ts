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
export function parsePresence(body: string): Presence {
  const b = (body || "").toLowerCase();
  if (!b.trim()) return "unknown";
  if (b.includes("dnd") || b.includes("do not disturb") || b.includes("não perturbe")) return "dnd";
  if (b.includes("dialog-info")) {
    const states = [...b.matchAll(/<state[^>]*>\s*([a-z]+)\s*<\/state>/g)].map((m) => m[1]);
    if (states.includes("early") || states.includes("proceeding") || states.includes("trying")) return "ringing";
    if (states.includes("confirmed")) {
      // Asterisk reports a busy device with no real dialog (no participants) when DND is on.
      const hasParticipants = b.includes("<local") || b.includes("<remote") || b.includes("direction=");
      return hasParticipants ? "busy" : "dnd";
    }
    return "idle";
  }
  if (b.includes("<basic>closed</basic>")) return b.includes("on the phone") ? "busy" : "offline";
  if (b.includes("on the phone")) return "busy";
  if (b.includes("ringing")) return "ringing";
  if (b.includes("<basic>open</basic>")) return "idle";
  return "unknown";
}

/** Duração em mm:ss (ou h:mm:ss a partir de 1 hora). */
export function formatDuration(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}
