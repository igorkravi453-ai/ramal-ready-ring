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
  it("libera uma vez ao arrastar até o fim e soltar", () => {
    const release = vi.fn();
    render(<EmergencyRelease disabled={false} onRelease={release} />);
    const handle = screen.getByRole("button", { name: "Liberação de emergência" });
    fireEvent.pointerDown(handle, { clientX: 0, pointerId: 1, button: 0 });
    fireEvent.pointerMove(handle, { clientX: 200, pointerId: 1 });
    expect(release).not.toHaveBeenCalled();
    fireEvent.pointerUp(handle, { clientX: 200, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 200, pointerId: 1 });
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
    expect(release).toHaveBeenCalledTimes(1);
  });
});