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

/** Auditoria ao vivo via Lovable Cloud (HTTPS / Realtime). */
export const APP_VERSION = "0.4.0";
export const CLOUD_HEARTBEAT_MS = 20_000;
export const CLOUD_TTL_MS = 50_000;
const PRESENCE_STATES: readonly Presence[] = ["unknown", "offline", "idle", "ringing", "busy", "dnd"];

export type CloudPresence = {
  ext: string;
  name: string;
  state: Presence;
  reason: string;
  aa: boolean;
  activeCalls: number;
  since: number;
  receivedAt: number;
};

export function freshCloud(item: CloudPresence | undefined, now: number): boolean {
  return !!item && now - item.receivedAt >= 0 && now - item.receivedAt < CLOUD_TTL_MS;
}

/** Converte linhas do RPC list_operator_presence; usa idades calculadas no servidor para evitar diferença de relógio entre PCs. */
export function cloudFromRpc(rows: unknown, now: number): Record<string, CloudPresence> {
  const out: Record<string, CloudPresence> = {};
  if (!Array.isArray(rows)) return out;
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    const ext = typeof o["ext"] === "string" ? o["ext"].trim() : "";
    const state = o["state"] as Presence;
    if (!ext || !PRESENCE_STATES.includes(state)) continue;
    const ageMs = typeof o["age_ms"] === "number" && Number.isFinite(o["age_ms"]) ? Math.max(0, o["age_ms"]) : 0;
    const stateAgeMs = typeof o["state_age_ms"] === "number" && Number.isFinite(o["state_age_ms"]) ? Math.max(0, o["state_age_ms"]) : 0;
    const stale = ageMs >= CLOUD_TTL_MS;
    const resolvedState: Presence = stale ? "offline" : state;
    out[ext] = {
      ext,
      name: typeof o["operator_name"] === "string" ? o["operator_name"] : "",
      state: resolvedState,
      reason: resolvedState === "dnd" && typeof o["dnd_reason"] === "string" ? o["dnd_reason"] : "",
      aa: typeof o["aa_enabled"] === "boolean" ? o["aa_enabled"] : true,
      activeCalls: resolvedState === "busy" && typeof o["active_calls"] === "number" ? o["active_calls"] : 0,
      since: now - stateAgeMs,
      receivedAt: now - ageMs,
    };
  }
  return out;
}

/** Converte um evento Realtime (INSERT/UPDATE) em presença local sem depender do relógio do computador. */
export function cloudFromRealtime(row: unknown, now: number): CloudPresence | null {
  if (!row || typeof row !== "object") return null;
  const o = row as Record<string, unknown>;
  const ext = typeof o["ext"] === "string" ? o["ext"].trim() : "";
  const state = o["state"] as Presence;
  if (!ext || !PRESENCE_STATES.includes(state)) return null;
  const updatedMs = typeof o["updated_at"] === "string" ? Date.parse(o["updated_at"]) : NaN;
  const sinceMs = typeof o["state_since"] === "string" ? Date.parse(o["state_since"]) : NaN;
  const stateAgeMs = Number.isFinite(updatedMs) && Number.isFinite(sinceMs) ? Math.max(0, updatedMs - sinceMs) : 0;
  return {
    ext,
    name: typeof o["operator_name"] === "string" ? o["operator_name"] : "",
    state,
    reason: state === "dnd" && typeof o["dnd_reason"] === "string" ? o["dnd_reason"] : "",
    aa: typeof o["aa_enabled"] === "boolean" ? o["aa_enabled"] : true,
    activeCalls: state === "busy" && typeof o["active_calls"] === "number" ? o["active_calls"] : 0,
    since: now - stateAgeMs,
    receivedAt: now,
  };
}

export type AuditContact = { id: string; name: string; ext: string; blf: boolean; auto?: boolean };

/** Une os contatos salvos pelo supervisor com todas as estações ativas na nuvem (zero cadastro manual). */
export function mergeContactsWithCloud(contacts: AuditContact[], cloud: Record<string, CloudPresence>, now: number): AuditContact[] {
  const seen = new Set(contacts.map((c) => c.ext));
  const extras: AuditContact[] = [];
  for (const item of Object.values(cloud)) {
    if (seen.has(item.ext) || !freshCloud(item, now)) continue;
    seen.add(item.ext);
    extras.push({ id: `cloud-${item.ext}`, name: item.name || item.ext, ext: item.ext, blf: true, auto: true });
  }
  extras.sort((a, b) => a.ext.localeCompare(b.ext, undefined, { numeric: true }));
  return [...contacts, ...extras];
}

export type DialKeyCommand =
  | { action: "digit"; value: string }
  | { action: "backspace" }
  | { action: "clear" }
  | { action: "call" };

/** Classifica teclas físicas para discagem rápida contínua no Softphone. */
export function classifyDialKey(
  key: string,
  mods: { ctrl?: boolean; meta?: boolean; alt?: boolean } = {},
): DialKeyCommand | null {
  if (mods.ctrl || mods.meta || mods.alt) return null;
  if (/^[0-9*#+]$/.test(key)) return { action: "digit", value: key };
  if (key === "Backspace") return { action: "backspace" };
  if (key === "Escape") return { action: "clear" };
  if (key === "Enter") return { action: "call" };
  return null;
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  if (el.isContentEditable) return true;
  const tag = (el.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}
