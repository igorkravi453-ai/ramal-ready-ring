import { describe, it, expect } from "vitest";
import { checkPin, parsePresence, settlePresence, pinChangeError, trafficLight, classifyDialKey, isEditableElement, DND_NOTIFY_GRACE_MS, EMERGENCY_CODE } from "@/lib/softphone";
import { formatDuration, addHistory, connectHistory, finishHistory, historyNumber, freshCloud, cloudFromRpc, cloudFromRealtime, mergeContactsWithCloud, HISTORY_LIMIT, CLOUD_TTL_MS, DND_OFF_CODE, type HistoryEntry, type CloudPresence } from "@/lib/softphone";
import { parseInteraction, interactionSummary, QUICK_MESSAGES, QUICK_REACTIONS, INTERACTION_MAX_PAYLOAD } from "@/lib/interactions";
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
  const item: CloudPresence = { ext: "2102", name: "Igor", state: "dnd", reason: "Banheiro", aa: false, activeCalls: 0, since: 900, receivedAt: 1_000 };
  it("aceita presença fresca e expira após CLOUD_TTL_MS (50s)", () => {
    expect(freshCloud(item, 1_000 + CLOUD_TTL_MS - 1)).toBe(true);
    expect(freshCloud(item, 1_000 + CLOUD_TTL_MS)).toBe(false);
  });
  it("saída do DND continua usando *79", () => expect(DND_OFF_CODE).toBe("*79"));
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
