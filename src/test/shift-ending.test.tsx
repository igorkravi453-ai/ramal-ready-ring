import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (payload: any) => void>(),
  invoke: vi.fn(),
  publish: vi.fn(),
}));

vi.mock("@/lib/native-sip", () => ({
  isNative: () => true,
  nInvoke: mock.invoke,
  nListen: async (name: string, callback: (payload: any) => void) => { mock.handlers.set(name, callback); return () => mock.handlers.delete(name); },
  nEmit: vi.fn(async () => {}),
  setOnTop: vi.fn(),
  flashWindow: vi.fn(),
  openMonitor: vi.fn(),
  closeMonitor: vi.fn(),
  openCallWindow: vi.fn(),
  closeCallWindow: vi.fn(),
  winAction: vi.fn(),
}));
vi.mock("@/lib/cloud-presence", () => ({
  publishOperatorPresence: mock.publish,
  useCloudPresenceMonitor: () => ({ items: {}, live: false }),
  useCloudPresencePublisher: vi.fn(),
}));
vi.mock("@/lib/team-board", () => ({ useTeamNotices: () => [], useTeamSettings: () => ({ messagingEnabled: true }) }));
vi.mock("@/lib/cloud-extras", () => ({
  verifyCentralPin: async () => ({ ok: true }),
  reportAaDisabled: vi.fn(),
  reportSosCall: vi.fn(),
  recordLastContact: vi.fn(),
  useLastContact: () => null,
}));
vi.mock("@/lib/interactions", () => ({ acknowledgeInteraction: vi.fn(), useOperatorInteractions: vi.fn() }));
vi.mock("@/lib/sounds", () => ({
  keyTone: vi.fn(), incomingAlert: vi.fn(), startTraditionalRing: vi.fn(), busyAlert: vi.fn(),
  nudgeAlert: vi.fn(), messageAlert: vi.fn(), reactionAlert: vi.fn(),
}));

import { Route } from "@/routes/index";
const Page = Route.options.component as ComponentType;

beforeEach(() => {
  vi.spyOn(Route, "useSearch").mockReturnValue({});
  mock.invoke.mockImplementation(async (command: string) => command === "sip_unregister" ? true : command === "sip_audio_levels" ? { speaker: 0, mic: 0 } : undefined);
  localStorage.setItem("sipcfg", JSON.stringify({ user: "2000", domain: "example.invalid", login: "2000", password: "", ws: "" }));
  localStorage.setItem("operatorName", "Betânia");
  sessionStorage.setItem("shiftActive", "1");
});

afterEach(() => {
  cleanup();
  mock.handlers.clear();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

async function renderRegisteredStation() {
  render(<Page />);
  await waitFor(() => expect(mock.handlers.has("sip-reg")).toBe(true));
  await act(async () => { mock.handlers.get("sip-reg")?.({ state: "registered" }); });
  await screen.findByRole("button", { name: "Encerrar plantão" });
  mock.invoke.mockClear();
  mock.publish.mockClear();
}

describe("encerramento e retomada do plantão", () => {
  it("recusa chamadas, confirma *78, desregistra e remove somente o DND automático ao voltar", async () => {
    await renderRegisteredStation();
    fireEvent.click(screen.getByRole("button", { name: "Encerrar plantão" }));
    await screen.findByText("Plantão encerrado");

    const commands = mock.invoke.mock.calls.map((call) => ({ command: call[0] as string, args: call[1] as Record<string, unknown> | undefined }));
    const dndIndex = commands.findIndex((call) => call.command === "sip_set_dnd" && call.args?.["enabled"] === true);
    const serviceIndex = commands.findIndex((call) => call.command === "sip_service" && call.args?.["code"] === "*78");
    const unregisterIndex = commands.findIndex((call) => call.command === "sip_unregister");
    expect(dndIndex).toBeGreaterThanOrEqual(0);
    expect(serviceIndex).toBeGreaterThan(dndIndex);
    expect(unregisterIndex).toBeGreaterThan(serviceIndex);
    expect(mock.publish).toHaveBeenCalledWith(expect.objectContaining({ ext: "2000", state: "offline", callsAnswered: 0 }));
    expect(localStorage.getItem("shiftDnd")).toBe("1");
    expect(sessionStorage.getItem("shiftActive")).toBeNull();

    fireEvent.change(screen.getByLabelText("Nome do operador"), { target: { value: "Betânia" } });
    fireEvent.click(screen.getByRole("button", { name: "Iniciar plantão" }));
    await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("sip_register", expect.anything()));
    await act(async () => { mock.handlers.get("sip-reg")?.({ state: "registered" }); });
    await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("sip_service", { code: "*79" }));
    expect(localStorage.getItem("shiftDnd")).toBeNull();
  });

  it("encerre localmente e mostra aviso quando o Issabel não confirma *78", async () => {
    await renderRegisteredStation();
    mock.invoke.mockImplementation(async (command: string) => {
      if (command === "sip_service") throw new Error("sem confirmação");
      if (command === "sip_unregister") return true;
      if (command === "sip_audio_levels") return { speaker: 0, mic: 0 };
      return undefined;
    });
    fireEvent.click(screen.getByRole("button", { name: "Encerrar plantão" }));
    await screen.findByText(/Plantão encerrado no aplicativo, mas o Issabel não confirmou/);
    expect(mock.publish).toHaveBeenCalledWith(expect.objectContaining({ state: "offline" }));
    expect(localStorage.getItem("shiftDnd")).toBeNull();
  });
});
