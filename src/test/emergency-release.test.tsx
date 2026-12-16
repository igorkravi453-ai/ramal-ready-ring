import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmergencyRelease } from "@/components/emergency-release";

beforeEach(() => {
  vi.stubGlobal("PointerEvent", class extends MouseEvent {
    pointerId: number;
    constructor(type: string, options: PointerEventInit = {}) { super(type, options); this.pointerId = options.pointerId ?? 1; }
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 232 } as DOMRect);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("liberação deliberada de emergência", () => {
  it("não libera por clique nem por um arrasto incompleto", () => {
    const release = vi.fn();
    render(<EmergencyRelease disabled={false} onRelease={release} />);
    const handle = screen.getByRole("button", { name: "Liberação de emergência" });
    fireEvent.click(handle);
    fireEvent.pointerDown(handle, { clientX: 0, pointerId: 1, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 100, pointerId: 1 });
    expect(release).not.toHaveBeenCalled();
  });
  it("exige confirmação depois de arrastar e envia uma única vez", () => {
    const release = vi.fn();
    render(<EmergencyRelease disabled={false} onRelease={release} />);
    const handle = screen.getByRole("button", { name: "Liberação de emergência" });
    fireEvent.pointerDown(handle, { clientX: 0, pointerId: 1, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 200, pointerId: 1 });
    expect(release).not.toHaveBeenCalled();
    fireEvent.pointerUp(handle, { clientX: 200, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 200, pointerId: 1 });
    expect(release).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Tem certeza?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    fireEvent.click(handle);
    expect(release).toHaveBeenCalledTimes(1);
  });
  it("cancelamento e falta de registro impedem liberação", () => {
    const release = vi.fn();
    const { rerender } = render(<EmergencyRelease disabled={false} onRelease={release} />);
    const handle = screen.getByRole("button", { name: "Liberação de emergência" });
    fireEvent.pointerDown(handle, { clientX: 0, pointerId: 1, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 200, pointerId: 1 });
    fireEvent.pointerCancel(handle);
    fireEvent.pointerUp(handle, { clientX: 200, pointerId: 1 });
    rerender(<EmergencyRelease disabled onRelease={release} />);
    fireEvent.keyDown(handle, { key: "End" });
    fireEvent.keyDown(handle, { key: "Enter" });
    expect(release).not.toHaveBeenCalled();
  });
  it("teclado exige preparar com End antes de confirmar com Enter", () => {
    const release = vi.fn();
    render(<EmergencyRelease disabled={false} onRelease={release} />);
    const handle = screen.getByRole("button", { name: "Liberação de emergência" });
    fireEvent.keyDown(handle, { key: "Enter" });
    expect(release).not.toHaveBeenCalled();
    fireEvent.keyDown(handle, { key: "End" });
    fireEvent.keyDown(handle, { key: "Escape" });
    fireEvent.keyDown(handle, { key: "Enter" });
    expect(release).not.toHaveBeenCalled();
    fireEvent.keyDown(handle, { key: "End" });
    fireEvent.keyDown(handle, { key: "Enter" });
    expect(release).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    expect(release).toHaveBeenCalledTimes(1);
  });
  it("Cancelar e Escape fecham o aviso sem enviar o comando", () => {
    const release = vi.fn();
    render(<EmergencyRelease disabled={false} onRelease={release} />);
    const handle = screen.getByRole("button", { name: "Liberação de emergência" });
    fireEvent.keyDown(handle, { key: "End" });
    fireEvent.keyDown(handle, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.keyDown(handle, { key: "Enter" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.keyDown(handle, { key: "End" });
    fireEvent.keyDown(handle, { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(release).not.toHaveBeenCalled();
  });
  it("perder o registro com a confirmação aberta cancela a liberação", () => {
    const release = vi.fn();
    const { rerender } = render(<EmergencyRelease disabled={false} onRelease={release} />);
    const handle = screen.getByRole("button", { name: "Liberação de emergência" });
    fireEvent.keyDown(handle, { key: "End" });
    fireEvent.keyDown(handle, { key: "Enter" });
    const confirm = screen.getByRole("button", { name: "Confirmar" });
    rerender(<EmergencyRelease disabled onRelease={release} />);
    fireEvent.click(confirm);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(release).not.toHaveBeenCalled();
  });
});