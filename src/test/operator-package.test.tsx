import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ submit: vi.fn(), list: vi.fn(), review: vi.fn(), verify: vi.fn(), send: vi.fn(), handlers: new Map<string, (payload: unknown) => void>() }));
vi.mock("@/lib/notice-requests", () => ({ submitNoticeRequest: mock.submit, listNoticeRequests: mock.list, reviewNoticeRequest: mock.review }));
vi.mock("@/lib/cloud-extras", () => ({ verifyCentralPin: mock.verify }));
vi.mock("@/lib/interactions", () => ({ INTERACTION_MAX_PAYLOAD: 160, sendOperatorInteraction: mock.send }));
vi.mock("@/components/emoji-box", () => ({ EmojiBox: ({ onSelect }: { onSelect: (emoji: string) => void }) => <button type="button" onClick={() => onSelect("👍")}>Escolher emoji</button> }));
vi.mock("@/lib/native-sip", () => ({ isNative: () => false, nListen: async (name: string, cb: (p: unknown) => void) => { mock.handlers.set(name, cb); return () => mock.handlers.delete(name); }, nEmit: vi.fn() }));
import { NoticeRequestForm, NoticeRequestReview } from "@/components/notice-requests";
import { OperatorPanelModal } from "@/components/operator-panel";
import { OperatorWindowView } from "@/components/operator-window";

afterEach(() => { cleanup(); vi.clearAllMocks(); mock.handlers.clear(); });
const request = { id: "req1", operator_ext: "2100", operator_name: "Igor", condo_id: "180", message: "Portão em manutenção", status: "pending", created_at: "2026-12-23T17:00:00Z" };
describe("aprovação de avisos", () => {
  it("envia solicitação com identidade do plantão, sem publicar diretamente", async () => {
    mock.list.mockResolvedValue([]); mock.submit.mockResolvedValue(true);
    render(<NoticeRequestForm token="shift-token" />);
    fireEvent.change(screen.getByLabelText("Aviso solicitado ao mural"), { target: { value: request.message } });
    fireEvent.change(screen.getByLabelText("Condomínio da solicitação (opcional)"), { target: { value: "180" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar solicitação" }));
    await screen.findByText("Solicitação enviada. Aguardando aprovação.");
    expect(mock.submit).toHaveBeenCalledWith("shift-token", "180", request.message);
    expect(mock.review).not.toHaveBeenCalled();
  });
  it("não permite aprovar sem PIN confirmado online", async () => {
    mock.verify.mockResolvedValue({ ok: false });
    render(<NoticeRequestReview />);
    fireEvent.change(screen.getByLabelText("PIN para analisar solicitações"), { target: { value: "0000" } });
    fireEvent.click(screen.getByRole("button", { name: "Consultar" }));
    await screen.findByText("Confira o PIN e a conexão para consultar.");
    expect(screen.queryByRole("button", { name: "Aprovar" })).not.toBeInTheDocument();
  });
  it.each([true, false])("supervisão pode analisar a solicitação: aprovação=%s", async (approve) => {
    mock.list.mockResolvedValue([request]); mock.review.mockResolvedValue(true); mock.verify.mockResolvedValue({ ok: true });
    render(<NoticeRequestReview />);
    fireEvent.change(screen.getByLabelText("PIN para analisar solicitações"), { target: { value: "4321" } });
    fireEvent.click(screen.getByRole("button", { name: "Consultar" }));
    fireEvent.click(await screen.findByRole("button", { name: approve ? "Aprovar" : "Recusar" }));
    await waitFor(() => expect(mock.review).toHaveBeenCalledWith("req1", "4321", approve, 8));
  });
});
const props = { ownExt: "2000", ownName: "Igor", cloudItems: { "2001": { ext: "2001", name: "João", state: "idle" as const, since: 1000, receivedAt: 1000, reason: "", aa: true, activeCalls: 0, callsAnswered: 0 } }, aliases: {}, messagingEnabled: true, lastContact: null, activePeer: "", now: 1000, canCall: true, onCall: vi.fn(), onClose: vi.fn() };
describe("painel opcional e emojis", () => {
  it("só destaca quando o operador escolhe; emoji não envia o recado", () => {
    const float = vi.fn();
    render(<OperatorPanelModal {...props} onFloat={float} />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir painel em janela flutuante" }));
    expect(float).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Escolher emoji" }));
    expect(screen.getByLabelText("Mensagem livre para colega")).toHaveValue("👍");
    expect(mock.send).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /João/ })).toBeVisible();
  });
  it("recebe estado ao vivo na janela opcional e permite acoplar", async () => {
    mock.list.mockResolvedValue([]);
    render(<OperatorWindowView />);
    await waitFor(() => expect(mock.handlers.has("operator-state")).toBe(true));
    await act(async () => { mock.handlers.get("operator-state")?.({ ...props, shiftToken: null }); });
    expect(screen.getByRole("button", { name: "Voltar painel para tela principal" })).toBeVisible();
  });
});
