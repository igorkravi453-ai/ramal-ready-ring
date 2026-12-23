import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/interactions", () => ({ useSupervisorInteractions: () => ({}) }));
vi.mock("@/lib/cloud-extras", () => ({ useSupervisorAlerts: () => ({ alerts: [], dismiss: vi.fn() }) }));
vi.mock("@/lib/feedback", () => ({ useUnreadSoftphoneFeedback: () => ({ unread: 2, refresh: vi.fn() }) }));
vi.mock("@/lib/team-board", () => ({
  setOperatorMessagingEnabled: vi.fn(),
  useTeamNotices: () => [],
  useTeamSettings: () => ({ messagingEnabled: true }),
}));

import { OpsPanel, DEFAULT_SEMAFORO } from "@/components/softphone-ui";
import { WebFloatingCall, type CallWindowState } from "@/components/call-window";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("organizador por pointer events e aviso do mural na janela flutuante", () => {
  it("mostra uma bolinha discreta quando existem feedbacks novos", () => {
    render(<OpsPanel contacts={[]} pres={{}} presSince={{}} now={Date.now()} semaforo={DEFAULT_SEMAFORO} onCall={() => {}} onAdd={() => {}} onRemove={() => {}} registered />);
    expect(screen.getByRole("button", { name: "Abrir feedbacks" })).toBeInTheDocument();
    expect(screen.getByLabelText("2 feedbacks não lidos")).toBeInTheDocument();
  });

  it("reordena estações ao arrastar com pointer events sem depender de HTML5 DnD", () => {
    const onOrderChange = vi.fn();
    const contacts = [
      { id: "1", name: "Estc. 01", ext: "2001", blf: true },
      { id: "2", name: "Estc. 02", ext: "2002", blf: true },
      { id: "3", name: "Estc. 03", ext: "2003", blf: true },
    ];
    const { container } = render(
      <OpsPanel
        contacts={contacts}
        pres={{ "2001": "idle", "2002": "idle", "2003": "idle" }}
        presSince={{}}
        now={Date.now()}
        semaforo={DEFAULT_SEMAFORO}
        onCall={() => {}}
        onAdd={() => {}}
        onRemove={() => {}}
        onOrderChange={onOrderChange}
        registered
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Organizar posições" }));
    const first = container.querySelector('[data-station-ext="2001"]')!;
    const third = container.querySelector('[data-station-ext="2003"]')!;
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: vi.fn(() => third),
    });

    fireEvent.pointerDown(first, { button: 0, clientX: 20, clientY: 20 });
    fireEvent.pointerMove(window, { clientX: 200, clientY: 20 });
    fireEvent.pointerUp(window, { clientX: 200, clientY: 20 });

    expect(onOrderChange).toHaveBeenCalledWith(["2002", "2003", "2001"]);
  });

  it("exibe o aviso do mural do condomínio dentro da janela flutuante e confirma Ciente", () => {
    const onAction = vi.fn();
    const state: CallWindowState = {
      calls: [{ id: "c1", peer: "180402", state: "active", startedAt: Date.now() - 4000 }],
      selectedId: "c1",
      muted: false,
      registered: true,
      ownExt: "2003",
      lastContact: null,
      condoNotice: { id: "n1", condoId: "180", message: "Portão social em manutenção", authorName: "Igor" },
      condoNoticeKey: "c1:n1",
      condoNoticeDismissed: false,
      onTop: true,
    };

    render(<WebFloatingCall state={state} now={Date.now()} onAction={onAction} onDock={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Cond. 180");
    expect(screen.getByRole("alert")).toHaveTextContent("Portão social em manutenção");

    fireEvent.click(screen.getByRole("button", { name: "Ciente do aviso do condomínio" }));
    expect(onAction).toHaveBeenCalledWith({ type: "dismissNotice", key: "c1:n1" });
  });

  it("não deixa o retorno anterior encobrir uma linha em espera", () => {
    const state: CallWindowState = {
      calls: [{ id: "c1", peer: "180000", state: "held", startedAt: Date.now() - 12000 }],
      selectedId: "c1",
      result: { peer: "180402", label: "Chamada não atendida", failed: true },
      muted: false,
      registered: true,
      ownExt: "2003",
      lastContact: null,
      onTop: true,
    };

    const onAction = vi.fn();
    render(<WebFloatingCall state={state} now={Date.now()} onAction={onAction} onDock={() => {}} />);
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(onAction).toHaveBeenCalledWith({ type: "dial", target: "180402" });
    fireEvent.click(screen.getByRole("button", { name: "Fechar resultado da chamada" }));
    expect(onAction).toHaveBeenCalledWith({ type: "dismissResult" });
    expect(screen.getByText("180000")).toBeVisible();
  });

  it("mostra o retorno somente quando não existe nenhuma chamada", () => {
    const onAction = vi.fn();
    const state: CallWindowState = {
      calls: [],
      selectedId: null,
      result: { peer: "180402", label: "Chamada não atendida", failed: true },
      muted: false,
      registered: true,
      ownExt: "2003",
      lastContact: null,
      onTop: true,
    };

    render(<WebFloatingCall state={state} now={Date.now()} onAction={onAction} onDock={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(onAction).toHaveBeenCalledWith({ type: "dial", target: "180402" });
    fireEvent.click(screen.getByRole("button", { name: "Fechar resultado da chamada" }));
    expect(onAction).toHaveBeenCalledWith({ type: "dismissResult" });
  });
});
it("edita sem preencher nome anterior e mantém apenas o nome novo", () => {
  const onRename = vi.fn();
  const contacts = [{ id: "one", name: "Sub Lider", operatorName: "João", ext: "2100", blf: true }];
  const props = { contacts, pres: { "2100": "idle" as const }, presSince: {}, now: Date.now(), semaforo: DEFAULT_SEMAFORO, onCall: vi.fn(), onAdd: vi.fn(), onRemove: vi.fn(), onRename, registered: true };
  const { unmount } = render(<OpsPanel {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Renomear João" }));
  const field = screen.getByRole("textbox");
  expect(field).toHaveValue("");
  fireEvent.change(field, { target: { value: "Igor" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(onRename).toHaveBeenCalledWith("2100", "Igor");
  expect(screen.getByRole("button", { name: "Renomear Igor" })).toBeInTheDocument();
  unmount();
  render(<OpsPanel {...props} />);
  expect(screen.getByRole("button", { name: "Renomear Igor" })).toBeInTheDocument();
  localStorage.removeItem("stationNameOverrides");
});
