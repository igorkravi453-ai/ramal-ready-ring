import { describe, it, expect } from "vitest";
import { checkPin, parsePresence, settlePresence, pinChangeError, trafficLight, DND_NOTIFY_GRACE_MS, EMERGENCY_CODE } from "@/lib/softphone";
import { formatDuration, addHistory, connectHistory, finishHistory, historyNumber, freshTelemetry, HISTORY_LIMIT, TELEMETRY_PORT, DND_OFF_CODE, type HistoryEntry, type TelemetryPresence } from "@/lib/softphone";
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

describe("telemetria local", () => {
  const item: TelemetryPresence = { ext: "2102", name: "Igor", state: "dnd", reason: "Banheiro", since: 900, receivedAt: 1_000 };
  it("usa a porta UDP 50610", () => expect(TELEMETRY_PORT).toBe(50610));
  it("aceita pacote fresco e expira após 20 segundos", () => {
    expect(freshTelemetry(item, 20_999)).toBe(true);
    expect(freshTelemetry(item, 21_000)).toBe(false);
  });
  it("saída do DND continua usando *79", () => expect(DND_OFF_CODE).toBe("*79"));
});

import { centralBase, fromCentral } from "@/lib/softphone";
describe("Gestão Central", () => {
  it("usa a porta 8088 quando só o IP é informado", () => {
    expect(centralBase("192.168.101.2")).toBe("http://192.168.101.2:8088");
    expect(centralBase("http://192.168.101.2:9000/")).toBe("http://192.168.101.2:9000");
    expect(centralBase("  ")).toBeNull();
  });
  it("mantém motivo do DND e AA desligado vindos da Central", () => {
    const m = fromCentral([{ ext: "2105", name: "Sup", state: "dnd", reason: "Água", since: 1, aa: false, ageMs: 1000 }], 50_000);
    expect(m["2105"]?.reason).toBe("Água");
    expect(m["2105"]?.aa).toBe(false);
    expect(m["2105"]?.receivedAt).toBe(49_000);
  });
});
