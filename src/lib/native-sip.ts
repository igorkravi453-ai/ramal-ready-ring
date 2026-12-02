// Ponte para o motor SIP nativo (UDP 5060) do app desktop Tauri.
import { clampCallPosition, computeDrawerWindowRect, NATIVE_CALL_POSITION_KEY, readCallPosition, saveCallPosition, type WindowRect } from "@/lib/call-position";
export const isNative = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function nInvoke<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export async function nListen<T>(event: string, cb: (payload: T) => void): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<T>(event, (e) => cb(e.payload));
}

/** Envia um evento para todas as janelas do app (telefone e monitoramento). */
export async function nEmit(event: string, payload?: unknown) {
  if (!isNative()) return;
  const { emit } = await import("@tauri-apps/api/event");
  await emit(event, payload);
}

/** Mantém a janela atual sempre à frente das outras. */
export async function setOnTop(on: boolean) {
  if (!isNative()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().setAlwaysOnTop(on).catch(() => {});
}

/** Faz o ícone do Softphone piscar na barra de tarefas do Windows ao receber chamada ou alerta. */
export async function flashWindow(on: boolean) {
  if (!isNative()) return;
  try {
    const { getCurrentWindow, UserAttentionType } = await import("@tauri-apps/api/window");
    await getCurrentWindow().requestUserAttention(on ? UserAttentionType.Informational : null);
  } catch { /* Ignora se o ambiente não suportar requestUserAttention. */ }
}

/** Abre (ou traz para frente) a janela separada de monitoramento de operadores. */
export async function openMonitor(onTop: boolean) {
  if (!isNative()) return;
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const existing = await WebviewWindow.getByLabel("monitor");
  if (existing) { await existing.setFocus(); return; }
  new WebviewWindow("monitor", { url: "/?view=monitor", title: "Monitoramento", width: 460, height: 520, minWidth: 300, minHeight: 280, decorations: false, shadow: true, alwaysOnTop: onTop });
}

export async function closeMonitor() {
  if (!isNative()) return;
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  await (await WebviewWindow.getByLabel("monitor"))?.close();
}

/** Abre (ou traz para frente) a janela flutuante independente de controle de chamadas. */
export async function openCallWindow(onTop = true) {
  if (!isNative()) return;
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const existing = await WebviewWindow.getByLabel("call");
  if (existing) { await existing.setFocus(); return; }
  const saved = readCallPosition(NATIVE_CALL_POSITION_KEY);
  const win = new WebviewWindow("call", { url: "/?view=call", title: "Chamadas", width: 340, height: 235, minWidth: 280, minHeight: 190, decorations: false, shadow: true, alwaysOnTop: onTop, visible: !saved });
  if (saved) {
    await win.once("tauri://created", async () => {
      try {
        const { availableMonitors, primaryMonitor, PhysicalPosition } = await import("@tauri-apps/api/window");
        const monitors = await availableMonitors();
        const monitor = monitors.find((m) => saved.x >= m.position.x && saved.x < m.position.x + m.size.width && saved.y >= m.position.y && saved.y < m.position.y + m.size.height) || await primaryMonitor() || monitors[0];
        if (monitor) {
          const position = clampCallPosition(saved, { ...monitor.workArea.position, ...monitor.workArea.size }, { width: 340 * monitor.scaleFactor, height: 235 * monitor.scaleFactor });
          await win.setPosition(new PhysicalPosition(position.x, position.y));
        }
      } catch { /* Fall back to the OS-selected position if monitor lookup fails. */ }
      finally { await win.show(); }
    });
  }
}

export async function closeCallWindow() {
  if (!isNative()) return;
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const win = await WebviewWindow.getByLabel("call");
  if (!win) return;
  try { saveCallPosition(NATIVE_CALL_POSITION_KEY, await win.outerPosition()); } catch { /* Window may already be closed. */ }
  await win.close();
}

let drawerBaseRect: WindowRect | null = null;
let drawerState = { left: 0, right: 0 };
let drawerQueue: Promise<void> = Promise.resolve();

/** Indica se a janela nativa atual está expandida para exibir uma gaveta lateral. */
export function isWindowDrawerExpanded(): boolean {
  return drawerBaseRect !== null || drawerState.left > 0 || drawerState.right > 0;
}

/** Expande ou recolhe a janela nativa para os lados (ranking à esquerda, mural à direita). */
export function syncWindowDrawers(leftLogicalPx: number, rightLogicalPx: number): Promise<void> {
  if (!isNative()) return Promise.resolve();
  const nextLeft = Math.max(0, Math.round(leftLogicalPx));
  const nextRight = Math.max(0, Math.round(rightLogicalPx));
  drawerQueue = drawerQueue.then(async () => {
    if (drawerState.left === nextLeft && drawerState.right === nextRight) return;
    try {
      const { getCurrentWindow, currentMonitor, PhysicalPosition, PhysicalSize } = await import("@tauri-apps/api/window");
      const win = getCurrentWindow();
      const prevLeft = drawerState.left;
      const prevRight = drawerState.right;
      const collapsing = nextLeft === 0 && nextRight === 0;

      if (collapsing) {
        const base = drawerBaseRect;
        drawerState = { left: 0, right: 0 };
        if (base) {
          await win.setSize(new PhysicalSize(base.width, base.height));
          await win.setPosition(new PhysicalPosition(base.x, base.y));
          drawerBaseRect = null;
        }
        return;
      }

      if (!drawerBaseRect) {
        const [pos, size] = await Promise.all([win.outerPosition(), win.outerSize()]);
        drawerBaseRect = { x: pos.x, y: pos.y, width: size.width, height: size.height };
      }
      const [scale, monitor] = await Promise.all([win.scaleFactor(), currentMonitor()]);
      const bounds = monitor ? { ...monitor.workArea.position, ...monitor.workArea.size } : null;
      const target = computeDrawerWindowRect(drawerBaseRect, nextLeft * scale, nextRight * scale, bounds);
      const growing = nextLeft + nextRight >= prevLeft + prevRight;
      drawerState = { left: nextLeft, right: nextRight };
      if (growing) {
        await win.setPosition(new PhysicalPosition(target.x, target.y));
        await win.setSize(new PhysicalSize(target.width, target.height));
      } else {
        await win.setSize(new PhysicalSize(target.width, target.height));
        await win.setPosition(new PhysicalPosition(target.x, target.y));
      }
    } catch { /* Ignora se o ambiente não suportar redimensionamento nativo. */ }
  });
  return drawerQueue;
}

/** Botões da barra de título própria (janela sem moldura do Windows). */
export async function winAction(a: "minimize" | "maximize" | "close") {
  if (!isNative()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const w = getCurrentWindow();
  if (a === "minimize") await w.minimize();
  else if (a === "maximize") await w.toggleMaximize();
  else { if (w.label === "main") { await closeMonitor().catch(() => {}); await closeCallWindow().catch(() => {}); } await w.close(); }
}
