import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";

const mock = vi.hoisted(() => ({
  handlers: new Map<string, (payload: any) => void>(),
  invoke: vi.fn(),
  publish: vi.fn(),
  recover: vi.fn(), save: vi.fn(), close: vi.fn(),
}));

vi.mock("@/lib/native-sip", () => ({
  guardMainClose: async (request: () => void) => { mock.handlers.set("native-close", request); return () => {}; },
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
  winAction: mock.close,
}));
vi.mock("@/lib/shift-recovery", () => ({ recoverShiftCount: mock.recover, saveShiftCount: mock.save }));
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
  mock.recover.mockResolvedValue(null);
  mock.save.mockResolvedValue(undefined);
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
    expect(commands.filter((call) => call.command === "sip_service").map((call) => call.args?.["code"])).toEqual(["*78"]);
    expect(mock.publish).toHaveBeenCalledWith(expect.objectContaining({ ext: "2000", state: "offline", callsAnswered: 0 }));
    expect(localStorage.getItem("shiftDnd")).toBe("1");
    expect(sessionStorage.getItem("shiftActive")).toBeNull();

    fireEvent.change(screen.getByLabelText("Nome do operador"), { target: { value: "Betânia" } });
    fireEvent.click(screen.getByRole("button", { name: "Iniciar plantão" }));
    await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("sip_register", expect.anything()));
    await act(async () => { mock.handlers.get("sip-reg")?.({ state: "registered" }); });
    await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("sip_service", { code: "*79" }));
    expect(localStorage.getItem("shiftDnd")).toBeNull();
    expect(mock.invoke.mock.calls.filter((call) => call[0] === "sip_service").map((call) => call[1]?.code)).toEqual(["*78", "*79"]);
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
    expect(localStorage.getItem("shiftDnd")).toBe("1");
  });
});


describe("proteção e recuperação do plantão", () => {
  it("recupera os atendimentos pelo mesmo nome e ramal sem zerar", async () => {
    sessionStorage.clear();
    localStorage.setItem("shiftRecoveryToken", "existing-token");
    mock.recover.mockResolvedValue(17);
    render(<Page />);
    fireEvent.change(await screen.findByLabelText("Nome do operador"), { target: { value: "Betânia" } });
    fireEvent.click(screen.getByRole("button", { name: "Iniciar plantão" }));
    await waitFor(() => expect(localStorage.getItem("callsAnswered")).toBe("17"));
    expect(mock.recover).toHaveBeenCalledWith("existing-token", "2000", "Betânia");
    expect(mock.save).toHaveBeenCalledWith("existing-token", "2000", "Betânia", 17);
  });
  it("não registra nem zera o contador quando a recuperação falha", async () => {
    sessionStorage.clear();
    localStorage.setItem("shiftRecoveryToken", "existing-token");
    localStorage.setItem("callsAnswered", "17");
    mock.recover.mockRejectedValue(new Error("Sem conexão"));
    render(<Page />);
    fireEvent.change(await screen.findByLabelText("Nome do operador"), { target: { value: "Betânia" } });
    fireEvent.click(screen.getByRole("button", { name: "Iniciar plantão" }));
    await screen.findByText("Error: Sem conexão");
    expect(localStorage.getItem("callsAnswered")).toBe("17");
    expect(mock.invoke).not.toHaveBeenCalledWith("sip_register", expect.anything());
  });
  it("Alt+F4 pede confirmação; cancelar não desconecta, confirmar salva antes de fechar", async () => {
    localStorage.setItem("shiftRecoveryToken", "existing-token");
    localStorage.setItem("callsAnswered", "17");
    await renderRegisteredStation();
    await act(async () => mock.handlers.get("native-close")?.(undefined));
    await screen.findByRole("dialog", { name: "Fechar o Softphone?" });
    fireEvent.click(screen.getByRole("button", { name: "Continuar no Softphone" }));
    expect(mock.close).not.toHaveBeenCalled();
    expect(mock.publish).not.toHaveBeenCalled();
    await act(async () => mock.handlers.get("native-close")?.(undefined));
    fireEvent.click(screen.getByRole("button", { name: "Salvar e fechar" }));
    await waitFor(() => expect(mock.close).toHaveBeenCalledWith("close"));
    expect(mock.save).toHaveBeenLastCalledWith("existing-token", "2000", "Betânia", 17);
    expect(mock.save.mock.invocationCallOrder.at(-1)).toBeLessThan(mock.close.mock.invocationCallOrder.at(-1)!);
  });
  it("encerrar explicitamente invalida a recuperação", async () => {
    localStorage.setItem("shiftRecoveryToken", "existing-token");
    await renderRegisteredStation();
    fireEvent.click(screen.getByRole("button", { name: "Encerrar plantão" }));
    await screen.findByText("Plantão encerrado");
    expect(mock.save).toHaveBeenCalledWith("existing-token", "2000", "Betânia", 0, true);
    expect(localStorage.getItem("shiftRecoveryToken")).toBeNull();
  });
});


it("preserva o contador legado na primeira atualização para o mesmo operador", async () => {
  sessionStorage.clear();
  localStorage.setItem("callsAnswered", "23");
  render(<Page />);
  fireEvent.change(await screen.findByLabelText("Nome do operador"), { target: { value: "Betânia" } });
  fireEvent.click(screen.getByRole("button", { name: "Iniciar plantão" }));
  await waitFor(() => expect(localStorage.getItem("shiftRecoveryMigrated")).toBe("1"));
  expect(localStorage.getItem("callsAnswered")).toBe("23");
  expect(mock.save).toHaveBeenCalledWith(expect.any(String), "2000", "Betânia", 23);
});

it("bloqueia fechar quando há chamada em andamento", async () => {
  await renderRegisteredStation();
  await act(async () => mock.handlers.get("sip-call")?.({ id: "active-one", state: "calling", peer: "180402" }));
  await act(async () => mock.handlers.get("native-close")?.(undefined));
  await screen.findByText("Há chamada em andamento. Termine o atendimento antes de fechar.");
  expect(screen.getByRole("button", { name: "Salvar e fechar" })).toBeDisabled();
  expect(mock.close).not.toHaveBeenCalled();
});
