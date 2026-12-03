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

/** Positions only the attached panel; returns null when there is no room on the left. */
export function computeAttachedPanelRect(
  owner: WindowRect,
  scale: number,
  bounds: ScreenBounds | null,
  desiredHeight = 200,
): WindowRect | null {
  const width = Math.round(224 * scale);
  const clampedLogical = Math.max(96, Math.min(360, Math.round(desiredHeight)));
  const height = Math.min(owner.height, Math.round(clampedLogical * scale), bounds?.height ?? Infinity);
  const centeredY = owner.y + Math.round((owner.height - height) / 2);
  const target = bounds
    ? clampCallPosition({ x: owner.x - width, y: centeredY }, bounds, { width, height })
    : { x: owner.x - width, y: centeredY };
  if (target.x + width > owner.x) return null;
  return { ...target, width, height };
}

export function readCallPosition(key: string): CallPosition | null {
  try { return parseCallPosition(localStorage.getItem(key)); } catch { return null; }
}

export function saveCallPosition(key: string, position: CallPosition) {
  try { localStorage.setItem(key, JSON.stringify(position)); } catch { /* Storage may be unavailable. */ }
}