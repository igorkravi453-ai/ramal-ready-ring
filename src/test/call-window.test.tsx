import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const nativeMock = vi.hoisted(() => {
  const handlers = new Map<string, (event: { payload: unknown }) => void>();
  let resizeCb: ((event: { payload: { width: number; height: number } }) => void) | null = null;
  const win = {
    label: "call",
    scaleFactor: vi.fn(async () => 1),
    outerPosition: vi.fn(async () => ({ x: 400, y: 200 })),
    outerSize: vi.fn(async () => ({ width: 420, height: 310 })),
    setSize: vi.fn(async (_size: unknown) => {}),
    setPosition: vi.fn(async (_pos: unknown) => {}),
    setAlwaysOnTop: vi.fn(async (_on: boolean) => {}),
    onMoved: vi.fn(async () => () => {}),
    onResized: vi.fn(async (cb: (event: { payload: { width: number; height: number } }) => void) => {
      resizeCb = cb;
      return () => { resizeCb = null; };
    }),
  };
  return { handlers, win, getResizeCb: () => resizeCb, emit: vi.fn(async () => {}) };
});

vi.mock("@/lib/native-sip", () => ({
  isNative: () => true,
  nEmit: nativeMock.emit,
  nListen: async (name: string, cb: (payload: unknown) => void) => {
    nativeMock.handlers.set(name, (e) => cb(e.payload));
    return () => nativeMock.handlers.delete(name);
  },
  setOnTop: vi.fn(async () => {}),
  winAction: vi.fn(),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => nativeMock.win,
  currentMonitor: async () => ({ workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } } }),
  PhysicalPosition: class { constructor(public x: number, public y: number) {} },
  PhysicalSize: class { constructor(public width: number, public height: number) {} },
}));

import { CallWindowView, type CallWindowState } from "@/components/call-window";
import { NATIVE_CALL_SIZE_KEY, readCallSize, saveCallSize } from "@/lib/call-position";

const baseState: CallWindowState = {
  calls: [{ id: "c1", peer: "Solar dos Cataventos - Porta Externa (16101)", state: "active", startedAt: Date.now() - 60000 }],
  selectedId: "c1",
  muted: false,
  registered: true,
  ownExt: "2003",
  lastContact: null,
  onTop: true,
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  nativeMock.handlers.clear();
  vi.clearAllMocks();
});

describe("janela flutuante nativa — tamanho automático e preservação manual", () => {
  it("ajusta a altura automaticamente quando aparece Ligar de novo sem tamanho manual salvo", async () => {
    render(<CallWindowView />);
    await waitFor(() => expect(nativeMock.handlers.has("call-state")).toBe(true));

    act(() => nativeMock.handlers.get("call-state")?.({ payload: baseState }));
    await waitFor(() => expect(nativeMock.win.setSize).toHaveBeenCalled());
    const firstCall = nativeMock.win.setSize.mock.calls.at(-1)?.[0] as { width: number; height: number };

    act(() => nativeMock.handlers.get("call-state")?.({
      payload: { ...baseState, result: { peer: "180402", label: "Chamada não atendida", failed: true } },
    }));
    await waitFor(() => expect(nativeMock.win.setSize.mock.calls.length).toBeGreaterThanOrEqual(2));
    const expandedCall = nativeMock.win.setSize.mock.calls.at(-1)?.[0] as { width: number; height: number };
    expect(expandedCall.width).toBe(firstCall.width);
    expect(expandedCall.height).toBeGreaterThan(firstCall.height);
  });

  it("respeita o tamanho salvo manualmente e não sobrescreve quando mudam os cartões", async () => {
    saveCallSize(NATIVE_CALL_SIZE_KEY, { width: 420, height: 310 });
    render(<CallWindowView />);
    await waitFor(() => expect(nativeMock.handlers.has("call-state")).toBe(true));

    act(() => nativeMock.handlers.get("call-state")?.({
      payload: { ...baseState, result: { peer: "180402", label: "Chamada não atendida", failed: true } },
    }));
    await new Promise((r) => setTimeout(r, 30));
    expect(nativeMock.win.setSize).not.toHaveBeenCalled();
    expect(readCallSize(NATIVE_CALL_SIZE_KEY)).toEqual({ width: 420, height: 310 });
  });
});
import { fireEvent } from "@testing-library/react";
import { HoldToSos } from "@/components/call-window";

describe("Pedir apoio isolado", () => {
  it("um toque rápido não envia; segurar envia", async () => {
    const onConfirm = vi.fn();
    const { getByLabelText } = render(<HoldToSos sent={false} onConfirm={onConfirm} />);
    const btn = getByLabelText("Pedir apoio (segure para enviar)");
    fireEvent.pointerDown(btn); fireEvent.pointerUp(btn);
    await new Promise((r) => setTimeout(r, 50));
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.pointerDown(btn);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1), { timeout: 2000 });
  });
});
