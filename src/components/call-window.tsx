import { useEffect, useRef, useState } from "react";
import { BellRing, Clock, Mic, MicOff, ParkingSquare, Pause, Phone, PhoneForwarded, PhoneOff, Play, Plus, X } from "lucide-react";
import { formatDuration, formatRelativeAge, nextFreeParkSlot, PARK_CODE } from "@/lib/softphone";
import type { LastContact } from "@/lib/cloud-extras";
import { isNative, nEmit, nListen, setOnTop } from "@/lib/native-sip";
import { TitleBar } from "@/components/softphone-ui";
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
  calls: UiCall[];
  selectedId: string | null;
  muted: boolean;
  registered: boolean;
  ownExt: string;
  lastContact: LastContact | null;
  condoNotice?: { id: string; condoId: string; message: string } | null;
  colleagues?: { ext: string; name: string }[];
  occupiedParkSlots?: string[];
  onTop: boolean;
};

export type CallWindowAction =
  | { type: "answer"; id?: string }
  | { type: "hangup"; id?: string }
  | { type: "hold"; id?: string }
  | { type: "resume"; id: string }
  | { type: "mute" }
  | { type: "dial"; target: string }
  | { type: "transfer"; id: string; target: string; replaceId?: string }
  | { type: "park"; id: string; slot: string };

/** Modal de confirmação didática antes de estacionar uma chamada na central (ramal 70). */
export function ParkCallModal({
  peer,
  occupiedSlots = [],
  onConfirm,
  onClose,
}: {
  peer: string;
  occupiedSlots?: string[];
  onConfirm: (slot: string) => void;
  onClose: () => void;
}) {
  const [slot, setSlot] = useState(() => nextFreeParkSlot(occupiedSlots));
  const cleanSlot = slot.replace(/[^0-9]/g, "");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm">
      <div className="w-full max-w-sm space-y-3 rounded-2xl border border-warning/50 bg-card p-4 shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 font-display text-sm font-semibold text-foreground">
            <ParkingSquare size={16} className="text-warning" /> Estacionar chamada na central?
          </h2>
          <button aria-label="Fechar estacionamento" onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X size={16} />
          </button>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          A ligação com <b className="text-foreground">{peer}</b> será transferida para a vaga de espera do Issabel (ramal <b className="text-warning">{PARK_CODE}</b>), liberando seu ramal imediatamente para outro atendimento. A central aloca automaticamente uma vaga (geralmente <b className="text-foreground">71, 72 ou 73</b>).
        </p>
        <div className="space-y-1.5 rounded-xl border border-border bg-secondary/40 p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Vaga para avisar a equipe no painel</p>
          <div className="flex items-center gap-1.5">
            {["71", "72", "73"].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setSlot(preset)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${cleanSlot === preset ? "border-warning bg-warning/20 text-warning" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}
              >
                Vaga {preset}
              </button>
            ))}
            <input
              value={slot}
              maxLength={4}
              onChange={(e) => setSlot(e.target.value.replace(/[^0-9]/g, ""))}
              aria-label="Número da vaga de estacionamento"
              placeholder="71"
              className="w-16 rounded-lg border border-input bg-background px-2 py-1 text-center font-display text-xs text-foreground outline-none focus:border-warning"
            />
          </div>
          <p className="text-[10px] text-muted-foreground">
            Qualquer colega poderá clicar em <b>Puxar Vaga {cleanSlot || "71"}</b> no Painel do Operador para atender.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-border bg-secondary py-2 text-xs font-medium text-foreground hover:bg-accent">
            Cancelar
          </button>
          <button
            type="button"
            disabled={cleanSlot.length < 2}
            onClick={() => { onConfirm(cleanSlot); onClose(); }}
            className="rounded-xl bg-warning py-2 text-xs font-semibold text-primary-foreground transition hover:brightness-110 disabled:opacity-40"
          >
            Confirmar Estacionamento
          </button>
        </div>
      </div>
    </div>
  );
}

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
  const [showPark, setShowPark] = useState(false);
  const selected = state.calls.find((c) => c.id === state.selectedId) || state.calls[0] || null;
  const callState = selected?.state || null;

  function dialNow() {
    const clean = target.trim();
    if (!clean) return;
    onAction({ type: "dial", target: clean });
    setTarget("");
    setNewDial(false);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-2.5">
      {state.condoNotice && (
        <div role="alert" className="flex items-start gap-1.5 rounded-lg border border-warning bg-warning/20 px-2.5 py-1.5 text-[11px] text-warning">
          <BellRing size={13} className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1 leading-tight">
            <b>Cond. {state.condoNotice.condoId}:</b> <span className="text-foreground">{state.condoNotice.message}</span>
          </span>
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
            {(callState === "active" || callState === "held") && (
              <button aria-label="Estacionar" title="Estacionar chamada na central (ramal 70)" onClick={() => setShowPark(true)} className="rounded-full bg-warning/15 p-2 text-warning hover:bg-warning/25">
                <ParkingSquare size={14} />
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
      ) : (
        <p className="py-4 text-center text-xs text-muted-foreground">Nenhuma chamada ativa.</p>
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
      {showPark && selected && (
        <ParkCallModal
          peer={selected.peer}
          {...(state.occupiedParkSlots ? { occupiedSlots: state.occupiedParkSlots } : {})}
          onConfirm={(slot) => onAction({ type: "park", id: selected.id, slot })}
          onClose={() => setShowPark(false)}
        />
      )}
    </div>
  );
}

/** Janela flutuante independente do Tauri (/?view=call). */
export function CallWindowView() {
  const [st, setSt] = useState<CallWindowState>({
    calls: [], selectedId: null, muted: false, registered: false, ownExt: "", lastContact: null, onTop: true,
  });
  const [now, setNow] = useState(() => Date.now());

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
      const off = await getCurrentWindow().onMoved(({ payload }) => saveCallPosition(NATIVE_CALL_POSITION_KEY, payload));
      if (disposed) off(); else unlisten = off;
    });
    return () => { disposed = true; unlisten?.(); };
  }, []);

  const selected = st.calls.find((c) => c.id === st.selectedId) || st.calls[0];
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-card">
      <TitleBar title={selected ? `Chamada · ${selected.peer}` : "Controle de chamadas"} maximize={false} />
      <FloatingCallBody state={st} now={now} onAction={(a) => { void nEmit("call-action", a); }} />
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
      className="fixed z-40 w-[330px] max-w-[calc(100vw-16px)] overflow-hidden rounded-2xl border border-primary/40 bg-card shadow-2xl"
      role="dialog"
      aria-label="Janela flutuante de chamadas"
    >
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
  );
}