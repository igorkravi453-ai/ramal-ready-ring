export type CallPosition = { x: number; y: number };
export type ScreenBounds = CallPosition & { width: number; height: number };
export type WindowRect = ScreenBounds;
export const WEB_CALL_POSITION_KEY = "webCallPosition";
export const NATIVE_CALL_POSITION_KEY = "nativeCallPosition";

export function parseCallPosition(raw: string | null): CallPosition | null {
  try {
    const p: unknown = JSON.parse(raw || "null");
    if (!p || typeof p !== "object") return null;
    const value = p as Record<string, unknown>;
    const x = value["x"], y = value["y"];
    return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y) ? { x, y } : null;
  } catch { return null; }
}

export function clampCallPosition(position: CallPosition, bounds: ScreenBounds, size: { width: number; height: number }): CallPosition {
  return {
    x: Math.max(bounds.x, Math.min(position.x, bounds.x + Math.max(0, bounds.width - size.width))),
    y: Math.max(bounds.y, Math.min(position.y, bounds.y + Math.max(0, bounds.height - size.height))),
  };
}

/** Calcula posição e largura da janela ao abrir gavetas laterais sem cortar na borda do monitor. */
export function computeDrawerWindowRect(
  base: WindowRect,
  leftExtra: number,
  rightExtra: number,
  bounds: ScreenBounds | null,
): WindowRect {
  const left = Math.max(0, Math.round(leftExtra));
  const right = Math.max(0, Math.round(rightExtra));
  const width = base.width + left + right;
  const desiredX = base.x - left;
  const x = bounds
    ? Math.max(bounds.x, Math.min(desiredX, bounds.x + Math.max(0, bounds.width - width)))
    : desiredX;
  return { x, y: base.y, width, height: base.height };
}

export function readCallPosition(key: string): CallPosition | null {
  try { return parseCallPosition(localStorage.getItem(key)); } catch { return null; }
}

export function saveCallPosition(key: string, position: CallPosition) {
  try { localStorage.setItem(key, JSON.stringify(position)); } catch { /* Storage may be unavailable. */ }
}