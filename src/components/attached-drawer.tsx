import { useEffect, useRef, useState } from "react";
import { MuralDrawerPanel, RankingDrawerPanel } from "@/components/operator-panel";
import type { CloudPresence } from "@/lib/softphone";
import type { TeamNotice } from "@/lib/team-board";
import { computeAttachedPanelRect } from "@/lib/call-position";
import { isNative } from "@/lib/native-sip";

export type DrawerData =
  | { kind: "ranking"; cloudItems: Record<string, CloudPresence>; aliases: Record<string, string>; ownExt: string; ownCount: number; now: number }
  | { kind: "mural"; activeCondoNotice: { id: string; condoId: string; message: string; authorName?: string; createdAt?: number } | null; condoDismissed: boolean; notices: TeamNotice[]; now: number };

type DrawerAction = "enter" | "leave" | "close" | "dismiss";

/** Estima altura lógica compacta inicial para evitar qualquer quadro grande vazio ao abrir. */
export function estimateDrawerHeight(data: DrawerData): number {
  if (data.kind === "ranking") {
    const count = Object.keys(data.cloudItems).length;
    if (count === 0) return 126;
    return Math.min(350, 96 + count * 32);
  }
  const hasCondo = !!data.activeCondoNotice;
  const otherCount = data.notices.length - (hasCondo ? 1 : 0);
  if (!hasCondo && otherCount <= 0) return 112;
  return Math.min(350, 74 + (hasCondo ? 110 : 0) + Math.max(0, otherCount) * 72);
}

/** An owned, undecorated surface: never changes the owner's position or size. */
export function AttachedDrawer({ data, onEnter, onLeave, onClose, onDismiss }: {
  data: DrawerData; onEnter: () => void; onLeave: () => void; onClose: () => void; onDismiss: () => void;
}) {
  const latest = useRef({ data, onEnter, onLeave, onClose, onDismiss });
  latest.current = { data, onEnter, onLeave, onClose, onDismiss };
  const desiredHeightRef = useRef(estimateDrawerHeight(data));
  const publishRef = useRef<(() => Promise<void>) | null>(null);
  const positionRef = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    desiredHeightRef.current = estimateDrawerHeight(data);
    void publishRef.current?.();
    void positionRef.current?.();
  }, [data]);
  useEffect(() => {
    if (!isNative()) return;
    let disposed = false;
    let panel: import("@tauri-apps/api/webviewWindow").WebviewWindow | null = null;
    const offs: (() => void)[] = [];
    const start = async () => {
      const [{ getCurrentWindow, currentMonitor, PhysicalPosition, PhysicalSize }, { WebviewWindow }, { listen, emitTo }] = await Promise.all([
        import("@tauri-apps/api/window"), import("@tauri-apps/api/webviewWindow"), import("@tauri-apps/api/event"),
      ]);
      if (disposed) return;
      const owner = getCurrentWindow();
      // A unique label prevents a delayed close from destroying a newly opened panel.
      const label = `drawer-${owner.label}-${crypto.randomUUID()}`;
      const publish = async () => { if (!disposed && panel) await emitTo(label, "drawer-state", latest.current.data); };
      const position = async () => {
        if (disposed || !panel) return;
        if (await owner.isMinimized()) { await panel.hide(); return; }
        const [pos, size, scale, monitor] = await Promise.all([owner.outerPosition(), owner.outerSize(), owner.scaleFactor(), currentMonitor()]);
        const bounds = monitor ? { ...monitor.workArea.position, ...monitor.workArea.size } : null;
        const target = computeAttachedPanelRect({ ...pos, ...size }, scale, bounds, desiredHeightRef.current);
        if (!target) { await panel.hide(); return; }
        await panel.setSize(new PhysicalSize(target.width, target.height));
        await panel.setPosition(new PhysicalPosition(target.x, target.y));
        if (!disposed) await panel.show();
      };
      positionRef.current = position;
      offs.push(await listen<DrawerAction>(`drawer-action-${owner.label}`, ({ payload }) => {
        if (disposed) return;
        const current = latest.current;
        if (payload === "enter") current.onEnter();
        else if (payload === "leave") current.onLeave();
        else if (payload === "dismiss") current.onDismiss();
        else if (payload === "close") current.onClose();
      }));
      offs.push(await listen<{ height: number }>(`drawer-size-${owner.label}`, ({ payload }) => {
        if (disposed || typeof payload?.height !== "number" || !Number.isFinite(payload.height)) return;
        const next = Math.max(96, Math.min(360, Math.ceil(payload.height)));
        if (Math.abs(next - desiredHeightRef.current) > 2) {
          desiredHeightRef.current = next;
          void position();
        }
      }));
      offs.push(await listen(`drawer-ready-${owner.label}`, () => { void publish(); }));
      panel = new WebviewWindow(label, {
        url: `/?view=drawer&owner=${owner.label}`, title: "Painel lateral", parent: owner.label,
        width: 224, height: desiredHeightRef.current, resizable: false, decorations: false,
        transparent: true, shadow: false,
        skipTaskbar: true, focus: false, visible: false, alwaysOnTop: await owner.isAlwaysOnTop(),
      });
      await panel.once("tauri://created", () => { if (!disposed) { void position(); void publish(); } else void panel?.close(); });
      offs.push(await owner.onMoved(() => { void position(); }));
      offs.push(await owner.onResized(() => { void position(); }));
      offs.push(await owner.onFocusChanged(() => { void position(); }));
      publishRef.current = publish;
      if (disposed) { offs.forEach((off) => off()); await panel.close(); }
    };
    void start().catch((error: unknown) => { console.error("Falha no painel lateral", error); latest.current.onClose(); });
    return () => { disposed = true; publishRef.current = null; positionRef.current = null; offs.forEach((off) => off()); void panel?.close().catch(() => {}); };
  }, []);
  return null;
}

export function AttachedDrawerView({ owner }: { owner: "main" | "call" }) {
  const [data, setData] = useState<DrawerData | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const htmlBg = document.documentElement.style.background;
    const bodyBg = document.body.style.background;
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    return () => {
      document.documentElement.style.background = htmlBg;
      document.body.style.background = bodyBg;
    };
  }, []);
  useEffect(() => {
    if (!isNative()) return;
    let disposed = false;
    let off: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(async ({ listen, emitTo }) => {
      const unsubscribe = await listen<DrawerData>("drawer-state", ({ payload }) => setData(payload));
      if (disposed) { unsubscribe(); return; }
      off = unsubscribe;
      await emitTo(owner, `drawer-ready-${owner}`, null);
    });
    return () => { disposed = true; off?.(); };
  }, [owner]);
  useEffect(() => {
    if (!isNative() || !cardRef.current) return;
    const el = cardRef.current;
    const report = () => {
      const height = Math.ceil(el.scrollHeight + 12);
      void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo(owner, `drawer-size-${owner}`, { height }));
    };
    report();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [owner, data]);
  const action = (value: DrawerAction) => { void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo(owner, `drawer-action-${owner}`, value)); };
  return (
    <div
      onMouseEnter={() => action("enter")}
      onMouseLeave={() => action("leave")}
      className="flex h-screen w-full items-center justify-end bg-transparent p-1.5 pr-1.5"
    >
      <aside
        ref={cardRef}
        aria-label="Painel lateral"
        className="flex max-h-full w-full flex-col overflow-hidden rounded-2xl border border-warning/45 bg-card p-2.5 shadow-lg"
      >
        {data?.kind === "ranking" && <RankingDrawerPanel {...data} onClose={() => action("close")} />}
        {data?.kind === "mural" && <MuralDrawerPanel {...data} onClose={() => action("close")} onDismissCondo={() => action("dismiss")} />}
      </aside>
    </div>
  );
}