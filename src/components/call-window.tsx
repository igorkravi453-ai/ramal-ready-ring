import type { CallResult } from "@/lib/call-result";
import { Button } from "@/components/ui/button";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BellRing, Clock, LifeBuoy, Mic, MicOff, Pause, Phone, PhoneForwarded, PhoneOff, Play, Plus, X } from "lucide-react";
import { formatDuration, formatRelativeAge, historyNumber, isEditableElement, SPY_LISTEN_CODE } from "@/lib/softphone";
import type { LastContact } from "@/lib/cloud-extras";
import type { TeamNotice } from "@/lib/team-board";
import { isNative, nEmit, nListen, setOnTop } from "@/lib/native-sip";
import { TitleBar } from "@/components/softphone-ui";
import { TransferModal } from "@/components/transfer-popover";
import {
  clampCallPosition,
  clampCallSize,
  DEFAULT_CALL_WINDOW_SIZE,
  estimateCallWindowHeight,
  NATIVE_CALL_POSITION_KEY,
  NATIVE_CALL_SIZE_KEY,
  WEB_CALL_POSITION_KEY,
  readCallPosition,
  readCallSize,
  saveCallPosition,
  saveCallSize,
  type CallSize,
} from "@/lib/call-position";

export type CallStatus = "ringing" | "calling" | "active" | "held";
export type UiCall = { id: string; peer: string; state: CallStatus; startedAt?: number };
export const CALL_LABEL: Record<CallStatus, string> = {
  ringing: "Chamada recebida",
  calling: "Chamando…",
  active: "Em chamada",
  held: "Em espera",
};

export type CallWindowState = {
  result?: CallResult | null;
  calls: UiCall[];
  selectedId: string | null;
  muted: boolean;
  registered: boolean;
  ownExt: string;
  lastContact: LastContact | null;
  condoNotice?: { id: string; condoId: string; message: string; authorName?: string; createdAt?: number } | null;
  condoNoticeKey?: string;
  condoNoticeDismissed?: boolean;
  notices?: TeamNotice[];
  colleagues?: { ext: string; name: string }[];
  onTop: boolean;
};

export type CallWindowAction =
  | { type: "answer"; id?: string }
  | { type: "hangup"; id?: string }
  | { type: "hold"; id?: string }
  | { type: "resume"; id: string }
  | { type: "mute" }
  | { type: "dismissResult" }
  | { type: "dtmf"; digit: string; id?: string }
  | { type: "dial"; target: string }
  | { type: "transfer"; id: string; target: string; replaceId?: string }
  | { type: "sos"; peer: string }
  | { type: "dismissNotice"; key: string };

/** Faixa discreta informando quem falou por último com o número/apartamento atual. */
export function LastContactStrip({
  info,
  ownExt,
  now,
  canCall,
  onCallColleague,
}: {
  info: LastContact | null;
  ownExt: string;
  now: number;
  canCall: boolean;
  onCallColleague: (ext: string) => void;
}) {
  if (!info) return null;
  const isOther = !!info.operatorExt && info.operatorExt !== ownExt;
  const label = info.operatorName && info.operatorName !== info.operatorExt
    ? `${info.operatorName} (${info.operatorExt})`
    : info.operatorExt;
  const dur = info.durationSec > 0 ? ` · ${formatDuration(info.durationSec * 1000)}` : "";
  return (
    <div className="phone-last-contact mt-1 flex w-full shrink-0 items-center justify-between gap-1.5 rounded-lg border border-primary/25 bg-primary/10 px-2 py-1 text-[10px] text-foreground">
      <span className="flex min-w-0 items-center gap-1 truncate">
        <Clock size={10} className="shrink-0 text-primary" />
        <span className="truncate">
          Último: <b>{label}</b> {formatRelativeAge(now - info.endedAtMs)}{dur}
        </span>
      </span>
      {isOther && canCall && (
        <button
          onClick={() => onCallColleague(info.operatorExt)}
          title={`Pausar linha atual e ligar para ${label}`}
          className="flex shrink-0 items-center gap-0.5 rounded bg-primary/20 px-1.5 py-0.5 text-[9px] font-semibold text-primary hover:bg-primary/30"
        >
          <Phone size={9} /> Chamar
        </button>
      )}
    </div>
  );
}

function FloatingCallBody({
  state,
  now,
  onAction,
  onUiChange,
}: {
  state: CallWindowState;
  now: number;
  onAction: (a: CallWindowAction) => void;
  onUiChange?: (ui: { newDial: boolean; showTransfer: boolean; sosSent: boolean }) => void;
}) {
  const [newDial, setNewDial] = useState(false);
  const [target, setTarget] = useState("");
  const [showTransfer, setShowTransfer] = useState(false);
  const [sosSent, setSosSent] = useState(false);
  const [dtmfFlash, setDtmfFlash] = useState(false);
  const selected = state.calls.find((c) => c.id === state.selectedId) || state.calls[0] || null;
  const callState = selected?.state || null;
  const isSpyCall = !!selected && historyNumber(selected.peer) === SPY_LISTEN_CODE;

  useEffect(() => {
    onUiChange?.({ newDial, showTransfer, sosSent });
  }, [newDial, showTransfer, sosSent, onUiChange]);

  function sendSpyNext() {
    if (!selected) return;
    onAction({ type: "dtmf", digit: "*", id: selected.id });
    setDtmfFlash(true);
    window.setTimeout(() => setDtmfFlash(false), 650);
  }

  function requestSos() {
    if (!selected || sosSent) return;
    onAction({ type: "sos", peer: selected.peer });
    setSosSent(true);
    window.setTimeout(() => setSosSent(false), 5000);
  }

  function dialNow() {
    const clean = target.trim();
    if (!clean) return;
    onAction({ type: "dial", target: clean });
    setTarget("");
    setNewDial(false);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5">
      {state.condoNotice && !state.condoNoticeDismissed && (
        <div role="alert" className="shrink-0 rounded-xl border border-warning bg-warning/15 p-2 ring-1 ring-warning/40">
          <div className="flex items-center justify-between gap-1.5">
            <span className="flex items-center gap-1 rounded bg-warning/30 px-1.5 py-0.5 text-[10px] font-bold text-warning">
              <BellRing size={10} className="animate-bounce" /> Mural · Cond. {state.condoNotice.condoId}
            </span>
            {state.condoNoticeKey && (
              <button
                type="button"
                aria-label="Ciente do aviso do condomínio"
                onClick={() => onAction({ type: "dismissNotice", key: state.condoNoticeKey! })}
                className="rounded-md bg-warning px-2 py-0.5 text-[10px] font-semibold text-warning-foreground shadow-sm transition hover:brightness-110"
              >
                Ciente
              </button>
            )}
          </div>
          <p className="mt-1 whitespace-pre-wrap break-words text-[11px] font-medium leading-snug text-foreground">
            {state.condoNotice.message}
          </p>
          {state.condoNotice.authorName && (
            <p className="mt-0.5 text-[9px] text-muted-foreground">
              {state.condoNotice.authorName}{state.condoNotice.createdAt ? ` · ${formatRelativeAge(now - state.condoNotice.createdAt)}` : ""}
            </p>
          )}
        </div>
      )}
      <div className="flex gap-1 rounded-xl bg-background/60 p-1" aria-label="Linhas ativas">
        {state.calls.map((c, n) => (
          <button
            key={c.id}
            onClick={() => { setNewDial(false); onAction({ type: "resume", id: c.id }); }}
            className={`flex min-w-0 flex-1 flex-col rounded-lg px-2 py-1 text-left transition ${c.id === selected?.id && !newDial ? "bg-card text-foreground shadow ring-1 ring-primary/40" : "text-muted-foreground hover:bg-card/60"}`}
          >
            <span className="flex items-center gap-1 text-[8px] uppercase tracking-wider">
              {c.state === "held" ? <Pause size={8} className="text-warning" /> : <span className={`h-1.5 w-1.5 rounded-full ${c.state === "active" ? "bg-success" : "bg-warning animate-pulse"}`} />}
              Linha {n + 1}
            </span>
            <span className="truncate font-display text-[11px]">{c.peer}</span>
          </button>
        ))}
        {state.calls.length < 4 && (
          <button
            onClick={() => setNewDial((v) => !v)}
            aria-label="Nova linha"
            title="Discar outra linha (a atual entra em espera)"
            className={`flex shrink-0 items-center rounded-lg px-2 text-[10px] font-medium transition ${newDial ? "bg-primary text-primary-foreground" : "text-primary hover:bg-primary/10"}`}
          >
            <Plus size={12} />
          </button>
        )}
      </div>

      {newDial ? (
        <div className="flex items-center gap-1.5">
          <input
            autoFocus
            value={target}
            maxLength={32}
            onChange={(e) => setTarget(e.target.value.replace(/[^0-9*#+]/g, ""))}
            onKeyDown={(e) => { if (e.key === "Enter") dialNow(); if (e.key === "Escape") setNewDial(false); }}
            placeholder="Ramal ou apto · Enter liga"
            className="min-w-0 flex-1 rounded-lg border border-input bg-secondary px-2.5 py-1.5 font-display text-sm text-foreground outline-none focus:border-primary"
          />
          <button onClick={dialNow} disabled={!target.trim() || !state.registered} className="rounded-lg bg-success px-3 py-1.5 text-xs font-medium text-success-foreground disabled:opacity-40">Ligar</button>
        </div>
      ) : selected ? (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-secondary/40 px-2.5 py-2">
          <div className="flex min-w-0 items-baseline justify-between gap-2">
            <p className="min-w-0 truncate font-display text-sm font-semibold text-foreground" title={selected.peer}>{selected.peer}</p>
            <p className={`shrink-0 whitespace-nowrap rounded-full bg-background/60 px-2 py-0.5 text-[10px] font-medium tabular-nums ${callState === "held" ? "text-warning" : "text-primary"}`}>
              {CALL_LABEL[selected.state]}{selected.startedAt ? ` · ${formatDuration(now - selected.startedAt)}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <CtrlButton label={state.muted ? "Mudo" : "Mic"} aria="Mudo" onClick={() => onAction({ type: "mute" })} disabled={callState !== "active"} active={state.muted}>
              {state.muted ? <MicOff size={15} /> : <Mic size={15} />}
            </CtrlButton>
            {callState === "held" ? (
              <CtrlButton label="Retomar" aria="Retomar" tone="success" onClick={() => onAction({ type: "resume", id: selected.id })}><Play size={15} /></CtrlButton>
            ) : (
              <CtrlButton label="Espera" aria="Espera" tone="warning" disabled={callState !== "active"} onClick={() => onAction({ type: "hold", id: selected.id })}><Pause size={15} /></CtrlButton>
            )}
            <CtrlButton label="Transferir" aria="Transferir" disabled={callState !== "active" && callState !== "held"} onClick={() => setShowTransfer(true)}><PhoneForwarded size={15} /></CtrlButton>
            <div className="ml-auto flex items-center gap-1.5">
              {callState === "ringing" && (
                <button aria-label="Atender" onClick={() => onAction({ type: "answer", id: selected.id })} className="flex h-10 w-10 items-center justify-center rounded-full bg-success text-success-foreground shadow-md transition hover:brightness-110"><Phone size={17} /></button>
              )}
              <button aria-label={callState === "ringing" ? "Recusar" : "Desligar"} onClick={() => onAction({ type: "hangup", id: selected.id })} className="flex h-10 w-10 items-center justify-center rounded-full bg-destructive text-destructive-foreground shadow-md transition hover:brightness-110"><PhoneOff size={17} /></button>
            </div>
          </div>
        </div>
      ) : state.result ? (
        <div role="status" className="flex min-h-0 flex-col gap-2 rounded-xl border border-border bg-secondary/40 p-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><p className="truncate font-display text-sm font-semibold">{state.result.peer}</p><p className={`break-words text-xs ${state.result.failed ? "text-destructive" : "text-muted-foreground"}`}>{state.result.label}</p></div>
            <Button size="icon" variant="ghost" aria-label="Fechar resultado da chamada" onClick={() => onAction({ type: "dismissResult" })}><X size={14} /></Button>
          </div>
          <Button size="sm" disabled={!state.registered || state.calls.length >= 4} aria-label="Tentar novamente" className="h-8 bg-success text-success-foreground hover:bg-success/90" onClick={() => { if (state.result) onAction({ type: "dial", target: state.result.peer }); }}><Phone size={14} /> Tentar novamente</Button>
        </div>
      ) : (
        <p className="py-4 text-center text-xs text-muted-foreground">Nenhuma chamada ativa.</p>
      )}

      {selected && state.result && !newDial && (
        <div role="status" className="flex items-center justify-between gap-2 rounded-xl border border-warning/45 bg-secondary/70 px-2.5 py-1.5">
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-xs font-semibold text-foreground">{state.result.peer}</p>
            <p className={`truncate text-[10px] ${state.result.failed ? "text-destructive" : "text-muted-foreground"}`} title={state.result.label}>{state.result.label}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="sm"
              disabled={!state.registered || state.calls.length >= 4}
              aria-label="Tentar novamente"
              onClick={() => { if (state.result) onAction({ type: "dial", target: state.result.peer }); }}
              className="h-7 bg-success px-2 text-[11px] text-success-foreground hover:bg-success/90"
            >
              <Phone size={12} /> Ligar de novo
            </Button>
            <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Fechar resultado da chamada" onClick={() => onAction({ type: "dismissResult" })}>
              <X size={13} />
            </Button>
          </div>
        </div>
      )}

      {selected?.state === "active" && isSpyCall && (
        <Button variant="outline" size="sm" aria-label="Alternar chamada em escuta" title="Enviar * ao Issabel para ouvir a próxima chamada" onClick={sendSpyNext} className={`w-full shrink-0 ${dtmfFlash ? "border-primary bg-primary/20 text-primary" : "text-primary"}`}>
          {dtmfFlash ? "Sinal * enviado…" : "* · Próxima chamada"}
        </Button>
      )}
      <LastContactStrip
        info={state.lastContact}
        ownExt={state.ownExt}
        now={now}
        canCall={state.registered && state.calls.length < 4}
        onCallColleague={(ext) => onAction({ type: "dial", target: ext })}
      />
      {selected && (callState === "active" || callState === "held") && !isSpyCall && !newDial && (
        <HoldToSos sent={sosSent} onConfirm={requestSos} />
      )}
      {showTransfer && selected && (
        <TransferModal
          calls={state.calls}
          selectedId={selected.id}
          {...(state.colleagues ? { colleagues: state.colleagues } : {})}
          onTransfer={(id, t, replaceId) => onAction({ type: "transfer", id, target: t, ...(replaceId ? { replaceId } : {}) })}
          onClose={() => setShowTransfer(false)}
        />
      )}
    </div>
  );
}

function CtrlButton({ label, aria, onClick, disabled, active, tone, children }: {
  label: string; aria: string; onClick: () => void; disabled?: boolean; active?: boolean; tone?: "warning" | "success"; children: ReactNode;
}) {
  const toneCls = tone === "warning" ? "text-warning" : tone === "success" ? "text-success" : active ? "text-destructive" : "text-foreground";
  return (
    <button aria-label={aria} title={label} onClick={onClick} disabled={disabled}
      className={`flex w-[52px] flex-col items-center gap-0.5 rounded-lg py-1 transition hover:bg-card disabled:opacity-30 disabled:hover:bg-transparent ${toneCls}`}>
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-card/80 ring-1 ring-border">{children}</span>
      <span className="text-[9px] font-medium text-muted-foreground">{label}</span>
    </button>
  );
}

const SOS_HOLD_MS = 1200;

/** Pedir apoio isolado: precisa segurar o botão para enviar, evitando toque acidental. */
export function HoldToSos({ sent, onConfirm }: { sent: boolean; onConfirm: () => void }) {
  const [progress, setProgress] = useState(0);
  const timerRef = useRef<number | null>(null);
  const startRef = useRef(0);
  const stop = () => { if (timerRef.current) window.clearInterval(timerRef.current); timerRef.current = null; setProgress(0); };
  useEffect(() => stop, []);
  const start = () => {
    if (sent || timerRef.current) return;
    startRef.current = Date.now();
    timerRef.current = window.setInterval(() => {
      const p = Math.min(1, (Date.now() - startRef.current) / SOS_HOLD_MS);
      setProgress(p);
      if (p >= 1) { stop(); onConfirm(); }
    }, 30);
  };
  if (sent) {
    return (
      <p role="status" className="mt-1 shrink-0 rounded-lg border border-destructive/50 bg-destructive/15 px-2.5 py-1.5 text-center text-[10px] font-semibold text-destructive">
        Pedido de apoio enviado à supervisão
      </p>
    );
  }
  return (
    <div className="mt-1 shrink-0 border-t border-dashed border-border pt-2">
      <button
        type="button"
        aria-label="Pedir apoio (segure para enviar)"
        title="Segure por 1 segundo para pedir apoio à supervisão"
        onPointerDown={start}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onContextMenu={(e) => e.preventDefault()}
        className="relative flex w-full select-none items-center justify-center gap-1.5 overflow-hidden rounded-lg border border-destructive/40 px-2 py-1.5 text-[10px] font-medium text-destructive/90 transition hover:bg-destructive/10"
      >
        <span aria-hidden className="absolute inset-y-0 left-0 bg-destructive/25" style={{ width: `${progress * 100}%` }} />
        <LifeBuoy size={12} className="relative" />
        <span className="relative">{progress > 0 ? "Continue segurando…" : "Segure para pedir apoio"}</span>
      </button>
    </div>
  );
}

/** Janela flutuante independente do Tauri (/?view=call). */
export function CallWindowView() {
  const [st, setSt] = useState<CallWindowState>({
    calls: [], selectedId: null, muted: false, registered: false, ownExt: "", lastContact: null, onTop: true,
  });
  const [now, setNow] = useState(() => Date.now());
  const [uiFlags, setUiFlags] = useState({ newDial: false, showTransfer: false, sosSent: false });
  const manualSizeRef = useRef<CallSize | null>(readCallSize(NATIVE_CALL_SIZE_KEY));
  const lastAppliedSizeRef = useRef<CallSize>(manualSizeRef.current ?? DEFAULT_CALL_WINDOW_SIZE);
  const ignoreResizeUntilRef = useRef<number>(Date.now() + 450);
  const emitAction = (a: CallWindowAction) => { void nEmit("call-action", a); };

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!isNative()) return;
    let off: (() => void) | undefined;
    nListen<CallWindowState>("call-state", setSt).then((f) => { off = f; nEmit("call-ready"); });
    return () => off?.();
  }, []);
  useEffect(() => { setOnTop(st.onTop); }, [st.onTop]);
  useEffect(() => {
    if (!isNative()) return;
    let disposed = false;
    const offs: (() => void)[] = [];
    void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
      const win = getCurrentWindow();
      const offMove = await win.onMoved(({ payload }) => {
        saveCallPosition(NATIVE_CALL_POSITION_KEY, payload);
      });
      const offResize = await win.onResized(({ payload }) => {
        if (Date.now() < ignoreResizeUntilRef.current) return;
        void win.scaleFactor().then((scale) => {
          if (disposed || Date.now() < ignoreResizeUntilRef.current) return;
          const factor = scale || 1;
          const logical = clampCallSize({ width: payload.width / factor, height: payload.height / factor });
          const prev = lastAppliedSizeRef.current;
          if (Math.abs(logical.width - prev.width) <= 2 && Math.abs(logical.height - prev.height) <= 2) return;
          manualSizeRef.current = logical;
          lastAppliedSizeRef.current = logical;
          saveCallSize(NATIVE_CALL_SIZE_KEY, logical);
        }).catch(() => {});
      });
      if (disposed) { offMove(); offResize(); } else { offs.push(offMove, offResize); }
    });
    return () => { disposed = true; offs.forEach((off) => off()); };
  }, []);

  const selected = st.calls.find((c) => c.id === st.selectedId) || st.calls[0];
  const isSpyActive = selected?.state === "active" && historyNumber(selected.peer) === SPY_LISTEN_CODE;
  const estimatedHeight = estimateCallWindowHeight({
    hasCalls: st.calls.length > 0,
    hasResult: !!st.result,
    hasCondoNotice: !!st.condoNotice && !st.condoNoticeDismissed,
    ...(st.condoNotice ? { condoNoticeLength: st.condoNotice.message.length } : {}),
    hasLastContact: !!st.lastContact,
    isSpyActive,
    newDial: uiFlags.newDial,
    sosSent: uiFlags.sosSent,
    showTransfer: uiFlags.showTransfer,
  });
  useEffect(() => {
    if (!isNative() || manualSizeRef.current) return;
    const desired: CallSize = { width: DEFAULT_CALL_WINDOW_SIZE.width, height: estimatedHeight };
    const prev = lastAppliedSizeRef.current;
    if (Math.abs(desired.width - prev.width) <= 1 && Math.abs(desired.height - prev.height) <= 1) return;
    let cancelled = false;
    void import("@tauri-apps/api/window").then(async ({ getCurrentWindow, currentMonitor, PhysicalPosition, PhysicalSize }) => {
      if (cancelled || manualSizeRef.current) return;
      const win = getCurrentWindow();
      const [scale, pos, monitor] = await Promise.all([win.scaleFactor(), win.outerPosition(), currentMonitor()]);
      if (cancelled || manualSizeRef.current) return;
      const factor = scale || 1;
      const workBounds = monitor ? { ...monitor.workArea.position, ...monitor.workArea.size } : null;
      const clampedLogical = clampCallSize(desired, workBounds ? { width: workBounds.width / factor, height: workBounds.height / factor } : null);
      const physW = Math.round(clampedLogical.width * factor);
      const physH = Math.round(clampedLogical.height * factor);
      lastAppliedSizeRef.current = clampedLogical;
      ignoreResizeUntilRef.current = Date.now() + 400;
      await win.setSize(new PhysicalSize(physW, physH));
      if (workBounds) {
        const clampedPos = clampCallPosition(pos, workBounds, { width: physW, height: physH });
        if (clampedPos.x !== pos.x || clampedPos.y !== pos.y) {
          await win.setPosition(new PhysicalPosition(clampedPos.x, clampedPos.y));
        }
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [estimatedHeight]);
  useEffect(() => {
    if (!isNative() || selected?.state !== "active" || historyNumber(selected.peer) !== SPY_LISTEN_CODE) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "*" || e.ctrlKey || e.metaKey || e.altKey || isEditableElement(e.target)) return;
      e.preventDefault();
      void nEmit("call-action", { type: "dtmf", digit: "*", id: selected.id } satisfies CallWindowAction);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected?.id, selected?.state, selected?.peer]);
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-card">
      <TitleBar title={selected ? `Chamada · ${selected.peer}` : st.result ? `Resultado · ${st.result.peer}` : "Controle de chamadas"} maximize={false} />
      <FloatingCallBody state={st} now={now} onAction={emitAction} onUiChange={setUiFlags} />
    </div>
  );
}

/** Versão web/preview arrastável da janela flutuante de chamadas. */
export function WebFloatingCall({
  state,
  now,
  onAction,
  onDock,
}: {
  state: CallWindowState;
  now: number;
  onAction: (a: CallWindowAction) => void;
  onDock: () => void;
}) {
  const [pos, setPos] = useState({ x: 24, y: 24 });
  const positionRef = useRef(pos);
  const windowRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);

  useEffect(() => {
    const applyPosition = (next: { x: number; y: number }) => {
      const rect = windowRef.current?.getBoundingClientRect();
      const clamped = clampCallPosition(next, { x: 8, y: 8, width: window.innerWidth - 16, height: window.innerHeight - 16 }, { width: rect?.width || 330, height: rect?.height || 235 });
      positionRef.current = clamped;
      setPos(clamped);
    };
    applyPosition(readCallPosition(WEB_CALL_POSITION_KEY) || positionRef.current);
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      applyPosition({ x: e.clientX - dragRef.current.dx, y: e.clientY - dragRef.current.dy });
    };
    const onUp = () => { if (dragRef.current) saveCallPosition(WEB_CALL_POSITION_KEY, positionRef.current); dragRef.current = null; };
    const onResize = () => applyPosition(positionRef.current);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
    if (observer && windowRef.current) observer.observe(windowRef.current);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("resize", onResize);
    return () => { observer?.disconnect(); window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); window.removeEventListener("resize", onResize); };
  }, []);

  return (
    <div
      ref={windowRef}
      style={{ left: pos.x, top: pos.y }}
      className="fixed z-40 w-[360px] max-w-[calc(100vw-16px)]"
      role="dialog"
      aria-label="Janela flutuante de chamadas"
    >
      <div className="relative overflow-hidden rounded-2xl border border-primary/40 bg-card shadow-2xl">
        <div
          onMouseDown={(e) => { dragRef.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; }}
          className="flex cursor-move select-none items-center justify-between border-b border-border bg-secondary/70 px-3 py-1.5"
        >
          <span className="text-[11px] font-semibold text-foreground">Controle de chamadas (arraste)</span>
          <button onClick={onDock} title="Voltar para o modo chamada única" aria-label="Encaixar no telefone" className="rounded p-0.5 text-muted-foreground hover:text-foreground">
            <X size={13} />
          </button>
        </div>
        <FloatingCallBody state={state} now={now} onAction={onAction} />
      </div>
    </div>
  );
}