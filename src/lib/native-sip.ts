// Ponte para o motor SIP nativo (UDP 5060) do app desktop Tauri.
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
  new WebviewWindow("call", { url: "/?view=call", title: "Chamadas", width: 340, height: 235, minWidth: 280, minHeight: 190, decorations: false, shadow: true, alwaysOnTop: onTop });
}

export async function closeCallWindow() {
  if (!isNative()) return;
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  await (await WebviewWindow.getByLabel("call"))?.close();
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
