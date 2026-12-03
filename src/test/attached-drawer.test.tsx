import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => {
  const handlers = new Map<string, (event: { payload: unknown }) => void>();
  const owner = {
    label: "main", outerPosition: vi.fn(async () => ({ x: 1620, y: 200 })),
    outerSize: vi.fn(async () => ({ width: 300, height: 600 })), scaleFactor: vi.fn(async () => 1),
    isMinimized: vi.fn(async () => false), isAlwaysOnTop: vi.fn(async () => false),
    setSize: vi.fn(), setPosition: vi.fn(),
    onMoved: vi.fn(async (_fn: () => void) => () => {}),
    onResized: vi.fn(async (_fn: () => void) => () => {}),
    onFocusChanged: vi.fn(async (_fn: () => void) => () => {}),
  };
  const panel = { setSize: vi.fn(async (_size: unknown) => {}), setPosition: vi.fn(async (_position: unknown) => {}), show: vi.fn(async () => {}), hide: vi.fn(async () => {}), close: vi.fn(async () => {}) };
  return { handlers, owner, panel, options: vi.fn(), emitTo: vi.fn(async () => {}) };
});
vi.mock("@/lib/native-sip", () => ({ isNative: () => true }));
vi.mock("@/components/operator-panel", () => ({ RankingDrawerPanel: () => null, MuralDrawerPanel: () => null }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => native.owner,
  currentMonitor: async () => ({ workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } } }),
  PhysicalPosition: class { constructor(public x: number, public y: number) {} },
  PhysicalSize: class { constructor(public width: number, public height: number) {} },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => { native.handlers.set(name, handler); return () => native.handlers.delete(name); },
  emitTo: native.emitTo,
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: class {
    setSize = native.panel.setSize; setPosition = native.panel.setPosition;
    show = native.panel.show; hide = native.panel.hide; close = native.panel.close;
    constructor(label: string, options: unknown) { native.options(label, options); }
    async once(_name: string, callback: () => void) { callback(); return () => {}; }
  },
}));
import { AttachedDrawer, type DrawerData } from "@/components/attached-drawer";

const data: DrawerData = { kind: "ranking", cloudItems: {}, aliases: {}, ownExt: "2003", ownCount: 3, now: 1000 };
afterEach(() => { cleanup(); native.handlers.clear(); vi.clearAllMocks(); });

describe("painel lateral nativo", () => {
  it("abre e fecha sem alterar a posição ou o tamanho do softphone", async () => {
    const onClose = vi.fn();
    const view = render(<AttachedDrawer data={data} onEnter={() => {}} onLeave={() => {}} onClose={onClose} onDismiss={() => {}} />);
    await waitFor(() => expect(native.panel.show).toHaveBeenCalled());
    expect(native.panel.setSize).toHaveBeenCalledWith({ width: 224, height: 126 });
    expect(native.panel.setPosition).toHaveBeenCalledWith({ x: 1396, y: 437 });
    expect(native.owner.setSize).not.toHaveBeenCalled();
    expect(native.owner.setPosition).not.toHaveBeenCalled();
    expect(native.options).toHaveBeenCalledWith(expect.stringMatching(/^drawer-main-/), expect.objectContaining({ parent: "main", resizable: false, skipTaskbar: true, decorations: false, transparent: true, shadow: false, focus: false }));
    const callsBeforeTick = native.panel.setSize.mock.calls.length;
    view.rerender(<AttachedDrawer data={{ ...data, now: 2000 }} onEnter={() => {}} onLeave={() => {}} onClose={onClose} onDismiss={() => {}} />);
    expect(native.panel.setSize).toHaveBeenCalledTimes(callsBeforeTick);
    act(() => native.handlers.get("drawer-ready-main")?.({ payload: null }));
    await waitFor(() => expect(native.panel.show).toHaveBeenCalledTimes(2));
    act(() => native.handlers.get("drawer-action-main")?.({ payload: "close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
    await waitFor(() => expect(native.panel.close).toHaveBeenCalled());
    expect(native.handlers.size).toBe(0);
  });
  it("não recria o painel quando o ranking atualiza e permite reabrir sem colisão", async () => {
    const props = { onEnter: () => {}, onLeave: () => {}, onClose: () => {}, onDismiss: () => {} };
    const first = render(<AttachedDrawer data={data} {...props} />);
    await waitFor(() => expect(native.panel.show).toHaveBeenCalled());
    const firstLabel: unknown = native.options.mock.calls[0]?.[0];
    first.rerender(<AttachedDrawer data={{ ...data, ownCount: 4 }} {...props} />);
    expect(native.options).toHaveBeenCalledTimes(1);
    first.unmount();
    render(<AttachedDrawer data={data} {...props} />);
    await waitFor(() => expect(native.options).toHaveBeenCalledTimes(2));
    expect(native.options.mock.calls[1]?.[0]).not.toBe(firstLabel);
    expect(native.owner.setSize).not.toHaveBeenCalled();
  });
});