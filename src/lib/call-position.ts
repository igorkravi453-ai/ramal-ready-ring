export type CallPosition = { x: number; y: number };
export type CallSize = { width: number; height: number };
export type ScreenBounds = CallPosition & { width: number; height: number };
export type WindowRect = ScreenBounds;
export const WEB_CALL_POSITION_KEY = "webCallPosition";
export const NATIVE_CALL_POSITION_KEY = "nativeCallPosition";
export const NATIVE_CALL_SIZE_KEY = "nativeCallSizeV2";
/** Tamanho estável do modelo aprovado; só muda quando o operador redimensiona manualmente. */
export const DEFAULT_CALL_WINDOW_SIZE: CallSize = { width: 300, height: 180 };
export const MIN_CALL_WINDOW_SIZE: CallSize = { width: 300, height: 180 };

export function parseCallPosition(raw: string | null): CallPosition | null {
  try {
    const p: unknown = JSON.parse(raw || "null");
    if (!p || typeof p !== "object") return null;
    const value = p as Record<string, unknown>;
    const x = value["x"], y = value["y"];
    return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y) ? { x, y } : null;
  } catch { return null; }
}

export function parseCallSize(raw: string | null): CallSize | null {
  try {
    const p: unknown = JSON.parse(raw || "null");
    if (!p || typeof p !== "object") return null;
    const value = p as Record<string, unknown>;
    const w = value["width"], h = value["height"];
    if (typeof w !== "number" || !Number.isFinite(w) || typeof h !== "number" || !Number.isFinite(h)) return null;
    if (w < MIN_CALL_WINDOW_SIZE.width || h < MIN_CALL_WINDOW_SIZE.height) return null;
    return { width: Math.round(w), height: Math.round(h) };
  } catch { return null; }
}

export function clampCallSize(size: CallSize, maxBounds?: { width: number; height: number } | null): CallSize {
  const maxW = maxBounds ? Math.max(MIN_CALL_WINDOW_SIZE.width, Math.floor(maxBounds.width)) : Infinity;
  const maxH = maxBounds ? Math.max(MIN_CALL_WINDOW_SIZE.height, Math.floor(maxBounds.height)) : Infinity;
  return {
    width: Math.max(MIN_CALL_WINDOW_SIZE.width, Math.min(Math.round(size.width), maxW)),
    height: Math.max(MIN_CALL_WINDOW_SIZE.height, Math.min(Math.round(size.height), maxH)),
  };
}

export function clampCallPosition(position: CallPosition, bounds: ScreenBounds, size: { width: number; height: number }): CallPosition {
  return {
    x: Math.max(bounds.x, Math.min(position.x, bounds.x + Math.max(0, bounds.width - size.width))),
    y: Math.max(bounds.y, Math.min(position.y, bounds.y + Math.max(0, bounds.height - size.height))),
  };
}

/** Positions only the attached panel on the left side, clamped to screen bounds without ever hiding or moving to the right. */
export function computeAttachedPanelRect(
  owner: WindowRect,
  scale: number,
  bounds: ScreenBounds | null,
  desiredHeight = 200,
): WindowRect {
  const width = Math.round(224 * scale);
  const clampedLogical = Math.max(116, Math.min(340, Math.round(desiredHeight)));
  const height = Math.min(owner.height, Math.round(clampedLogical * scale), bounds?.height ?? Infinity);
  const centeredY = owner.y + Math.round((owner.height - height) / 2);
  const target = bounds
    ? clampCallPosition({ x: owner.x - width, y: centeredY }, bounds, { width, height })
    : { x: owner.x - width, y: centeredY };
  return { ...target, width, height };
}

export function readCallPosition(key: string): CallPosition | null {
  try { return parseCallPosition(localStorage.getItem(key)); } catch { return null; }
}

export function saveCallPosition(key: string, position: CallPosition) {
  try { localStorage.setItem(key, JSON.stringify(position)); } catch { /* Storage may be unavailable. */ }
}

export function readCallSize(key: string): CallSize | null {
  try { return parseCallSize(localStorage.getItem(key)); } catch { return null; }
}

export function saveCallSize(key: string, size: CallSize) {
  try { localStorage.setItem(key, JSON.stringify({ width: Math.round(size.width), height: Math.round(size.height) })); } catch { /* Storage may be unavailable. */ }
}