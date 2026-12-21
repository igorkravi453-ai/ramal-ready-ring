import { describe, it, expect } from "vitest";
import { checkPin, parsePresence, settlePresence, pinChangeError, centralPinInputError, trafficLight, classifyDialKey, isEditableElement, DND_NOTIFY_GRACE_MS, EMERGENCY_CODE, PIN_MAX_ATTEMPTS, PIN_LOCKOUT_MS, INTERVAL_DURATION_MS, intervalStatus, formatIntervalStatus, formatDndReasonStatus, isIntervalDndReason, isPinLocked, pinLockRemainingMs, recordPinFailure, resetPinGuard } from "@/lib/softphone";
import { stationDisplayName, formatDuration, addHistory, connectHistory, finishHistory, historyNumber, filterHistory, isTrackablePeer, formatRelativeAge, freshCloud, resolveStationPresence, resolveStationSince, cloudLivenessKey, cloudFromRpc, cloudFromRealtime, mergeContactsWithCloud, orderContacts, moveStation, reorderStation, isPhysicalDndReason, findAwayOperators, buildShiftRanking, sanitizeDialPaste, callDurationAlert, matchCondoNotice, LONG_CALL_WARN_MS, LONG_CALL_CRIT_MS, HISTORY_LIMIT, CLOUD_TTL_MS, CLOUD_AUTO_RECORD_RETENTION_MS, DND_OFF_CODE, type HistoryEntry, type CloudPresence } from "@/lib/softphone";
import { parseInteraction, interactionSummary, QUICK_MESSAGES, QUICK_REACTIONS, INTERACTION_MAX_PAYLOAD } from "@/lib/interactions";
import { isNoticeVisible, parseTeamNotice } from "@/lib/team-board";
import { spyListenCode, classifyRingKind, formatSipFailure } from "@/lib/softphone";
import { parseSupervisorAlert } from "@/lib/cloud-extras";
describe("app PIN", () => {
  it("factory PIN is 1234", () => expect(checkPin("1234")).toBe(true));
  it("rejects other PINs", () => expect(checkPin("0000")).toBe(false));
  it("uses the changed PIN", () => { expect(checkPin("5678", "5678")).toBe(true); expect(checkPin("1234", "5678")).toBe(false); });
});
describe("presence parsing", () => {
  const d = (inner: string) => `<?xml version="1.0"?><dialog-info xmlns="urn:ietf:params:xml:ns:dialog-info">${inner}</dialog-info>`;
  it("idle", () => expect(parsePresence(d(`<dialog id="2102"><state>terminated</state></dialog>`))).toBe("idle"));
  it("idle with no dialogs", () => expect(parsePresence(d(""))).toBe("idle"));
  it("ringing", () => expect(parsePresence(d(`<dialog id="x" direction="recipient"><state>early</state></dialog>`))).toBe("ringing"));
  it("busy in call", () => expect(parsePresence(d(`<dialog id="x" direction="recipient"><state>confirmed</state><remote><identity>sip:100@x</identity></remote></dialog>`))).toBe("busy"));
  it("dnd when busy without call", () => expect(parsePresence(d(`<dialog id="2102"><state>confirmed</state></dialog>`))).toBe("dnd"));
  it("normal confirmed call after ringing is busy, not DND", () => expect(parsePresence(d(`<dialog id="2102"><state>confirmed</state></dialog>`), "ringing")).toBe("busy"));
  it("terminated subscription is offline", () => expect(parsePresence(`<?xml version="1.0"?><dialog-info state="terminated" xmlns="urn:ietf:params:xml:ns:dialog-info"></dialog-info>`)).toBe("offline"));
  it("offline pidf", () => expect(parsePresence(`<presence><tuple><status><basic>closed</basic></status></tuple></presence>`)).toBe("offline"));
  it("keeps recent DND through a delayed idle notification", () => expect(settlePresence("dnd", "idle", DND_NOTIFY_GRACE_MS - 1)).toBe("dnd"));
  it("allows DND exit after the delayed notification window", () => expect(settlePresence("dnd", "idle", DND_NOTIFY_GRACE_MS)).toBe("idle"));
});

describe("PIN change", () => {
  it("requires the current PIN", () => expect(pinChangeError("1234", "0000", "5678", "5678")).toBe("O PIN atual está incorreto"));
  it("requires the new PIN twice", () => expect(pinChangeError("1234", "1234", "5678", "5679")).toBe("Os novos PINs não coincidem"));
  it("accepts current PIN and matching confirmation", () => expect(pinChangeError("1234", "1234", "5678", "5678")).toBeNull());
  it("leaves the PIN unchanged when all fields are empty", () => expect(pinChangeError("1234", "", "", "")).toBeNull());
});

describe("DND Intervalo", () => {
  const start = 100_000;
  it("é um motivo no posto e não conta como saída física da sala", () => {
    expect(isIntervalDndReason("Intervalo")).toBe(true);
    expect(isPhysicalDndReason("Intervalo")).toBe(false);
  });
  it("inicia com 1 hora e mostra os 42 minutos restantes após 18 minutos", () => {
    expect(INTERVAL_DURATION_MS).toBe(3_600_000);
    expect(intervalStatus(start, start).remainingMs).toBe(3_600_000);
    expect(formatIntervalStatus(start, start + 18 * 60_000)).toBe("Restam 42:00");
    expect(formatDndReasonStatus("Intervalo", start, start + 18 * 60_000)).toBe("Intervalo · Restam 42:00");
  });
  it("não encerra o DND e mostra o excesso após 1 hora", () => {
    const status = intervalStatus(start, start + 65 * 60_000);
    expect(status.exceeded).toBe(true);
    expect(status.exceededMs).toBe(5 * 60_000);
    expect(formatIntervalStatus(start, start + 65 * 60_000)).toBe("Excedido +05:00");
  });
});

describe("traffic light", () => {
  it("5 in call is green", () => expect(trafficLight(5)).toBe("green"));
  it("10 in call is yellow", () => expect(trafficLight(10)).toBe("yellow"));
  it("more than 10 is red", () => expect(trafficLight(11)).toBe("red"));
});

describe("emergency release", () => {
  it("dials *2", () => expect(EMERGENCY_CODE).toBe("*2"));
});

describe("formatDuration", () => {
  it("minutos e segundos", () => expect(formatDuration(454_000)).toBe("07:34"));
  it("com horas", () => expect(formatDuration(3_725_000)).toBe("1:02:05"));
});

describe("histórico de chamadas", () => {
  const entry = (n: number): HistoryEntry => ({ id: `h${n}`, callId: `c${n}`, peer: `${2100 + n}`, direction: "outgoing", startedAt: n, connectedAt: null, endedAt: null });
  it("mantém somente as 50 mais recentes", () => {
    let list: HistoryEntry[] = [];
    for (let n = 0; n < 60; n++) list = addHistory(list, entry(n));
    expect(list).toHaveLength(50);
    expect(HISTORY_LIMIT).toBe(50);
    expect(list[0]?.callId).toBe("c59");
    expect(list.some((item) => item.callId === "c0")).toBe(false);
  });
  it("registra conexão e duração sem duplicar a chamada", () => {
    const connected = connectHistory(addHistory([], entry(1)), "c1", 1_000);
    const finished = finishHistory(connected, "c1", 61_000);
    expect(finished).toHaveLength(1);
    expect(finished[0]?.connectedAt).toBe(1_000);
    expect(finished[0]?.endedAt).toBe(61_000);
  });
  it("redisca o ramal de uma chamada recebida com nome", () => expect(historyNumber("Apto 101 (2103)")).toBe("2103"));
});

describe("auditoria ao vivo na nuvem", () => {
  const item: CloudPresence = { ext: "2102", name: "Igor", state: "dnd", reason: "Banheiro", aa: false, activeCalls: 0, callsAnswered: 0, since: 900, receivedAt: 1_000 };
  it("aceita presença fresca e expira após CLOUD_TTL_MS (50s)", () => {
    expect(freshCloud(item, 1_000 + CLOUD_TTL_MS - 1)).toBe(true);
    expect(freshCloud(item, 1_000 + CLOUD_TTL_MS)).toBe(false);
  });
  it("saída do DND continua usando *79", () => expect(DND_OFF_CODE).toBe("*79"));
  it("mantém o status anterior quando o heartbeat chega entre ticks da tela", () => {
    for (const state of ["idle", "busy", "dnd"] as const) {
      const updated = { ...item, state, receivedAt: 1_999 };
      expect(freshCloud(updated, 1_000)).toBe(true);
      expect(resolveStationPresence(updated, "offline", 1_000)).toBe(state);
      expect(resolveStationPresence(updated, "offline", 2_000)).toBe(state);
      expect(resolveStationPresence(updated, undefined, 1_999 + CLOUD_TTL_MS)).toBe("offline");
      expect(resolveStationPresence(updated, "idle", 1_999 + CLOUD_TTL_MS)).toBe("idle");
    }
  });
  it("converte linhas do RPC preservando motivo do DND, AA desligado e tempos sem depender do relógio local", () => {
    const map = cloudFromRpc([
      { ext: "2105", operator_name: "Supervisor", state: "dnd", dnd_reason: "Água", aa_enabled: false, active_calls: 0, age_ms: 2_000, state_age_ms: 15_000 },
      { ext: "2106", operator_name: "SAC", state: "idle", dnd_reason: "", aa_enabled: true, active_calls: 0, age_ms: CLOUD_TTL_MS + 5_000, state_age_ms: 60_000 },
    ], 100_000);
    expect(map["2105"]?.state).toBe("dnd");
    expect(map["2105"]?.reason).toBe("Água");
    expect(map["2105"]?.aa).toBe(false);
    expect(map["2105"]?.since).toBe(85_000);
    expect(map["2105"]?.receivedAt).toBe(98_000);
    expect(map["2106"]?.state).toBe("offline");
  });
  it("calcula duração no evento Realtime a partir dos carimbos do servidor", () => {
    const p = cloudFromRealtime({
      ext: "2106", operator_name: "SAC", state: "dnd", dnd_reason: "Água", aa_enabled: true, active_calls: 0,
      state_since: "2026-11-24T11:00:00.000Z", updated_at: "2026-11-24T11:01:30.000Z",
    }, 500_000);
    expect(p?.reason).toBe("Água");
    expect(p?.since).toBe(410_000);
    expect(p?.receivedAt).toBe(500_000);
  });
  it("descobre estações ativas automaticamente sem duplicar contatos cadastrados", () => {
    const cloud = cloudFromRpc([
      { ext: "2105", operator_name: "Estação 2105", state: "idle", dnd_reason: "", aa_enabled: true, active_calls: 0, age_ms: 1_000, state_age_ms: 5_000 },
      { ext: "2106", operator_name: "SAC", state: "dnd", dnd_reason: "Água", aa_enabled: true, active_calls: 0, age_ms: 1_000, state_age_ms: 5_000 },
    ], 100_000);
    const merged = mergeContactsWithCloud([{ id: "c1", name: "Sup Manual", ext: "2105", blf: true }], cloud, 100_000);
    expect(merged).toHaveLength(2);
    expect(merged[0]?.name).toBe("Sup Manual");
    expect(merged[1]?.ext).toBe("2106");
    expect(merged[1]?.auto).toBe(true);
  });
});

describe("discagem rápida contínua pelo teclado", () => {
  it("captura dígitos, *, #, +, Backspace, Escape e Enter sem modificadores", () => {
    expect(classifyDialKey("5")).toEqual({ action: "digit", value: "5" });
    expect(classifyDialKey("*")).toEqual({ action: "digit", value: "*" });
    expect(classifyDialKey("#")).toEqual({ action: "digit", value: "#" });
    expect(classifyDialKey("+")).toEqual({ action: "digit", value: "+" });
    expect(classifyDialKey("Backspace")).toEqual({ action: "backspace" });
    expect(classifyDialKey("Escape")).toEqual({ action: "clear" });
    expect(classifyDialKey("Enter")).toEqual({ action: "call" });
  });
  it("ignora letras e atalhos com Ctrl/Meta/Alt", () => {
    expect(classifyDialKey("a")).toBeNull();
    expect(classifyDialKey("1", { ctrl: true })).toBeNull();
    expect(classifyDialKey("Enter", { alt: true })).toBeNull();
    expect(classifyDialKey("5", { meta: true })).toBeNull();
  });
  it("identifica campos editáveis para não duplicar digitação", () => {
    expect(isEditableElement({ tagName: "INPUT" } as unknown as EventTarget)).toBe(true);
    expect(isEditableElement({ tagName: "TEXTAREA" } as unknown as EventTarget)).toBe(true);
    expect(isEditableElement({ tagName: "BUTTON" } as unknown as EventTarget)).toBe(false);
    expect(isEditableElement({ tagName: "DIV", isContentEditable: true } as unknown as EventTarget)).toBe(true);
  });
});

describe("interações ao vivo do supervisor", () => {
  it("faz parse de cutucada, mensagem, reação e remoção de DND com limite de tamanho", () => {
    const msg = parseInteraction({
      id: "int-1", target_ext: "2106", sender_ext: "2102", sender_name: "Gerente",
      kind: "message", payload: "x".repeat(INTERACTION_MAX_PAYLOAD + 20),
      created_at: "2026-11-24T15:00:00.000Z", acknowledged_at: null,
    });
    expect(msg?.targetExt).toBe("2106");
    expect(msg?.payload).toHaveLength(INTERACTION_MAX_PAYLOAD);
    expect(msg?.acknowledgedAt).toBeNull();

    const clear = parseInteraction({
      id: "int-2", target_ext: "2106", sender_ext: "2102", sender_name: "Gerente",
      kind: "clear_dnd", payload: "",
      created_at: "2026-11-24T15:00:00.000Z", acknowledged_at: "2026-11-24T15:00:05.000Z",
    });
    expect(clear?.kind).toBe("clear_dnd");
    expect(clear?.acknowledgedAt).not.toBeNull();
    expect(interactionSummary({ kind: "clear_dnd", payload: "" })).toBe("Encerrar DND");
    expect(interactionSummary({ kind: "nudge", payload: "" })).toBe("Cutucada");
  });
  it("rejeita tipos desconhecidos e mantém atalhos prontos de mensagem e reação", () => {
    expect(parseInteraction({ id: "bad", target_ext: "2106", kind: "unknown_cmd" })).toBeNull();
    expect(QUICK_MESSAGES.length).toBeGreaterThanOrEqual(3);
    expect(QUICK_REACTIONS.map((r) => r.emoji)).toEqual(["👍", "⏰", "⚠️"]);
  });
});

describe("bloqueio anti-chute do PIN e troca centralizada", () => {
  it("bloqueia por 5 minutos após 3 tentativas incorretas e libera depois", () => {
    let g = resetPinGuard();
    g = recordPinFailure(g, 1_000);
    expect(isPinLocked(g, 1_000)).toBe(false);
    expect(g.attempts).toBe(1);
    g = recordPinFailure(g, 2_000);
    expect(isPinLocked(g, 2_000)).toBe(false);
    expect(g.attempts).toBe(2);
    g = recordPinFailure(g, 3_000);
    expect(PIN_MAX_ATTEMPTS).toBe(3);
    expect(PIN_LOCKOUT_MS).toBe(300_000);
    expect(isPinLocked(g, 3_000)).toBe(true);
    expect(pinLockRemainingMs(g, 3_000)).toBe(300_000);
    expect(isPinLocked(g, 303_000)).toBe(false);
    const afterExpiry = recordPinFailure(g, 304_000);
    expect(afterExpiry.attempts).toBe(1);
    expect(isPinLocked(afterExpiry, 304_000)).toBe(false);
  });
  it("valida formato da troca centralizada de PIN (4 a 8 dígitos)", () => {
    expect(centralPinInputError("", "5678", "5678")).toBe("Informe o PIN atual");
    expect(centralPinInputError("1234", "12", "12")).toBe("O novo PIN deve ter de 4 a 8 números");
    expect(centralPinInputError("1234", "5678", "5679")).toBe("Os novos PINs não coincidem");
    expect(centralPinInputError("1234", "5678", "5678")).toBeNull();
  });
});

describe("status offline definitivo e posições fixas das estações", () => {
  const offlineCloud: CloudPresence = { ext: "2105", name: "Supervisor", state: "offline", reason: "", aa: true, activeCalls: 0, callsAnswered: 0, since: 1_000, receivedAt: 1_000 };
  it("sem sinal da nuvem, cai automaticamente para o status do Issabel", () => {
    expect(resolveStationPresence(offlineCloud, "idle", 1_000 + CLOUD_TTL_MS + 60_000)).toBe("idle");
    expect(resolveStationPresence(offlineCloud, "idle", 5_000)).toBe("offline");
  });
  it("usa o BLF quando o ramal nunca reportou na nuvem", () => {
    expect(resolveStationPresence(undefined, "busy", 5_000)).toBe("busy");
    expect(resolveStationPresence(undefined, undefined, 5_000)).toBe("unknown");
  });
  it("nunca reativa pelo BLF uma estação que encerrou o plantão explicitamente", () => {
    const ended = { ...offlineCloud, explicitOffline: true };
    expect(resolveStationPresence(ended, "idle", 5_000)).toBe("offline");
    expect(resolveStationPresence(ended, "busy", 5_000 + CLOUD_TTL_MS + 60_000)).toBe("offline");
    expect(resolveStationPresence(ended, "idle", 5_000 + CLOUD_AUTO_RECORD_RETENTION_MS)).toBe("idle");
  });
  it("oculta somente registros automáticos com mais de 24 horas e preserva contatos reais", () => {
    const now = 100_000 + CLOUD_AUTO_RECORD_RETENTION_MS;
    const cloud = { "2001": { ...offlineCloud, ext: "2001", receivedAt: 100_000 } };
    expect(mergeContactsWithCloud([], cloud, now)).toEqual([]);
    const manual = [{ id: "station-01", name: "Estação 01", ext: "2001", blf: true }];
    expect(mergeContactsWithCloud(manual, cloud, now)).toEqual(manual);
  });
  it("mantém ordem fixa definida pelo supervisor e permite mover ou arrastar", () => {
    const list = [
      { id: "1", name: "A", ext: "2100", blf: true },
      { id: "2", name: "B", ext: "2102", blf: true },
      { id: "3", name: "C", ext: "2105", blf: true },
    ];
    const ordered = orderContacts(list, ["2105", "2100"]);
    expect(ordered.map((c) => c.ext)).toEqual(["2105", "2100", "2102"]);
    expect(moveStation(["2105", "2100"], ["2105", "2100", "2102"], "2102", -1)).toEqual(["2105", "2102", "2100"]);
    expect(reorderStation(["2105", "2100", "2102"], ["2105", "2100", "2102"], "2102", "2105")).toEqual(["2102", "2105", "2100"]);
  });
});

describe("lupa no histórico e último atendimento por destino", () => {
  const items: HistoryEntry[] = [
    { id: "1", callId: "c1", peer: "Apto 101 (2103)", direction: "incoming", startedAt: 10, connectedAt: 11, endedAt: 50 },
    { id: "2", callId: "c2", peer: "2099", direction: "outgoing", startedAt: 20, connectedAt: 21, endedAt: 60 },
  ];
  it("filtra chamadas por número ou nome", () => {
    expect(filterHistory(items, "2103").map((h) => h.id)).toEqual(["1"]);
    expect(filterHistory(items, "apto").map((h) => h.id)).toEqual(["1"]);
    expect(filterHistory(items, "2099").map((h) => h.id)).toEqual(["2"]);
    expect(filterHistory(items, "")).toHaveLength(2);
  });
  it("ignora códigos de serviço no último atendimento e formata idade relativa", () => {
    expect(isTrackablePeer("*78")).toBe(false);
    expect(isTrackablePeer("*79")).toBe(false);
    expect(isTrackablePeer("*2")).toBe(false);
    expect(isTrackablePeer("Apto 101 (2103)")).toBe(true);
    expect(formatRelativeAge(15_000)).toBe("agora");
    expect(formatRelativeAge(4 * 60_000)).toBe("há 4 min");
    expect(formatRelativeAge(95 * 60_000)).toBe("há 1h 35m");
  });
});

describe("regra de ausência da sala, ranking do plantão, mural de condomínio e ligações longas", () => {
  it("separa DND físico (Banheiro, Água, Alimentação) de DND no posto (Atendimento, Descanso)", () => {
    expect(isPhysicalDndReason("Banheiro")).toBe(true);
    expect(isPhysicalDndReason("Água")).toBe(true);
    expect(isPhysicalDndReason("Alimentação")).toBe(true);
    expect(isPhysicalDndReason("Atendimento")).toBe(false);
    expect(isPhysicalDndReason("Descanso")).toBe(false);
  });

  it("identifica operador fora da sala excluindo o próprio ramal e estações expiradas", () => {
    const cloud: Record<string, CloudPresence> = {
      "2102": { ext: "2102", name: "Igor", state: "dnd", reason: "Banheiro", aa: true, activeCalls: 0, callsAnswered: 3, since: 500, receivedAt: 10_000 },
      "2105": { ext: "2105", name: "Lucas", state: "dnd", reason: "Água", aa: true, activeCalls: 0, callsAnswered: 5, since: 400, receivedAt: 10_000 },
      "2106": { ext: "2106", name: "Ana", state: "dnd", reason: "Atendimento", aa: true, activeCalls: 1, callsAnswered: 8, since: 300, receivedAt: 10_000 },
      "2107": { ext: "2107", name: "Expirado", state: "dnd", reason: "Banheiro", aa: true, activeCalls: 0, callsAnswered: 1, since: 100, receivedAt: 10_000 - CLOUD_TTL_MS - 1 },
    };
    expect(findAwayOperators(cloud, 10_000, "2102").map((x) => x.ext)).toEqual(["2105"]);
    expect(findAwayOperators(cloud, 10_000).map((x) => x.ext)).toEqual(["2105", "2102"]);
  });

  it("monta o ranking do plantão por atendimentos decrescentes excluindo offline", () => {
    const cloud: Record<string, CloudPresence> = {
      "2102": { ext: "2102", name: "Igor", state: "idle", reason: "", aa: true, activeCalls: 0, callsAnswered: 7, since: 1_000, receivedAt: 10_000 },
      "2105": { ext: "2105", name: "Lucas", state: "busy", reason: "", aa: true, activeCalls: 1, callsAnswered: 14, since: 1_000, receivedAt: 10_000 },
      "2106": { ext: "2106", name: "Ana", state: "offline", reason: "", aa: true, activeCalls: 0, callsAnswered: 20, since: 1_000, receivedAt: 10_000 },
    };
    const rank = buildShiftRanking(cloud, 10_000, { "2105": "Lucas Sup" });
    expect(rank.map((r) => [r.ext, r.name, r.callsAnswered])).toEqual([
      ["2105", "Lucas Sup · Lucas", 14],
      ["2102", "Igor", 7],
    ]);
  });

  it("dispara alerta de condomínio quando o ramal/chamada começa com o ID cadastrado", () => {
    const notices = [
      { id: "n1", condoId: "180", message: "Portão social em manutenção" },
      { id: "n2", condoId: "1804", message: "Interfone bloco 4 sem áudio" },
      { id: "n3", condoId: "", message: "Aviso geral" },
    ];
    expect(matchCondoNotice("180201", notices)?.id).toBe("n1");
    expect(matchCondoNotice("Cond 180 (180402)", notices)?.id).toBe("n2");
    expect(matchCondoNotice("045102", notices)).toBeNull();
  });

  it("limpa caracteres estranhos no Smart Paste (Ctrl+V)", () => {
    expect(sanitizeDialPaste("(11) 99999-1234")).toBe("11999991234");
    expect(sanitizeDialPaste("Cond 180 - Apto 402")).toBe("180402");
    expect(sanitizeDialPaste("   ")).toBe("");
  });

  it("classifica ligações longas em normal, aviso (5 min) e crítico (8 min)", () => {
    expect(callDurationAlert(LONG_CALL_WARN_MS - 1)).toBe("normal");
    expect(callDurationAlert(LONG_CALL_WARN_MS)).toBe("warn");
    expect(callDurationAlert(LONG_CALL_CRIT_MS - 1)).toBe("warn");
    expect(callDurationAlert(LONG_CALL_CRIT_MS)).toBe("critical");
  });

  it("interpreta avisos do mural e respeita expiração", () => {
    const parsed = parseTeamNotice({
      id: "abc",
      condo_id: "180",
      message: "Sem energia na guarita",
      author_name: "Igor",
      active: true,
      created_at: "2026-11-27T09:00:00.000Z",
      expires_at: "2026-11-27T11:00:00.000Z",
    });
    expect(parsed?.condoId).toBe("180");
    expect(parsed && isNoticeVisible(parsed, Date.parse("2026-11-27T10:00:00.000Z"))).toBe(true);
    expect(parsed && isNoticeVisible(parsed, Date.parse("2026-11-27T11:00:00.000Z"))).toBe(false);
  });
});

describe("recursos Issabel v0.8.0: motivos SIP, escuta 555, SOS de ligação e toque diferenciado", () => {
  it("traduz códigos SIP do Issabel mantendo português e termo técnico do MicroSIP", () => {
    expect(formatSipFailure(486)).toEqual({ code: 486, label: "Ramal ocupado (Busy Here)" });
    expect(formatSipFailure(480)).toEqual({ code: 480, label: "Ramal indisponível / offline (Temporarily Unavailable)" });
    expect(formatSipFailure(404)).toEqual({ code: 404, label: "Número não encontrado (Not Found)" });
    expect(formatSipFailure(403)).toEqual({ code: 403, label: "Ligação não permitida (Forbidden)" });
    expect(formatSipFailure(503)).toEqual({ code: 503, label: "Serviço indisponível / Tronco cheio (Service Unavailable)" });
    expect(formatSipFailure(603)).toEqual({ code: 603, label: "Chamada recusada (Decline)" });
    expect(formatSipFailure(487)).toEqual({ code: 487, label: "Chamada cancelada / Sem resposta (Request Terminated)" });
    expect(formatSipFailure(488)).toEqual({ code: 488, label: "Áudio incompatível (Not Acceptable Here)" });
    expect(formatSipFailure(500, "Server Internal Error")).toEqual({ code: 500, label: "Chamada recusada (500 Server Internal Error)" });
    expect(formatSipFailure(null, "Busy")).toEqual({ code: 486, label: "Ramal ocupado (Busy Here)" });
    expect(formatSipFailure("missed")).toBeNull();
    expect(formatSipFailure(200)).toBeNull();
  });

  it("grava motivo de falha no histórico de chamadas sem afetar chamadas concluídas", () => {
    const list: HistoryEntry[] = [
      { id: "h1", callId: "c1", peer: "180402", direction: "outgoing", startedAt: 100, connectedAt: null, endedAt: null },
    ];
    const updated = finishHistory(list, "c1", 250, formatSipFailure(486));
    expect(updated[0]?.endedAt).toBe(250);
    expect(updated[0]?.failCode).toBe(486);
    expect(updated[0]?.failReason).toBe("Ramal ocupado (Busy Here)");
  });

  it("escuta geral disca apenas 555, sem concatenar o ramal", () => {
    expect(spyListenCode()).toBe("555");
  });
  it("exclui códigos de serviço e escuta 555 dos últimos atendimentos", () => {
    expect(isTrackablePeer("555")).toBe(false);
    expect(isTrackablePeer("**2105")).toBe(false);
    expect(isTrackablePeer("*78")).toBe(false);
    expect(isTrackablePeer("*2")).toBe(false);
    expect(isTrackablePeer("180402")).toBe(true);
  });

  it("interpreta alertas de pedido de apoio (sos_call) e AA desativado rejeitando tipos inválidos", () => {
    const sos = parseSupervisorAlert({
      id: "al-1",
      ext: "2003",
      operator_name: "Maria",
      kind: "sos_call",
      details: "Apoio na chamada 180402",
      created_at: "2026-12-01T14:50:00.000Z",
    });
    expect(sos).toMatchObject({ id: "al-1", ext: "2003", operatorName: "Maria", kind: "sos_call", details: "Apoio na chamada 180402" });
    const aa = parseSupervisorAlert({ id: "al-2", ext: "2004", operator_name: "João", kind: "aa_disabled", details: "AA OFF" });
    expect(aa?.kind).toBe("aa_disabled");
    expect(parseSupervisorAlert({ id: "al-3", ext: "2004", kind: "desconhecido" })).toBeNull();
  });

  it("diferencia toque interno (ramais até 4 dígitos) de chamada de condomínio/externa (5+ dígitos)", () => {
    expect(classifyRingKind("2102")).toBe("internal");
    expect(classifyRingKind("Supervisor (2105)")).toBe("internal");
    expect(classifyRingKind("180402")).toBe("external");
    expect(classifyRingKind("Cond 180 (180402)")).toBe("external");
    expect(classifyRingKind("11987654321")).toBe("external");
    expect(classifyRingKind("Desconhecido")).toBe("external");
  });
});

describe("cronômetro do cartão segue a fonte do status", () => {
  const HOUR = 60 * 60_000;
  const now = 100 * HOUR;
  // Softphone fechado ontem em DND, sem encerrar plantão (caso da estação 2100).
  const yesterday: CloudPresence = { ext: "2100", name: "matheus", state: "dnd", reason: "Atendimento", aa: false, activeCalls: 0, callsAnswered: 16, since: now - 14 * HOUR, receivedAt: now - 13 * HOUR, explicitOffline: false };
  it("ligação informada pelo Issabel usa o início real, não o registro antigo da nuvem", () => {
    const callStart = now - 2 * 60_000;
    expect(resolveStationPresence(yesterday, "busy", now)).toBe("busy");
    expect(resolveStationSince(yesterday, "busy", callStart, now)).toBe(callStart);
    expect(callDurationAlert(now - resolveStationSince(yesterday, "busy", callStart, now)!)).toBe("normal");
  });
  it("sem horário do Issabel não mostra duração herdada", () => {
    expect(resolveStationSince(yesterday, "busy", undefined, now)).toBeUndefined();
  });
  it("plantão ativo no softphone usa o relógio da nuvem", () => {
    const live = { ...yesterday, state: "busy" as const, since: now - 90_000, receivedAt: now - 5_000 };
    expect(resolveStationSince(live, "idle", now - 9 * HOUR, now)).toBe(now - 90_000);
  });
  it("sem softphone e sem Issabel conta desde o último sinal", () => {
    expect(resolveStationSince(yesterday, undefined, undefined, now)).toBe(yesterday.receivedAt);
    expect(resolveStationSince(yesterday, "unknown", now - 1_000, now)).toBe(yesterday.receivedAt);
  });
  it("plantão encerrado mantém o horário do encerramento durante a retenção", () => {
    const ended = { ...yesterday, state: "offline" as const, since: now - 3 * HOUR, receivedAt: now - 3 * HOUR, explicitOffline: true };
    expect(resolveStationSince(ended, "busy", now - 60_000, now)).toBe(now - 3 * HOUR);
  });
  it("ramal só do Issabel mantém o próprio horário", () => {
    expect(resolveStationSince(undefined, "busy", now - 30_000, now)).toBe(now - 30_000);
  });
  it("linha antiga do servidor vira desconectado desde o último sinal", () => {
    const parsed = cloudFromRpc([{ ext: "2100", operator_name: "matheus", state: "dnd", dnd_reason: "Atendimento", aa_enabled: false, active_calls: 0, calls_answered: 16, age_ms: 13 * HOUR, state_age_ms: 14 * HOUR }], now);
    expect(parsed["2100"]?.state).toBe("offline");
    expect(parsed["2100"]?.since).toBe(now - 13 * HOUR);
  });
  it("a chave de republicação muda quando o heartbeat expira", () => {
    const live = { "2100": { ...yesterday, receivedAt: now } };
    const before = cloudLivenessKey(live, now + CLOUD_TTL_MS - 1);
    expect(cloudLivenessKey(live, now + 1_000)).toBe(before);
    expect(cloudLivenessKey(live, now + CLOUD_TTL_MS)).not.toBe(before);
  });
});


describe("nome do operador vinculado ao servidor", () => {
  it("preserva o posto e acrescenta o nome atual sem duplicar o ramal", () => {
    const cloud = cloudFromRpc([{ ext: "2001", operator_name: "Betânia", state: "idle", age_ms: 0, state_age_ms: 0 }], 100000);
    const contact = mergeContactsWithCloud([{ id: "one", name: "2001", ext: "2001", blf: true }], cloud, 100000)[0]!;
    expect(stationDisplayName(contact.name, contact.operatorName, contact.ext)).toBe("Betânia");
    expect(stationDisplayName("Estc. 01", contact.operatorName, contact.ext)).toBe("Estc. 01 · Betânia");
    cloud["2001"]!.name = "Igor";
    expect(mergeContactsWithCloud([contact], cloud, 100000)[0]?.operatorName).toBe("Igor");
    expect(mergeContactsWithCloud([contact], cloud, 200000)[0]?.operatorName).toBeUndefined();
  });
});
