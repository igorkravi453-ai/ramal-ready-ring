import { describe, expect, it } from "vitest";
import { makeCallResult, shouldRecordEndedCallResult, shouldSendDialerDtmf } from "@/lib/call-result";

describe("digitação com janela flutuante", () => {
  it("digita o próximo ramal em vez de enviar DTMF durante chamada flutuante", () => {
    expect(shouldSendDialerDtmf(false, false, false, "4")).toBe(false);
  });
  it("preserva DTMF no modo chamada única", () => {
    expect(shouldSendDialerDtmf(true, false, false, "4")).toBe(true);
  });
  it("digita o destino de uma nova linha sem enviar tons à chamada anterior", () => {
    expect(shouldSendDialerDtmf(true, true, false, "4")).toBe(false);
  });
  it("preserva o asterisco de próxima chamada da escuta 555", () => {
    expect(shouldSendDialerDtmf(false, false, true, "*")).toBe(true);
  });
});

describe("resultado para nova tentativa", () => {
  it("mantém número e motivo recebido do Issabel", () => {
    expect(makeCallResult("sip:180402@central", false, "Ramal ocupado (Busy Here)"))
      .toEqual({ peer: "180402", label: "Ramal ocupado (Busy Here)", failed: true });
  });
  it("mantém a chamada não atendida mesmo sem código SIP", () => {
    expect(makeCallResult("180402", false)).toEqual({ peer: "180402", label: "Chamada não atendida", failed: true });
  });
  it("mantém chamada encerrada para retornar sem inventar motivo de queda", () => {
    expect(makeCallResult("2003", true)).toEqual({ peer: "2003", label: "Chamada encerrada", failed: false });
  });
  it("não oferece rediscagem de comandos DND ou escuta", () => {
    expect(makeCallResult("*79", false)).toBeNull();
    expect(makeCallResult("555", true)).toBeNull();
  });
  it("ignora chamadas recebidas recusadas em DND para não abrir Ligar de novo", () => {
    expect(shouldRecordEndedCallResult({ wasTracked: false, dndRejected: true })).toBe(false);
    expect(shouldRecordEndedCallResult({ wasTracked: false, dndRejected: false, reason: "missed" })).toBe(false);
    expect(shouldRecordEndedCallResult({ wasTracked: true, dndRejected: false })).toBe(true);
    expect(shouldRecordEndedCallResult({ wasTracked: false, dndRejected: false, reason: 486 })).toBe(true);
  });
});