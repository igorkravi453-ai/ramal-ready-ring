import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mock.rpc } }));
import { residentInputError, residentLabel, residentPeer, useResidentContact } from "@/lib/resident-contacts";
import { ResidentDirectory } from "@/components/resident-directory";
const patricia = { peer: "180702", name: "Patrícia", condo: "Nowall", apartment: "702", updated_at: "2026-12-15T12:00:00Z" };
afterEach(() => { cleanup(); vi.resetAllMocks(); });
describe("agenda de moradores", () => {
  it("identifica nome, condomínio e apartamento sem mudar o ramal e exclui códigos de serviço", () => {
    expect(residentLabel(patricia)).toBe("Patrícia · Nowall · Apto 702");
    expect(residentPeer("180702")).toBe("180702");
    expect(residentPeer("*2")).toBe("");
    expect(residentInputError(patricia)).toBe("");
    expect(residentInputError({ ...patricia, peer: "*78" })).not.toBe("");
    expect(residentInputError({ ...patricia, name: " " })).not.toBe("");
  });
  it("identifica automaticamente somente o número exato, sem PIN nem acesso à lista", async () => {
    mock.rpc.mockResolvedValue({ data: [patricia], error: null });
    const hook = renderHook(() => useResidentContact("180702"));
    await waitFor(() => expect(hook.result.current?.name).toBe("Patrícia"));
    expect(mock.rpc).toHaveBeenCalledWith("identify_resident_contact", { p_peer: "180702" });
    expect(mock.rpc).not.toHaveBeenCalledWith("list_resident_contacts", expect.anything());
  });
  it("não mostra o morador anterior enquanto consulta outro ramal", async () => {
    let finish: (value: unknown) => void = () => {};
    mock.rpc.mockResolvedValueOnce({ data: [patricia], error: null }).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const hook = renderHook(({ peer }) => useResidentContact(peer), { initialProps: { peer: "180702" } });
    await waitFor(() => expect(hook.result.current?.name).toBe("Patrícia"));
    hook.rerender({ peer: "180703" });
    expect(hook.result.current).toBeNull();
    await act(async () => finish({ data: [{ ...patricia, peer: "180703", name: "Ana" }], error: null }));
    expect(hook.result.current?.name).toBe("Ana");
  });
  it("bloqueia cadastro com PIN inválido e permite salvar só depois da validação", async () => {
    mock.rpc.mockImplementation(async (name: string, args: Record<string, string>) => {
      if (name === "verify_team_pin") return { data: args["p_pin"] === "4321", error: null };
      if (name === "list_resident_contacts") return { data: [patricia], error: null };
      return { data: patricia, error: null };
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const authorized = vi.fn();
    render(<QueryClientProvider client={client}><ResidentDirectory onClose={vi.fn()} onDial={vi.fn()} canDial={false} onAuthorized={authorized} /></QueryClientProvider>);
    fireEvent.change(screen.getByLabelText("PIN da supervisão", { exact: true }), { target: { value: "0000" } });
    fireEvent.click(screen.getByRole("button", { name: "Abrir agenda" }));
    await screen.findByText("PIN incorreto ou conexão indisponível.");
    expect(screen.queryByRole("button", { name: "Novo contato" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("PIN da supervisão", { exact: true }), { target: { value: "4321" } });
    fireEvent.click(screen.getByRole("button", { name: "Abrir agenda" }));
    fireEvent.click(await screen.findByRole("button", { name: "Novo contato" }));
    fireEvent.change(screen.getByLabelText("Ramal do morador"), { target: { value: "180703" } });
    fireEvent.change(screen.getByLabelText("Nome do morador"), { target: { value: "Ana" } });
    fireEvent.change(screen.getByLabelText("Condomínio"), { target: { value: "Nowall" } });
    fireEvent.change(screen.getByLabelText("Apartamento"), { target: { value: "703" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar contato" }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("save_resident_contact", { p_pin: "4321", p_peer: "180703", p_name: "Ana", p_condo: "Nowall", p_apartment: "703" }));
    expect(authorized).toHaveBeenCalledWith("4321");
  });
});