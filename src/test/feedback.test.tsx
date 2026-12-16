import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mock.rpc } }));

import { FeedbackButton, FeedbackInboxModal } from "@/components/feedback-ui";
import { feedbackInputError, parseSoftphoneFeedback } from "@/lib/feedback";

const row = {
  id: "feedback-1",
  ext: "2106",
  operator_name: "SAC",
  kind: "problem",
  message: "O nome não apareceu na segunda linha.",
  app_version: "0.8.7",
  status: "new",
  created_at: "2026-12-16T10:00:00.000Z",
  read_at: null,
};

afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe("feedback e melhorias do Softphone", () => {
  it("valida a mensagem e interpreta somente os tipos e estados previstos", () => {
    expect(feedbackInputError("2106", "")).not.toBe("");
    expect(feedbackInputError("", "Sugestão")).not.toBe("");
    expect(feedbackInputError("2106", "Sugestão")).toBe("");
    expect(parseSoftphoneFeedback(row)).toMatchObject({ id: "feedback-1", ext: "2106", operatorName: "SAC", kind: "problem", status: "new" });
    expect(parseSoftphoneFeedback({ ...row, kind: "other" })).toBeNull();
    expect(parseSoftphoneFeedback({ ...row, status: "archived" })).toBeNull();
  });

  it("envia operador, ramal, tipo, mensagem e versão pela estação", async () => {
    mock.rpc.mockResolvedValue({ data: "feedback-1", error: null });
    render(<FeedbackButton ownExt="2106" ownName="SAC" appVersion="0.8.7" />);
    fireEvent.click(screen.getByRole("button", { name: "Enviar feedback ou melhoria" }));
    fireEvent.click(screen.getByRole("button", { name: "Problema" }));
    fireEvent.change(screen.getByLabelText("Mensagem do feedback"), { target: { value: "O nome não apareceu." } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar à supervisão" }));
    await screen.findByText("Obrigado! Sua mensagem foi enviada à supervisão.");
    expect(mock.rpc).toHaveBeenCalledWith("submit_softphone_feedback", {
      p_ext: "2106",
      p_operator_name: "SAC",
      p_kind: "problem",
      p_message: "O nome não apareceu.",
      p_app_version: "0.8.7",
    });
  });

  it("exige PIN para abrir e permite marcar uma mensagem como lida", async () => {
    mock.rpc.mockImplementation(async (name: string, args: Record<string, string>) => {
      if (name === "list_softphone_feedback") {
        return args["p_pin"] === "1234" ? { data: [row], error: null } : { data: null, error: { message: "PIN inválido" } };
      }
      if (name === "mark_softphone_feedback_read") return { data: true, error: null };
      return { data: null, error: null };
    });
    const changed = vi.fn();
    render(<FeedbackInboxModal onClose={vi.fn()} onChanged={changed} />);
    fireEvent.change(screen.getByLabelText("PIN para feedbacks"), { target: { value: "0000" } });
    fireEvent.click(screen.getByRole("button", { name: "Abrir feedbacks" }));
    await screen.findByText("PIN incorreto.");
    expect(screen.queryByText(row.message)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("PIN para feedbacks"), { target: { value: "1234" } });
    fireEvent.click(screen.getByRole("button", { name: "Abrir feedbacks" }));
    await screen.findByText(row.message);
    fireEvent.click(screen.getByRole("button", { name: "Marcar como lido" }));
    await waitFor(() => expect(mock.rpc).toHaveBeenCalledWith("mark_softphone_feedback_read", { p_pin: "1234", p_id: "feedback-1" }));
    expect(changed).toHaveBeenCalled();
    expect(screen.getByText("Lido")).toBeInTheDocument();
  });
});
