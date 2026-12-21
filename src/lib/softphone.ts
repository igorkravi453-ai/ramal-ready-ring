/** PIN padrão de fábrica: protege as configurações e o desligamento do atendimento automático. */
export const DEFAULT_PIN = "1234";
export const DND_ON_CODE = "*78";
export const DND_OFF_CODE = "*79";
/** Liberação de emergência das portas (faciais cadastrados). */
export const EMERGENCY_CODE = "*2";
/** Código de serviço Issabel/Asterisk: escuta geral ChanSpy (tecla * avança chamadas). */
export const SPY_LISTEN_CODE = "555";
/** Escuta geral: o Issabel escolhe a chamada; * avança para a próxima. */
export function spyListenCode(): string {
  return SPY_LISTEN_CODE;
}

export type RingKind = "internal" | "external";
/** Ramais internos curtos (até 4 dígitos) tocam diferente de chamadas de condomínio/externas (5+ dígitos). */
export function classifyRingKind(peer: string): RingKind {
  const digits = historyNumber(peer).replace(/[^0-9]/g, "");
  return digits.length >= 1 && digits.length <= 4 ? "internal" : "external";
}

export type SipFailureInfo = { code?: number; label: string };
const SIP_FAILURE_LABELS: Record<number, string> = {
  403: "Ligação não permitida (Forbidden)",
  404: "Número não encontrado (Not Found)",
  408: "Tempo esgotado sem resposta (Request Timeout)",
  480: "Ramal indisponível / offline (Temporarily Unavailable)",
  484: "Número incompleto (Address Incomplete)",
  486: "Ramal ocupado (Busy Here)",
  487: "Chamada cancelada / Sem resposta (Request Terminated)",
  488: "Áudio incompatível (Not Acceptable Here)",
  503: "Serviço indisponível / Tronco cheio (Service Unavailable)",
  603: "Chamada recusada (Decline)",
};
/** Traduz códigos SIP do Issabel (ou causas WebRTC/JsSIP) para português + termo técnico do MicroSIP. */
export function formatSipFailure(rawCode?: number | string | null, rawPhrase?: string | null): SipFailureInfo | null {
  if (rawCode === "missed" || rawCode === null || rawCode === undefined) {
    const p = (rawPhrase || "").trim();
    if (!p) return null;
    const lower = p.toLowerCase();
    if (lower.includes("busy")) return { code: 486, label: SIP_FAILURE_LABELS[486]! };
    if (lower.includes("unavailable") && lower.includes("service")) return { code: 503, label: SIP_FAILURE_LABELS[503]! };
    if (lower.includes("unavailable")) return { code: 480, label: SIP_FAILURE_LABELS[480]! };
    if (lower.includes("not found")) return { code: 404, label: SIP_FAILURE_LABELS[404]! };
    if (lower.includes("forbidden") || lower.includes("rejected")) return { code: 403, label: SIP_FAILURE_LABELS[403]! };
    if (lower.includes("declin")) return { code: 603, label: SIP_FAILURE_LABELS[603]! };
    if (lower.includes("timeout")) return { code: 408, label: SIP_FAILURE_LABELS[408]! };
    if (lower.includes("cancel") || lower.includes("terminated")) return { code: 487, label: SIP_FAILURE_LABELS[487]! };
    return null;
  }
  const code = typeof rawCode === "number" ? rawCode : Number(rawCode);
  if (!Number.isFinite(code) || code < 400) return null;
  const known = SIP_FAILURE_LABELS[code];
  if (known) return { code, label: known };
  const phrase = (rawPhrase || "").trim();
  return { code, label: phrase ? `Chamada recusada (${code} ${phrase})` : `Chamada recusada (SIP ${code})` };
}

export const INTERVAL_DND_REASON = "Intervalo";
export const INTERVAL_DURATION_MS = 60 * 60_000;
export const DND_REASONS = ["Atendimento", "Água", "Alimentação", "Banheiro", "Descanso", INTERVAL_DND_REASON] as const;
/** Saídas físicas da sala contam para a regra de 1 operador fora por vez (destaque laranja). */
export const PHYSICAL_DND_REASONS = ["Banheiro", "Água", "Alimentação"] as const;
export function isPhysicalDndReason(reason: string): boolean {
  const clean = reason.trim().toLowerCase();
  return PHYSICAL_DND_REASONS.some((r) => r.toLowerCase() === clean);
}
export function isIntervalDndReason(reason: string): boolean {
  return reason.trim().toLowerCase() === INTERVAL_DND_REASON.toLowerCase();
}
/** O intervalo não termina sozinho: após 1 hora, passa a mostrar quanto tempo foi excedido. */
export function intervalStatus(since: number, now: number) {
  const elapsed = Math.max(0, now - since);
  const exceeded = elapsed > INTERVAL_DURATION_MS;
  return {
    elapsed,
    exceeded,
    remainingMs: Math.max(0, INTERVAL_DURATION_MS - elapsed),
    exceededMs: Math.max(0, elapsed - INTERVAL_DURATION_MS),
  };
}
export function formatIntervalStatus(since: number, now: number): string {
  const status = intervalStatus(since, now);
  return status.exceeded ? `Excedido +${formatDuration(status.exceededMs)}` : `Restam ${formatDuration(status.remainingMs)}`;
}
export function formatDndReasonStatus(reason: string, since: number | undefined | null, now: number): string {
  if (isIntervalDndReason(reason)) return since ? `${INTERVAL_DND_REASON} · ${formatIntervalStatus(since, now)}` : INTERVAL_DND_REASON;
  return reason;
}
/** Limites de alerta visual para ligações longas no painel da gerência. */
export const LONG_CALL_WARN_MS = 5 * 60_000;
export const LONG_CALL_CRIT_MS = 8 * 60_000;
export type CallAlertLevel = "normal" | "warn" | "critical";
export function callDurationAlert(elapsedMs: number): CallAlertLevel {
  if (elapsedMs >= LONG_CALL_CRIT_MS) return "critical";
  if (elapsedMs >= LONG_CALL_WARN_MS) return "warn";
  return "normal";
}
/** Limpa texto colado (Ctrl+V) deixando apenas caracteres discáveis. */
export function sanitizeDialPaste(raw: string): string {
  return raw.replace(/[^0-9*#+]/g, "").slice(0, 32);
}
/** Verifica se o número da chamada começa com o ID de condomínio de algum aviso ativo. */
export function matchCondoNotice<T extends { condoId: string }>(peer: string, notices: T[]): T | null {
  const num = historyNumber(peer);
  if (!num) return null;
  let best: T | null = null;
  for (const notice of notices) {
    const prefix = notice.condoId.replace(/[^0-9]/g, "");
    if (!prefix) continue;
    if (num.startsWith(prefix) && (!best || prefix.length > best.condoId.replace(/[^0-9]/g, "").length)) {
      best = notice;
    }
  }
  return best;
}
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

/** Validação de formato para troca de PIN centralizado (a conferência do atual ocorre no servidor). */
export function centralPinInputError(current: string, next: string, confirmation: string): string | null {
  if (!current) return "Informe o PIN atual";
  if (!/^\d{4,8}$/.test(next)) return "O novo PIN deve ter de 4 a 8 números";
  if (next !== confirmation) return "Os novos PINs não coincidem";
  return null;
}

/** Proteção anti-chute: 3 erros bloqueiam novas tentativas por 5 minutos. */
export const PIN_MAX_ATTEMPTS = 3;
export const PIN_LOCKOUT_MS = 5 * 60_000;
export type PinGuardState = { attempts: number; lockedUntil: number };
export function resetPinGuard(): PinGuardState { return { attempts: 0, lockedUntil: 0 }; }
export function pinLockRemainingMs(guard: PinGuardState, now: number): number {
  return guard.lockedUntil > now ? guard.lockedUntil - now : 0;
}
export function isPinLocked(guard: PinGuardState, now: number): boolean {
  return pinLockRemainingMs(guard, now) > 0;
}
export function recordPinFailure(guard: PinGuardState, now: number): PinGuardState {
  const baseAttempts = guard.lockedUntil > 0 && guard.lockedUntil <= now ? 0 : guard.attempts;
  const attempts = baseAttempts + 1;
  if (attempts >= PIN_MAX_ATTEMPTS) return { attempts, lockedUntil: now + PIN_LOCKOUT_MS };
  return { attempts, lockedUntil: 0 };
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
  failCode?: number;
  failReason?: string;
};
export function addHistory(list: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  return [entry, ...list.filter((item) => item.callId !== entry.callId)].slice(0, HISTORY_LIMIT);
}
export function connectHistory(list: HistoryEntry[], callId: string, connectedAt: number): HistoryEntry[] {
  return list.map((item) => item.callId === callId && item.connectedAt === null ? { ...item, connectedAt } : item);
}
export function finishHistory(
  list: HistoryEntry[],
  callId: string,
  endedAt: number,
  fail?: SipFailureInfo | null,
): HistoryEntry[] {
  return list.map((item) => {
    if (item.callId !== callId || item.endedAt !== null) return item;
    return {
      ...item,
      endedAt,
      ...(fail?.code !== undefined ? { failCode: fail.code } : {}),
      ...(fail?.label ? { failReason: fail.label } : {}),
    };
  });
}
/** Chamada recebida pode trazer "Nome (2102)"; a rediscagem usa somente o destino SIP. */
export function historyNumber(peer: string): string {
  const match = peer.match(/\(([^)]+)\)\s*$/);
  return (match?.[1] || peer).replace(/[^0-9*#+]/g, "").slice(0, 32);
}

/** Filtra o histórico de chamadas por número, ramal ou nome (busca da lupa). */
export function filterHistory(list: HistoryEntry[], query: string): HistoryEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  const digits = q.replace(/[^0-9*#+]/g, "");
  return list.filter((h) => {
    if (h.peer.toLowerCase().includes(q)) return true;
    return digits.length > 0 && historyNumber(h.peer).includes(digits);
  });
}

/** Códigos de serviço (*78, *79, *2) não entram no último atendimento por destino. */
export function isTrackablePeer(peer: string): boolean {
  const num = historyNumber(peer);
  if (num.length < 2) return false;
  if (num === DND_ON_CODE || num === DND_OFF_CODE || num === EMERGENCY_CODE || num.startsWith("*")) return false;
  if (num === SPY_LISTEN_CODE) return false;
  return true;
}

/** Formata tempo decorrido de forma curta para o aviso de último atendimento. */
export function formatRelativeAge(ageMs: number): string {
  const sec = Math.max(0, Math.floor(ageMs / 1000));
  if (sec < 60) return "agora";
  const min = Math.floor(sec / 60);
  if (min < 60) return `há ${min} min`;
  const hours = Math.floor(min / 60);
  const remMin = min % 60;
  if (hours < 24) return remMin > 0 ? `há ${hours}h ${remMin}m` : `há ${hours}h`;
  return `há ${Math.floor(hours / 24)}d`;
}

/** Auditoria ao vivo via Lovable Cloud (HTTPS / Realtime). */
export const APP_VERSION = "0.8.9";
export const CLOUD_HEARTBEAT_MS = 20_000;
export const CLOUD_TTL_MS = 50_000;
export const CLOUD_AUTO_RECORD_RETENTION_MS = 24 * 60 * 60_000;
const PRESENCE_STATES: readonly Presence[] = ["unknown", "offline", "idle", "ringing", "busy", "dnd"];

export type CloudPresence = {
  ext: string;
  name: string;
  state: Presence;
  reason: string;
  aa: boolean;
  activeCalls: number;
  callsAnswered: number;
  since: number;
  receivedAt: number;
  /** Offline confirmado pelo plantão; por 24 h não volta ao BLF. Depois, só contatos manuais usam esse fallback. */
  explicitOffline?: boolean;
};

export function freshCloud(item: CloudPresence | undefined, now: number): boolean {
  // O relógio da tela atualiza a cada segundo; um evento pode chegar entre ticks.
  // Uma idade negativa é um heartbeat recém-recebido, não uma desconexão.
  return !!item && Math.max(0, now - item.receivedAt) < CLOUD_TTL_MS;
}

/**
 * A nuvem tem prioridade durante o plantão e após um encerramento recente.
 * Sem heartbeat ou depois da retenção de registros antigos, um contato manual pode usar BLF.
 */
export function resolveStationPresence(cloudItem: CloudPresence | undefined, blf: Presence | undefined, now: number): Presence {
  // Encerrar plantão é uma decisão explícita: o BLF não pode reativar o cartão.
  if (cloudItem?.explicitOffline && now - cloudItem.receivedAt < CLOUD_AUTO_RECORD_RETENTION_MS) return "offline";
  if (cloudItem && freshCloud(cloudItem, now)) return cloudItem.state;
  // Sem encerramento explícito e sem heartbeat: usa o status do Issabel (BLF).
  if (blf && blf !== "unknown") return blf;
  return cloudItem ? "offline" : "unknown";
}

/**
 * Início do estado exibido no cartão: usa sempre a mesma fonte escolhida por resolveStationPresence.
 * Um registro antigo da nuvem nunca pode datar uma ligação informada agora pelo Issabel (BLF).
 */
export function resolveStationSince(
  cloudItem: CloudPresence | undefined,
  blf: Presence | undefined,
  blfSince: number | undefined,
  now: number,
): number | undefined {
  if (!cloudItem) return blfSince;
  if (cloudItem.explicitOffline && now - cloudItem.receivedAt < CLOUD_AUTO_RECORD_RETENTION_MS) return cloudItem.since;
  if (freshCloud(cloudItem, now)) return cloudItem.since;
  if (blf && blf !== "unknown") return blfSince;
  // Sem softphone e sem Issabel: o cartão fica desconectado desde o último sinal recebido.
  return cloudItem.receivedAt;
}

/**
 * Muda somente quando alguma estação cruza o prazo do heartbeat ou da retenção,
 * para a janela de monitoramento ser republicada mesmo sem um novo evento.
 */
export function cloudLivenessKey(cloud: Record<string, CloudPresence>, now: number): string {
  return Object.values(cloud)
    .map((item) => `${item.ext}:${freshCloud(item, now) ? 1 : 0}${Math.max(0, now - item.receivedAt) < CLOUD_AUTO_RECORD_RETENTION_MS ? 1 : 0}`)
    .sort()
    .join(",");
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
      activeCalls: (resolvedState === "busy" || resolvedState === "dnd") && typeof o["active_calls"] === "number" ? o["active_calls"] : 0,
      callsAnswered: resolvedState !== "offline" && typeof o["calls_answered"] === "number" ? Math.max(0, o["calls_answered"]) : 0,
      // Sem heartbeat, o estado antigo acabou no último sinal: não herda o horário de ontem.
      since: stale && state !== "offline" ? now - ageMs : now - stateAgeMs,
      receivedAt: now - ageMs,
      explicitOffline: state === "offline",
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
    activeCalls: (state === "busy" || state === "dnd") && typeof o["active_calls"] === "number" ? o["active_calls"] : 0,
    callsAnswered: state !== "offline" && typeof o["calls_answered"] === "number" ? Math.max(0, o["calls_answered"]) : 0,
    since: now - stateAgeMs,
    receivedAt: now,
    explicitOffline: state === "offline",
  };
}

/** Operadores atualmente em saída física da sala (Banheiro, Água, Alimentação). */
export function findAwayOperators(cloud: Record<string, CloudPresence>, now: number, excludeExt?: string): CloudPresence[] {
  return Object.values(cloud)
    .filter((item) => item.ext !== excludeExt && freshCloud(item, now) && item.state === "dnd" && isPhysicalDndReason(item.reason))
    .sort((a, b) => a.since - b.since);
}

export type ShiftRankEntry = {
  ext: string;
  name: string;
  callsAnswered: number;
  state: Presence;
  reason: string;
};

/** Ranking ao vivo de atendimentos no plantão (somente operadores em plantão ativo). */
export function buildShiftRanking(
  cloud: Record<string, CloudPresence>,
  now: number,
  aliases: Record<string, string> = {},
): ShiftRankEntry[] {
  return Object.values(cloud)
    .filter((item) => freshCloud(item, now) && item.state !== "offline")
    .map((item) => ({
      ext: item.ext,
      name: stationDisplayName(aliases[item.ext] || "", item.name, item.ext),
      callsAnswered: item.callsAnswered,
      state: item.state,
      reason: item.reason,
    }))
    .sort((a, b) => b.callsAnswered - a.callsAnswered || a.name.localeCompare(b.name, "pt-BR"));
}

export type AuditContact = { id: string; name: string; ext: string; blf: boolean; auto?: boolean; operatorName?: string };

/** O apelido do posto não pode esconder a identificação atual do plantão. */
export function stationDisplayName(label: string, operator: string | undefined, ext: string): string {
  const base = label.trim();
  const name = operator?.trim();
  if (!name || name === ext) return base || ext;
  if (!base || base === ext || base.toLocaleLowerCase() === name.toLocaleLowerCase()) return name;
  return `${base} · ${name}`;
}

/** Une os contatos salvos pelo supervisor com todas as estações ativas na nuvem (zero cadastro manual). */
export function mergeContactsWithCloud(contacts: AuditContact[], cloud: Record<string, CloudPresence>, now = Date.now()): AuditContact[] {
  const seen = new Set(contacts.map((c) => c.ext));
  const extras: AuditContact[] = [];
  for (const item of Object.values(cloud)) {
    // Registros automáticos antigos não viram cartões fantasmas; um novo heartbeat os restaura.
    if (Math.max(0, now - item.receivedAt) >= CLOUD_AUTO_RECORD_RETENTION_MS) continue;
    if (seen.has(item.ext)) continue;
    seen.add(item.ext);
    extras.push({ id: `cloud-${item.ext}`, name: item.name || item.ext, ext: item.ext, blf: true, auto: true, ...(freshCloud(item, now) && item.state !== "offline" ? { operatorName: item.name } : {}) });
  }
  extras.sort((a, b) => a.ext.localeCompare(b.ext, undefined, { numeric: true }));
  return [...contacts.map((contact) => {
    const item = cloud[contact.ext];
    const { operatorName: _oldName, ...base } = contact;
    return item && freshCloud(item, now) && item.state !== "offline"
      ? { ...base, operatorName: item.name } : base;
  }), ...extras];
}

/** Mantém as estações em posição fixa conforme a ordem definida pelo supervisor (novas entram ao final por ramal). */
export function orderContacts(contacts: AuditContact[], customOrder: string[]): AuditContact[] {
  const index = new Map(customOrder.map((ext, i) => [ext, i]));
  return [...contacts].sort((a, b) => {
    const ia = index.get(a.ext);
    const ib = index.get(b.ext);
    if (ia !== undefined && ib !== undefined) return ia - ib;
    if (ia !== undefined) return -1;
    if (ib !== undefined) return 1;
    return a.ext.localeCompare(b.ext, undefined, { numeric: true });
  });
}

/** Move uma estação 1 posição para trás ou para frente na ordem fixa. */
export function moveStation(order: string[], visibleExts: string[], ext: string, delta: -1 | 1): string[] {
  const base = [...new Set([...order.filter((e) => visibleExts.includes(e)), ...visibleExts])];
  const i = base.indexOf(ext);
  const target = i + delta;
  if (i < 0 || target < 0 || target >= base.length) return base;
  const next = [...base];
  const moved = next[i]!;
  next[i] = next[target]!;
  next[target] = moved;
  return next;
}

/** Reordena arrastando uma estação para a posição de outra. */
export function reorderStation(order: string[], visibleExts: string[], fromExt: string, toExt: string): string[] {
  if (fromExt === toExt) return order;
  const base = [...new Set([...order.filter((e) => visibleExts.includes(e)), ...visibleExts])];
  const from = base.indexOf(fromExt);
  const to = base.indexOf(toExt);
  if (from < 0 || to < 0) return base;
  const next = [...base];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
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
