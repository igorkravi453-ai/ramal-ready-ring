import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";
import type { CloudPresence } from "@/lib/softphone";

const mock = vi.hoisted(() => ({
  items: {} as Record<string, CloudPresence>,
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
vi.mock("@/lib/shift-recovery", () => ({ recoverShiftCount: mock.recover, saveShiftCount: mock.save, withShiftDeadline: async (operation: Promise<unknown>) => operation, createShiftTransfer: vi.fn(async () => "7462"), claimShiftTransfer: vi.fn(async () => 27) }));
vi.mock("@/lib/cloud-presence", () => ({
  publishOperatorPresence: mock.publish,
  useCloudPresenceMonitor: () => ({ items: mock.items, live: true }),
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
  mock.items = {};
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
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar encerramento" }));
    await screen.findByText("Plantão encerrado");

    const commands = mock.invoke.mock.calls.map((call) => ({ command: call[0] as string, args: call[1] as Record<string, unknown> | undefined }));
    const dndIndex = commands.findIndex((call) => call.command === "sip_set_dnd" && call.args?.["enabled"] === true);
    const serviceIndex = commands.findIndex((call) => call.command === "sip_service" && call.args?.["code"] === "*78");
    const unregisterIndex = commands.findIndex((call) => call.command === "sip_unregister");
    expect(dndIndex).toBeGreaterThanOrEqual(0);
    expect(serviceIndex).toBeGreaterThan(dndIndex);
    expect(unregisterIndex).toBeGreaterThan(serviceIndex);
    expect(commands.filter((call) => call.command === "sip_service").map((call) => call.args?.["code"])).toEqual(["*461", "*78"]);
    expect(mock.publish).toHaveBeenCalledWith(expect.objectContaining({ ext: "2000", state: "offline", callsAnswered: 0 }));
    expect(localStorage.getItem("shiftDnd")).toBe("1");
    expect(sessionStorage.getItem("shiftActive")).toBeNull();

    fireEvent.change(screen.getByLabelText("Nome do operador"), { target: { value: "Betânia" } });
    fireEvent.click(screen.getByRole("button", { name: "Iniciar plantão" }));
    await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("sip_register", expect.anything()));
    await act(async () => { mock.handlers.get("sip-reg")?.({ state: "registered" }); });
    await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("sip_service", { code: "*79" }));
    expect(localStorage.getItem("shiftDnd")).toBeNull();
    expect(mock.invoke.mock.calls.filter((call) => call[0] === "sip_service").map((call) => call[1]?.code)).toEqual(["*461", "*78", "*79", "*462"]);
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
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar encerramento" }));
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
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar encerramento" }));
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

function serviceCodes() {
  return mock.invoke.mock.calls.filter((call) => call[0] === "sip_service").map((call) => call[1]?.code);
}

it.each(["*461", "*462"])("não disca manualmente %s nem registra uma chamada", async (code) => {
  await renderRegisteredStation();
  fireEvent.change(screen.getByLabelText("Número", { exact: true }), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "Ligar" }));
  await screen.findByText("Use os controles de pausa do Softphone.");
  expect(mock.invoke.mock.calls.filter(([command]) => command === "sip_call" || command === "sip_service")).toEqual([]);
  expect(screen.getByLabelText("Número", { exact: true })).toHaveValue("");
});

it.each(["Água", "Alimentação", "Banheiro", "Descanso", "Intervalo"])("pausa %s e retorna sem esquecer a fila", async (reason) => {
  await renderRegisteredStation();
  fireEvent.click(screen.getByRole("button", { name: "DND OFF" }));
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${reason} `) }));
  await waitFor(() => expect(serviceCodes()).toEqual(["*461", "*78"]));
  expect(localStorage.getItem("queuePausePending")).toBe("1");
  await waitFor(() => expect(screen.getByRole("button", { name: "Sair" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Sair" }));
  await waitFor(() => expect(serviceCodes()).toEqual(["*461", "*78", "*79", "*462"]));
  expect(localStorage.getItem("queuePausePending")).toBeNull();
  expect(localStorage.getItem("dnd")).toBe("0");
});

it("Atendimento permite discar e não envia pausa de fila", async () => {
  await renderRegisteredStation();
  fireEvent.click(screen.getByRole("button", { name: "DND OFF" }));
  fireEvent.click(screen.getByRole("button", { name: "Atendimento No posto" }));
  await waitFor(() => expect(serviceCodes()).toEqual(["*78"]));
  fireEvent.change(screen.getByLabelText("Número", { exact: true }), { target: { value: "180402" } });
  fireEvent.click(screen.getByRole("button", { name: "Ligar" }));
  await waitFor(() => expect(mock.invoke).toHaveBeenCalledWith("sip_call", { target: "180402" }));
  expect(localStorage.getItem("queuePausePending")).toBeNull();
});

it("retorno recusado mantém DND e pendência até retry confirmado", async () => {
  localStorage.setItem("dnd", "1");
  localStorage.setItem("dndReason", "Intervalo");
  localStorage.setItem("queuePausePending", "1");
  await renderRegisteredStation();
  mock.invoke.mockImplementation(async (command: string, args: any) => {
    if (command === "sip_service" && args.code === "*462") throw new Error("timeout");
    return command === "sip_audio_levels" ? { speaker: 0, mic: 0 } : undefined;
  });
  fireEvent.click(screen.getByRole("button", { name: "Sair" }));
  await screen.findByText(/O Issabel não confirmou a alteração/);
  expect(localStorage.getItem("dnd")).toBe("1");
  expect(localStorage.getItem("queuePausePending")).toBe("1");
  mock.invoke.mockImplementation(async (command: string) => command === "sip_audio_levels" ? { speaker: 0, mic: 0 } : undefined);
  fireEvent.click(screen.getByRole("button", { name: "Sair" }));
  await waitFor(() => expect(localStorage.getItem("dnd")).toBe("0"));
  expect(serviceCodes()).toEqual(["*79", "*462", "*79", "*462"]);
  expect(localStorage.getItem("queuePausePending")).toBeNull();
});

it("ao reabrir após fechamento automático retoma fila pendente", async () => {
  localStorage.setItem("shiftDnd", "1");
  localStorage.setItem("queuePausePending", "1");
  localStorage.setItem("dnd", "1");
  await renderRegisteredStation();
  await waitFor(() => expect(localStorage.getItem("queuePausePending")).toBeNull());
  expect(localStorage.getItem("shiftDnd")).toBeNull();
  expect(localStorage.getItem("dnd")).toBe("0");
});

it.each([null, "0", "1"])("pausa por padrão com preferência antiga %s, sem confirmar configurações", async (legacy) => {
  if (legacy !== null) localStorage.setItem("queueCommandsConfirmed", legacy);
  await renderRegisteredStation();
  fireEvent.click(screen.getByRole("button", { name: "DND OFF" }));
  fireEvent.click(screen.getByRole("button", { name: "Banheiro Fora da sala" }));
  await waitFor(() => expect(serviceCodes()).toEqual(["*461", "*78"]));
  expect(localStorage.getItem("dnd")).toBe("1");
  expect(localStorage.getItem("queuePausePending")).toBe("1");
  await waitFor(() => expect(screen.getByRole("button", { name: "Sair" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Sair" }));
  await waitFor(() => expect(serviceCodes()).toEqual(["*461", "*78", "*79", "*462"]));
  expect(localStorage.getItem("dnd")).toBe("0");
  expect(localStorage.getItem("queuePausePending")).toBeNull();
});

it("reabrir preserva pausa manual e sua pendência sem despausar sozinho", async () => {
  localStorage.setItem("dnd", "1");
  localStorage.setItem("dndReason", "Banheiro");
  localStorage.setItem("queuePausePending", "1");
  await renderRegisteredStation();
  expect(serviceCodes()).toEqual([]);
  expect(localStorage.getItem("dnd")).toBe("1");
  expect(localStorage.getItem("queuePausePending")).toBe("1");
  fireEvent.click(screen.getByRole("button", { name: "Sair" }));
  await waitFor(() => expect(localStorage.getItem("queuePausePending")).toBeNull());
  expect(serviceCodes()).toEqual(["*79", "*462"]);
});

it("pedir encerramento e cancelar não encerra nem desconecta", async () => {
  await renderRegisteredStation();
  fireEvent.click(screen.getByRole("button", { name: "Encerrar plantão" }));
  await screen.findByRole("dialog", { name: "Tem certeza que deseja encerrar o plantão?" });
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(mock.invoke).not.toHaveBeenCalledWith("sip_unregister");
  expect(sessionStorage.getItem("shiftActive")).toBe("1");
});

it("uma chamada só conta uma vez e somente após cinco segundos conectada", async () => {
  localStorage.setItem("callsAnswered", "0");
  await renderRegisteredStation();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  try {
    await act(async () => {
      mock.handlers.get("sip-call")?.({ id: "short", peer: "180001", state: "incoming" });
      mock.handlers.get("sip-call")?.({ id: "short", peer: "180001", state: "active" });
      await vi.advanceTimersByTimeAsync(4999);
      mock.handlers.get("sip-call")?.({ id: "short", state: "ended" });
    });
    expect(localStorage.getItem("callsAnswered")).toBe("0");
    await act(async () => {
      mock.handlers.get("sip-call")?.({ id: "long", peer: "180002", state: "incoming" });
      mock.handlers.get("sip-call")?.({ id: "long", peer: "180002", state: "active" });
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(localStorage.getItem("callsAnswered")).toBe("1");
    await act(async () => {
      mock.handlers.get("sip-call")?.({ id: "long", state: "held" });
      mock.handlers.get("sip-call")?.({ id: "long", state: "active" });
      await vi.advanceTimersByTimeAsync(5000);
      mock.handlers.get("sip-call")?.({ id: "long", state: "ended" });
    });
    expect(localStorage.getItem("callsAnswered")).toBe("1");
  } finally { vi.useRealTimers(); }
});

it("recusa identificação com números sem registrar o ramal", async () => {
  sessionStorage.clear(); render(<Page />);
  fireEvent.change(await screen.findByLabelText("Nome do operador"), { target: { value: "Igor 2100" } });
  fireEvent.click(screen.getByRole("button", { name: "Iniciar plantão" }));
  await screen.findByText(/Use somente seu nome/);
  expect(mock.invoke).not.toHaveBeenCalledWith("sip_register", expect.anything());
});


it("prioriza o nome atual nos dois avisos de fora da sala apesar do apelido antigo", async () => {
  const now = Date.now();
  mock.items = { "2100": { ext: "2100", name: "Matheus", state: "dnd", reason: "Alimentação", aa: true, activeCalls: 0, callsAnswered: 0, since: now - 60000, receivedAt: now } };
  localStorage.setItem("stationAliases", JSON.stringify({ "2100": "Lider Kelvin" }));
  await renderRegisteredStation();
  expect(screen.getByText(/Fora da sala:/)).toHaveTextContent("Matheus");
  expect(screen.queryByText(/Lider Kelvin/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "DND OFF" }));
  const notice = await screen.findByRole("alert");
  expect(notice).toHaveTextContent("Matheus já está fora da sala");
  expect(notice).not.toHaveTextContent("Lider Kelvin");
});
