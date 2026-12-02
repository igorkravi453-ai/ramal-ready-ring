import { AttachedDrawer } from "@/components/attached-drawer";
import type { CallResult } from "@/lib/call-result";
import { Button } from "@/components/ui/button";
import { useEffect, useRef, useState } from "react";
import { Clock, LifeBuoy, Mic, MicOff, Pause, Phone, PhoneForwarded, PhoneOff, Play, Plus, X } from "lucide-react";
import { formatDuration, formatRelativeAge, historyNumber, isEditableElement, SPY_LISTEN_CODE } from "@/lib/softphone";
import type { LastContact } from "@/lib/cloud-extras";
import type { TeamNotice } from "@/lib/team-board";
import { isNative, nEmit, nListen, setOnTop } from "@/lib/native-sip";
import { TitleBar } from "@/components/softphone-ui";
import { MuralDrawerPanel, MuralTab } from "@/components/operator-panel";
import { TransferModal } from "@/components/transfer-popover";
import { clampCallPosition, NATIVE_CALL_POSITION_KEY, WEB_CALL_POSITION_KEY, readCallPosition, saveCallPosition } from "@/lib/call-position";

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
}: {
  state: CallWindowState;
  now: number;
  onAction: (a: CallWindowAction) => void;
}) {
  const [newDial, setNewDial] = useState(false);
  const [target, setTarget] = useState("");
  const [showTransfer, setShowTransfer] = useState(false);
  const [sosSent, setSosSent] = useState(false);
  const [dtmfFlash, setDtmfFlash] = useState(false);
  const selected = state.calls.find((c) => c.id === state.selectedId) || state.calls[0] || null;
  const callState = selected?.state || null;
  const isSpyCall = !!selected && historyNumber(selected.peer) === SPY_LISTEN_CODE;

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
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-2.5">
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
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/40 px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-base font-semibold text-foreground">{selected.peer}</p>
            <p className={`text-[11px] tabular-nums ${callState === "held" ? "text-warning" : "text-primary"}`}>
              {CALL_LABEL[selected.state]}{selected.startedAt ? ` · ${formatDuration(now - selected.startedAt)}` : ""}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button aria-label="Mudo" onClick={() => onAction({ type: "mute" })} disabled={callState !== "active"} className="rounded-full bg-secondary p-2 text-muted-foreground hover:text-foreground disabled:opacity-30">
              {state.muted ? <MicOff size={15} /> : <Mic size={15} />}
            </button>
            {callState === "active" && (
              <button aria-label="Espera" onClick={() => onAction({ type: "hold", id: selected.id })} className="flex items-center gap-1 rounded-full bg-warning/15 px-2.5 py-1.5 text-[11px] font-medium text-warning hover:bg-warning/25">
                <Pause size={12} /> Espera
              </button>
            )}
            {callState === "held" && (
              <button aria-label="Retomar" onClick={() => onAction({ type: "resume", id: selected.id })} className="flex items-center gap-1 rounded-full bg-success/15 px-2.5 py-1.5 text-[11px] font-medium text-success hover:bg-success/25">
                <Play size={12} /> Retomar
              </button>
            )}
            {(callState === "active" || callState === "held") && (
              <button aria-label="Transferir" title="Transferir chamada" onClick={() => setShowTransfer(true)} className="rounded-full bg-primary/15 p-2 text-primary hover:bg-primary/25">
                <PhoneForwarded size={14} />
              </button>
            )}
            {(callState === "active" || callState === "held") && !isSpyCall && (
              <button
                aria-label="Pedir apoio"
                title={sosSent ? "Apoio solicitado à supervisão" : "Pedir apoio urgente à supervisão nesta chamada"}
                disabled={sosSent}
                onClick={requestSos}
                className={`rounded-full p-2 transition ${sosSent ? "bg-destructive text-destructive-foreground" : "bg-destructive/15 text-destructive hover:bg-destructive/25"}`}
              >
                <LifeBuoy size={14} />
              </button>
            )}
            {callState === "ringing" ? (
              <>
                <button aria-label="Atender" onClick={() => onAction({ type: "answer", id: selected.id })} className="flex h-8 w-8 items-center justify-center rounded-full bg-success text-success-foreground"><Phone size={15} /></button>
                <button aria-label="Recusar" onClick={() => onAction({ type: "hangup", id: selected.id })} className="flex h-8 w-8 items-center justify-center rounded-full bg-destructive text-destructive-foreground"><PhoneOff size={15} /></button>
              </>
            ) : (
              <button aria-label="Desligar" onClick={() => onAction({ type: "hangup", id: selected.id })} className="flex h-8 w-8 items-center justify-center rounded-full bg-destructive text-destructive-foreground"><PhoneOff size={15} /></button>
            )}
          </div>
        </div>
      ) : state.result ? (
        <div role="status" className="flex min-h-0 flex-col gap-2 rounded-lg border border-border bg-secondary/40 p-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><p className="truncate font-display text-base font-semibold">{state.result.peer}</p><p className={`break-words text-xs ${state.result.failed ? "text-destructive" : "text-muted-foreground"}`}>{state.result.label}</p></div>
            <Button size="icon" variant="ghost" aria-label="Fechar resultado da chamada" onClick={() => onAction({ type: "dismissResult" })}><X size={14} /></Button>
          </div>
          <Button size="sm" disabled={!state.registered || state.calls.length >= 4} aria-label="Tentar novamente" onClick={() => { if (state.result) onAction({ type: "dial", target: state.result.peer }); }} className="bg-success text-success-foreground hover:bg-success/90"><Phone size={14} /> Tentar novamente</Button>
        </div>
      ) : (
        <p className="py-4 text-center text-xs text-muted-foreground">Nenhuma chamada ativa.</p>
      )}

      {sosSent && (
        <p role="status" className="rounded-lg border border-destructive/50 bg-destructive/15 px-2.5 py-1 text-center text-[10px] font-semibold text-destructive">
          Pedido de apoio enviado à supervisão
        </p>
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

/** Janela flutuante independente do Tauri (/?view=call). */
function useCallMuralDrawer(state: CallWindowState, onAction: (a: CallWindowAction) => void) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const leaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notices = state.notices || [];
  const activeNotice = state.condoNotice || null;
  const dismissed = !!state.condoNoticeDismissed;
  const hasCondoAlert = !!activeNotice && !dismissed;
  const hasMural = !!activeNotice || notices.length > 0;
  const open = hasMural && (hasCondoAlert || hovered || pinned);

  useEffect(() => () => { if (leaveRef.current) clearTimeout(leaveRef.current); }, []);
  const enter = () => { if (leaveRef.current) clearTimeout(leaveRef.current); setHovered(true); };
  const leave = () => { if (leaveRef.current) clearTimeout(leaveRef.current); leaveRef.current = setTimeout(() => setHovered(false), isNative() ? 650 : 160); };
  const toggle = () => {
    if (open && !hasCondoAlert) { setPinned(false); setHovered(false); }
    else if (open && hasCondoAlert) { dismiss(); }
    else { setPinned(true); }
  };
  const dismiss = () => {
    if (state.condoNoticeKey) onAction({ type: "dismissNotice", key: state.condoNoticeKey });
    setPinned(false);
    setHovered(false);
  };
  const close = () => {
    if (hasCondoAlert && state.condoNoticeKey) onAction({ type: "dismissNotice", key: state.condoNoticeKey });
    setPinned(false);
    setHovered(false);
  };
  return { notices, activeNotice, dismissed, hasCondoAlert, hasMural, open, enter, leave, toggle, dismiss, close };
}

export function CallWindowView() {
  const [st, setSt] = useState<CallWindowState>({
    calls: [], selectedId: null, muted: false, registered: false, ownExt: "", lastContact: null, onTop: true,
  });
  const [now, setNow] = useState(() => Date.now());
  const emitAction = (a: CallWindowAction) => { void nEmit("call-action", a); };
  const mural = useCallMuralDrawer(st, emitAction);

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
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
      const off = await getCurrentWindow().onMoved(({ payload }) => {
        saveCallPosition(NATIVE_CALL_POSITION_KEY, payload);
      });
      if (disposed) off(); else unlisten = off;
    });
    return () => { disposed = true; unlisten?.(); };
  }, []);

  const selected = st.calls.find((c) => c.id === st.selectedId) || st.calls[0];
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
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <FloatingCallBody state={st} now={now} onAction={emitAction} />
          {mural.hasMural && (
            <MuralTab
              count={mural.notices.length}
              hasCondoAlert={mural.hasCondoAlert}
              open={mural.open}
              onClick={mural.toggle}
              onMouseEnter={mural.enter}
              onMouseLeave={mural.leave}
            />
          )}
        </div>
        {mural.open && <AttachedDrawer data={{ kind: "mural", activeCondoNotice: mural.activeNotice, condoDismissed: mural.dismissed, notices: mural.notices, now }} onEnter={mural.enter} onLeave={mural.leave} onClose={mural.close} onDismiss={mural.dismiss} />}

      </div>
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
  const mural = useCallMuralDrawer(state, onAction);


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
    const observer = new ResizeObserver(onResize);
    if (windowRef.current) observer.observe(windowRef.current);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("resize", onResize);
    return () => { observer.disconnect(); window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); window.removeEventListener("resize", onResize); };
  }, []);

  return (
    <div
      ref={windowRef}
      style={{ left: pos.x, top: pos.y }}
      className="fixed z-40 w-[330px] max-w-[calc(100vw-16px)]"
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
        {mural.hasMural && (
          <MuralTab
            count={mural.notices.length}
            hasCondoAlert={mural.hasCondoAlert}
            open={mural.open}
            onClick={mural.toggle}
            onMouseEnter={mural.enter}
            onMouseLeave={mural.leave}
          />
        )}
      </div>
      {mural.open && (
        <aside
          onMouseEnter={mural.enter}
          onMouseLeave={mural.leave}
          className="absolute right-full top-0 z-30 flex max-h-[260px] w-[228px] flex-col pr-1.5"
        >
          <div className="flex min-h-0 flex-1 flex-col rounded-2xl border border-warning/50 bg-card/95 p-2.5 shadow-xl backdrop-blur">
            <MuralDrawerPanel
              activeCondoNotice={mural.activeNotice}
              condoDismissed={mural.dismissed}
              notices={mural.notices}
              now={now}
              onDismissCondo={mural.dismiss}
              onClose={mural.close}
            />
          </div>
        </aside>
      )}
    </div>
  );
}