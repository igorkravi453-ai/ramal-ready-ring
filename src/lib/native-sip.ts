// Ponte para o motor SIP nativo (UDP 5060) do app desktop Tauri.
import {
  clampCallPosition,
  clampCallSize,
  DEFAULT_CALL_WINDOW_SIZE,
  MIN_CALL_WINDOW_SIZE,
  NATIVE_CALL_POSITION_KEY,
  NATIVE_CALL_SIZE_KEY,
  readCallPosition,
  readCallSize,
  saveCallPosition,
  saveCallSize,
} from "@/lib/call-position";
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
  new WebviewWindow("monitor", { url: "/?view=monitor", title: "Monitoramento", width: 460, height: 520, minWidth: 300, minHeight: 280, decorations: false, shadow: true, dragDropEnabled: false, alwaysOnTop: onTop });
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
  if (existing) {
    // No Windows, foco sozinho não restaura uma janela minimizada nem a traz sobre outros apps.
    await existing.unminimize().catch(() => {});
    await existing.show().catch(() => {});
    await existing.setAlwaysOnTop(true).catch(() => {});
    await existing.setFocus().catch(() => {});
    if (!onTop) window.setTimeout(() => { void existing.setAlwaysOnTop(false).catch(() => {}); }, 250);
    return;
  }
  const saved = readCallPosition(NATIVE_CALL_POSITION_KEY);
  const savedSize = readCallSize(NATIVE_CALL_SIZE_KEY);
  const targetSize = clampCallSize(
    savedSize ?? DEFAULT_CALL_WINDOW_SIZE,
  );
  const win = new WebviewWindow("call", {
    url: "/?view=call",
    title: "Chamadas",
    width: targetSize.width,
    height: targetSize.height,
    minWidth: MIN_CALL_WINDOW_SIZE.width,
    minHeight: MIN_CALL_WINDOW_SIZE.height,
    decorations: false,
    shadow: true,
    alwaysOnTop: onTop,
    visible: !saved,
  });
  if (saved) {
    await win.once("tauri://created", async () => {
      try {
        const { availableMonitors, primaryMonitor, PhysicalPosition, PhysicalSize } = await import("@tauri-apps/api/window");
        const monitors = await availableMonitors();
        const monitor = monitors.find((m) => saved.x >= m.position.x && saved.x < m.position.x + m.size.width && saved.y >= m.position.y && saved.y < m.position.y + m.size.height) || await primaryMonitor() || monitors[0];
        if (monitor) {
          const scale = monitor.scaleFactor || 1;
          const logicalWork = { width: monitor.workArea.size.width / scale, height: monitor.workArea.size.height / scale };
          const clampedLogical = clampCallSize(targetSize, logicalWork);
          const physW = Math.round(clampedLogical.width * scale);
          const physH = Math.round(clampedLogical.height * scale);
          await win.setSize(new PhysicalSize(physW, physH));
          const position = clampCallPosition(saved, { ...monitor.workArea.position, ...monitor.workArea.size }, { width: physW, height: physH });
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
  try {
    const [pos, size, scale] = await Promise.all([win.outerPosition(), win.innerSize(), win.scaleFactor()]);
    saveCallPosition(NATIVE_CALL_POSITION_KEY, pos);
    if (readCallSize(NATIVE_CALL_SIZE_KEY)) {
      const factor = scale || 1;
      saveCallSize(NATIVE_CALL_SIZE_KEY, clampCallSize({ width: size.width / factor, height: size.height / factor }));
    }
  } catch { /* Window may already be closed. */ }
  await win.close();
}

/** Botões da barra de título própria (janela sem moldura do Windows). */
export async function winAction(a: "minimize" | "maximize" | "close") {
  if (!isNative()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const w = getCurrentWindow();
  if (a === "minimize") await w.minimize();
  else if (a === "maximize") await w.toggleMaximize();
  else { if (w.label === "main") { await closeMonitor().catch(() => {}); await closeCallWindow().catch(() => {}); const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow"); await (await WebviewWindow.getByLabel("operator"))?.close().catch(() => {}); } await w.close(); }
}

/** Intercepta X, Alt+F4 e fechamento pela barra do Windows somente na janela principal. */
export async function guardMainClose(request: () => void, allowed: () => boolean): Promise<() => void> {
  if (!isNative()) return () => {};
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  if (win.label !== "main") return () => {};
  return win.onCloseRequested((event) => {
    if (allowed()) return;
    event.preventDefault();
    request();
  });
}
