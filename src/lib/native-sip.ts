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

let anim = 0;
/** Redimensiona a janela do app com uma animação curta. */
export async function animateWindowWidth(target: number) {
  if (!isNative()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const { LogicalSize } = await import("@tauri-apps/api/dpi");
  const win = getCurrentWindow();
  const scale = await win.scaleFactor();
  const size = (await win.innerSize()).toLogical(scale);
  const from = size.width;
  const targetHeight = target > 500 ? 680 : 650;
  const fromHeight = size.height;
  const id = ++anim;
  const t0 = performance.now();
  const dur = 260;
  const step = async (now: number) => {
    if (id !== anim) return;
    const k = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    await win.setSize(new LogicalSize(Math.round(from + (target - from) * e), Math.round(fromHeight + (targetHeight - fromHeight) * e)));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Botões da barra de título própria (janela sem moldura do Windows). */
export async function winAction(a: "minimize" | "maximize" | "close") {
  if (!isNative()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const w = getCurrentWindow();
  if (a === "minimize") await w.minimize();
  else if (a === "maximize") await w.toggleMaximize();
  else await w.close();
}
