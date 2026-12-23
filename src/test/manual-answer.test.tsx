import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";
const mock = vi.hoisted(() => ({
  handlers: new Map<string, (p: any) => void>(),
  invoke: vi.fn(async (_cmd: string, _args?: unknown) => ({ speaker: 0, mic: 0 })), open: vi.fn(async () => {}), close: vi.fn(async () => {}),
  stop: vi.fn(), ring: vi.fn(),
}));
vi.mock("@/lib/native-sip", () => ({
  guardMainClose: async () => () => {}, isNative: () => true, nInvoke: mock.invoke,
  nListen: async (name: string, cb: (p: any) => void) => { mock.handlers.set(name, cb); return () => mock.handlers.delete(name); },
  nEmit: vi.fn(async () => {}), setOnTop: vi.fn(), flashWindow: vi.fn(), openMonitor: vi.fn(), closeMonitor: vi.fn(),
  openCallWindow: mock.open, closeCallWindow: mock.close, winAction: vi.fn(),
}));
vi.mock("@/lib/cloud-presence", () => ({ publishOperatorPresence: vi.fn(), useCloudPresenceMonitor: () => ({ items: {}, live: false }), useCloudPresencePublisher: vi.fn() }));
vi.mock("@/lib/team-board", () => ({ useTeamNotices: () => [], useTeamSettings: () => ({ messagingEnabled: true }) }));
vi.mock("@/lib/cloud-extras", () => ({ verifyCentralPin: async () => ({ ok: true }), reportAaDisabled: vi.fn(), reportSosCall: vi.fn(), recordLastContact: vi.fn(), useLastContact: () => null }));
vi.mock("@/lib/interactions", () => ({ acknowledgeInteraction: vi.fn(), useOperatorInteractions: vi.fn() }));
vi.mock("@/lib/sounds", () => ({ keyTone: vi.fn(), incomingAlert: vi.fn(), startTraditionalRing: mock.ring, busyAlert: vi.fn(), nudgeAlert: vi.fn(), messageAlert: vi.fn(), reactionAlert: vi.fn() }));
import { Route } from "@/routes/index";
const Page = Route.options.component as ComponentType;
beforeEach(() => {
  vi.spyOn(Route, "useSearch").mockReturnValue({});
  mock.ring.mockReturnValue(mock.stop);
  localStorage.setItem("sipcfg", JSON.stringify({ user: "2106", domain: "example.invalid", login: "2106", password: "", ws: "" }));
  localStorage.setItem("operatorName", "SAC");
  sessionStorage.setItem("shiftActive", "1");
});
afterEach(() => { cleanup(); mock.handlers.clear(); vi.clearAllMocks(); vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); });
async function startManualCall() {
  render(<Page />);
  await waitFor(() => expect(mock.handlers.has("sip-call")).toBe(true));
  await act(async () => { mock.handlers.get("sip-reg")?.({ state: "registered" }); });
  fireEvent.click(screen.getByRole("button", { name: /Atend. auto/ }));
  fireEvent.change(screen.getByLabelText("PIN", { exact: true }), { target: { value: "1234" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
  await waitFor(() => expect(screen.queryByLabelText("PIN", { exact: true })).not.toBeInTheDocument());
  mock.close.mockClear();
  await act(async () => { mock.handlers.get("sip-call")?.({ id: "incoming1", state: "incoming", peer: "180702" }); });
}
describe("atendimento manual do SAC", () => {
  it("abre a janela mesmo no modo chamada única, toca, atende e mantém rediscagem ao terminar", async () => {
    await startManualCall();
    expect(mock.ring).toHaveBeenCalledWith(100);
    expect(mock.open).toHaveBeenCalledWith(true);
    await act(async () => { mock.handlers.get("call-action")?.({ type: "answer", id: "incoming1" }); });
    expect(mock.stop).toHaveBeenCalled();
    expect(mock.invoke).toHaveBeenCalledWith("sip_answer", { callId: "incoming1" });
    await act(async () => { mock.handlers.get("sip-call")?.({ id: "incoming1", state: "active" }); });
    expect(mock.close).not.toHaveBeenCalled();
    await act(async () => { mock.handlers.get("sip-call")?.({ id: "incoming1", state: "ended" }); });
    expect(mock.close).not.toHaveBeenCalled();
    expect(mock.open).toHaveBeenCalledWith(true);
    await act(async () => { mock.handlers.get("call-action")?.({ type: "dismissResult" }); });
    expect(mock.close).toHaveBeenCalled();
  });
  it("recusar interrompe o toque e solicita encerrar a chamada", async () => {
    await startManualCall();
    await act(async () => { mock.handlers.get("call-action")?.({ type: "hangup", id: "incoming1" }); });
    expect(mock.stop).toHaveBeenCalled();
    expect(mock.invoke).toHaveBeenCalledWith("sip_hangup", { callId: "incoming1" });
  });
});
