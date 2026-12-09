export type CallPosition = { x: number; y: number };
export type CallSize = { width: number; height: number };
export type ScreenBounds = CallPosition & { width: number; height: number };
export type WindowRect = ScreenBounds;
export const WEB_CALL_POSITION_KEY = "webCallPosition";
export const NATIVE_CALL_POSITION_KEY = "nativeCallPosition";
export const NATIVE_CALL_SIZE_KEY = "nativeCallSize";
export const DEFAULT_CALL_WINDOW_SIZE: CallSize = { width: 360, height: 220 };
export const MIN_CALL_WINDOW_SIZE: CallSize = { width: 300, height: 180 };
export const MAX_AUTO_CALL_HEIGHT = 480;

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

export function estimateCallWindowHeight(opts: {
  hasCalls: boolean;
  hasResult: boolean;
  hasCondoNotice: boolean;
  condoNoticeLength?: number;
  hasLastContact: boolean;
  isSpyActive: boolean;
  newDial?: boolean;
  sosSent?: boolean;
  showTransfer?: boolean;
}): number {
  if (opts.showTransfer) return 360;
  // TitleBar (33) + body padding (20) + lines bar (36/44) + safety buffer (10)
  let h = 33 + 20 + (opts.hasCalls ? 44 : 34) + 10;
  if (opts.hasCondoNotice) {
    const lines = Math.max(1, Math.min(6, Math.ceil((opts.condoNoticeLength || 30) / 38)));
    h += 8 + 56 + lines * 16;
  }
  if (opts.newDial) h += 8 + 40;
  else if (opts.hasCalls) h += 8 + 96;
  else if (opts.hasResult) h += 8 + 104;
  else h += 8 + 48;
  if (opts.hasCalls && opts.hasResult && !opts.newDial) h += 8 + 54;
  // Isolated "Segure para pedir apoio" row (replaced by the sent banner) below the call card.
  if (opts.hasCalls && !opts.newDial && !opts.isSpyActive) h += 4 + 8 + 30;
  if (opts.isSpyActive && !opts.newDial) h += 8 + 36;
  if (opts.hasLastContact) h += 8 + 34;
  return Math.max(MIN_CALL_WINDOW_SIZE.height, Math.min(MAX_AUTO_CALL_HEIGHT, Math.round(h)));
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