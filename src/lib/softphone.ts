/** PIN padrão de fábrica: protege as configurações e o desligamento do atendimento automático. */
export const DEFAULT_PIN = "1234";
export const DND_ON_CODE = "*78";
export const DND_OFF_CODE = "*79";
/** Liberação de emergência das portas (faciais cadastrados). */
export const EMERGENCY_CODE = "*2";
export const DND_REASONS = ["Atendimento", "Água", "Alimentação", "Banheiro", "Descanso"] as const;
export function checkPin(pin: string, saved: string = DEFAULT_PIN) {
  return pin.length > 0 && pin === saved;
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

/** Valida a troca do PIN do app (nunca altera a senha do ramal no Issabel). */
export function pinChangeError(saved: string, current: string, next: string, confirmation: string): string | null {
  if (!current && !next && !confirmation) return null;
  if (current !== saved) return "O PIN atual está incorreto";
  if (!/^\d{4,8}$/.test(next)) return "O novo PIN deve ter de 4 a 8 números";
  if (next !== confirmation) return "Os novos PINs não coincidem";
  return null;
}

export type Light = "green" | "yellow" | "red";
/** Semáforo de atendimento: até `green` operadores em ligação = verde, até `yellow` = amarelo, acima = vermelho. */
export function trafficLight(busy: number, green = 5, yellow = 10): Light {
  if (busy <= green) return "green";
  return busy <= yellow ? "yellow" : "red";
}

/** Duração em mm:ss (ou h:mm:ss a partir de 1 hora). */
export function formatDuration(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

export const HISTORY_LIMIT = 50;
export type HistoryEntry = {
  id: string;
  callId: string;
  peer: string;
  direction: "incoming" | "outgoing";
  startedAt: number;
  connectedAt: number | null;
  endedAt: number | null;
};
export function addHistory(list: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  return [entry, ...list.filter((item) => item.callId !== entry.callId)].slice(0, HISTORY_LIMIT);
}
export function connectHistory(list: HistoryEntry[], callId: string, connectedAt: number): HistoryEntry[] {
  return list.map((item) => item.callId === callId && item.connectedAt === null ? { ...item, connectedAt } : item);
}
export function finishHistory(list: HistoryEntry[], callId: string, endedAt: number): HistoryEntry[] {
  return list.map((item) => item.callId === callId && item.endedAt === null ? { ...item, endedAt } : item);
}
/** Chamada recebida pode trazer "Nome (2102)"; a rediscagem usa somente o destino SIP. */
export function historyNumber(peer: string): string {
  const match = peer.match(/\(([^)]+)\)\s*$/);
  return (match?.[1] || peer).replace(/[^0-9*#+]/g, "").slice(0, 32);
}

export const TELEMETRY_PORT = 50610;
export const TELEMETRY_TTL_MS = 20_000;
export type TelemetryPresence = { ext: string; name: string; state: Presence; reason: string; since: number; receivedAt: number; aa?: boolean };
export function freshTelemetry(item: TelemetryPresence | undefined, now: number): item is TelemetryPresence {
  return !!item && now - item.receivedAt >= 0 && now - item.receivedAt < TELEMETRY_TTL_MS;
}

/** Gestão Central (servidor HTTP local em outro .exe). */
export const CENTRAL_PORT = 8088;
export function centralBase(text: string): string | null {
  const t = text.trim().split(/[\s,;]+/)[0] ?? "";
  if (!t) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `http://${t}`);
    if (!u.hostname) return null;
    if (!u.port) u.port = String(CENTRAL_PORT);
    return `${u.protocol}//${u.hostname}:${u.port}`;
  } catch { return null; }
}
/** Converte a lista da Central; a idade vem do relógio da Central, evitando diferença de horário entre PCs. */
export function fromCentral(list: unknown, now: number): Record<string, TelemetryPresence> {
  const out: Record<string, TelemetryPresence> = {};
  if (!Array.isArray(list)) return out;
  const states: Presence[] = ["unknown", "offline", "idle", "ringing", "busy", "dnd"];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    const ext = typeof o["ext"] === "string" ? o["ext"] : "";
    const state = o["state"] as Presence;
    if (!ext || !states.includes(state)) continue;
    const age = typeof o["ageMs"] === "number" ? o["ageMs"] : 0;
    out[ext] = {
      ext, name: typeof o["name"] === "string" ? o["name"] : "", state,
      reason: state === "dnd" && typeof o["reason"] === "string" ? o["reason"] : "",
      since: typeof o["since"] === "number" ? o["since"] : 0, receivedAt: now - age,
      aa: typeof o["aa"] === "boolean" ? o["aa"] : true,
    };
  }
  return out;
}
