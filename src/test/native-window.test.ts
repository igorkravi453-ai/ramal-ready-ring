import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nativeWindow = vi.hoisted(() => {
  const order: string[] = [];
  const action = (name: string) => vi.fn(async () => { order.push(name); });
  return {
    order,
    getByLabel: vi.fn(),
    win: {
      unminimize: action("unminimize"),
      show: action("show"),
      setAlwaysOnTop: action("alwaysOnTop"),
      setFocus: action("focus"),
    },
  };
});

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: { getByLabel: nativeWindow.getByLabel },
}));

import { openCallWindow } from "@/lib/native-sip";

describe("Abrir janela flutuante", () => {
  beforeEach(() => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: {} });
    nativeWindow.getByLabel.mockResolvedValue(nativeWindow.win);
  });

  afterEach(() => {
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
    nativeWindow.order.length = 0;
    vi.clearAllMocks();
  });

  it("desminimiza, exibe, sobe sobre outros aplicativos e só então dá foco", async () => {
    await openCallWindow(true);

    expect(nativeWindow.getByLabel).toHaveBeenCalledWith("call");
    expect(nativeWindow.order).toEqual(["unminimize", "show", "alwaysOnTop", "focus"]);
    expect(nativeWindow.win.setAlwaysOnTop).toHaveBeenCalledWith(true);
  });
});
