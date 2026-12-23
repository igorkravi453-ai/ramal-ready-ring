import { useEffect, useState } from "react";
import { OperatorPanelModal } from "@/components/operator-panel";
import { isNative, nEmit, nListen } from "@/lib/native-sip";
import { clampCallPosition, readCallPosition, saveCallPosition } from "@/lib/call-position";
import type { CloudPresence } from "@/lib/softphone";
import type { LastContact } from "@/lib/cloud-extras";

export type OperatorPanelState = { ownExt: string; ownName: string; cloudItems: Record<string, CloudPresence>; aliases: Record<string, string>; messagingEnabled: boolean; lastContact: LastContact | null; activePeer: string; now: number; canCall: boolean; shiftToken: string | null };

export async function openOperatorWindow() {
  if (!isNative()) return;
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const existing = await WebviewWindow.getByLabel("operator");
  if (existing) { await existing.unminimize(); await existing.show(); await existing.setFocus(); return; }
  new WebviewWindow("operator", { url: "/?view=operator", title: "Painel do Operador", width: 370, height: 570, minWidth: 300, minHeight: 480, resizable: true, decorations: false, alwaysOnTop: true, dragDropEnabled: false });
}
export async function closeOperatorWindow() {
  if (!isNative()) return;
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  await (await WebviewWindow.getByLabel("operator"))?.close();
}
export function OperatorWindowView() {
  const [state, setState] = useState<OperatorPanelState | null>(null);
  useEffect(() => {
    let disposed = false;
    let off: (() => void) | undefined;
    void nListen<OperatorPanelState>("operator-state", setState).then((stop) => {
      if (disposed) stop(); else { off = stop; void nEmit("operator-ready"); }
    });
    return () => { disposed = true; off?.(); };
  }, []);
  useEffect(() => {
    if (!isNative()) return;
    let disposed = false; let off: (() => void) | undefined;
    void import("@tauri-apps/api/window").then(async ({ getCurrentWindow, currentMonitor, PhysicalPosition }) => {
      const win = getCurrentWindow();
      const monitor = await currentMonitor(); const saved = readCallPosition("nativeOperatorPosition");
      if (saved && monitor) {
        const bounds = monitor.workArea;
        const size = await win.outerSize();
        const pos = clampCallPosition(saved, { x: bounds.position.x, y: bounds.position.y, width: bounds.size.width, height: bounds.size.height }, size);
        await win.setPosition(new PhysicalPosition(pos.x, pos.y));
      }
      const stop = await win.onMoved(({ payload }) => saveCallPosition("nativeOperatorPosition", payload));
      if (disposed) stop(); else off = stop;
    }).catch(() => {});
    return () => { disposed = true; off?.(); };
  }, []);
  if (!state) return <p role="status" className="p-4 text-xs">Conectando painel ao Softphone…</p>;
  return <OperatorPanelModal {...state} floating standalone onDock={() => { void nEmit("operator-action", { type: "dock" }); }} onCall={(ext) => { void nEmit("operator-action", { type: "dial", ext }); }} onClose={() => { void closeOperatorWindow(); }} />;
}
