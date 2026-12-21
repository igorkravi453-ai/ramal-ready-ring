import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendWebService } from "@/lib/service-call";

function setup() {
  const handlers = new Map<string, (event?: any) => void>();
  const pc = { addEventListener: vi.fn(), removeEventListener: vi.fn(), getReceivers: () => [{ track: { kind: "audio" } }] };
  const session = { connection: pc as unknown as RTCPeerConnection, on: (name: string, handler: (event?: any) => void) => { handlers.set(name, handler); }, terminate: vi.fn(), mute: vi.fn() };
  const ua = { call: vi.fn((_target: string, _options: Record<string, unknown>) => session) };
  const audio = { volume: 0, srcObject: null, play: vi.fn(async () => {}), pause: vi.fn() };
  const constructor = vi.fn(function () { return audio; });
  vi.stubGlobal("Audio", constructor);
  vi.stubGlobal("MediaStream", class { constructor(public tracks: unknown[]) {} });
  return { handlers, pc, session, ua, audio, constructor };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("serviço oculto com gravação do Issabel", () => {
  it.each(["*461", "*462"])("%s reproduz áudio e espera fim sem encerrar no atendimento", async (code) => {
    const s = setup();
    const promise = sendWebService(s.ua, "example.invalid", code, () => 65);
    const done = vi.fn();
    void promise.then(done);
    const options = s.ua.call.mock.calls[0]?.[1] as { eventHandlers: { connecting: () => void } } | undefined;
    options?.eventHandlers.connecting();
    expect(s.session.mute).toHaveBeenCalledWith({ audio: true });
    expect(s.audio.play).toHaveBeenCalled();
    expect(s.audio.volume).toBe(0.65);
    s.handlers.get("confirmed")?.();
    await vi.advanceTimersByTimeAsync(2000);
    expect(done).not.toHaveBeenCalled();
    expect(s.session.terminate).not.toHaveBeenCalled();
    s.handlers.get("ended")?.();
    await promise;
    expect(done).toHaveBeenCalledOnce();
    expect(s.audio.pause).toHaveBeenCalledOnce();
    expect(s.audio.srcObject).toBeNull();
    expect(s.pc.removeEventListener).toHaveBeenCalledWith("track", expect.any(Function));
  });
  it.each(["*78", "*79"])("%s permanece silencioso e encerra após confirmação", async (code) => {
    const s = setup();
    const promise = sendWebService(s.ua, "example.invalid", code, () => 80);
    s.handlers.get("confirmed")?.();
    await promise;
    expect(s.constructor).not.toHaveBeenCalled();
    expect(s.session.terminate).toHaveBeenCalledOnce();
  });
  it("limita a gravação se a central não desligar sem repetir a discagem", async () => {
    const s = setup();
    const promise = sendWebService(s.ua, "example.invalid", "*461", () => 80);
    s.handlers.get("confirmed")?.();
    await vi.advanceTimersByTimeAsync(8000);
    await promise;
    expect(s.session.terminate).toHaveBeenCalledOnce();
    expect(s.ua.call).toHaveBeenCalledOnce();
  });
  it("recusa antes de atender não confirma pausa", async () => {
    const s = setup();
    const promise = sendWebService(s.ua, "example.invalid", "*462", () => 80);
    const check = expect(promise).rejects.toThrow("O Issabel não confirmou a alteração");
    s.handlers.get("failed")?.();
    await check;
    expect(s.audio.pause).toHaveBeenCalledOnce();
  });
  it("timeout antes do atendimento encerra e rejeita", async () => {
    const s = setup();
    const promise = sendWebService(s.ua, "example.invalid", "*461", () => 80);
    const check = expect(promise).rejects.toThrow("O Issabel não confirmou a alteração");
    await vi.advanceTimersByTimeAsync(6500);
    await check;
    expect(s.session.terminate).toHaveBeenCalledOnce();
  });
});