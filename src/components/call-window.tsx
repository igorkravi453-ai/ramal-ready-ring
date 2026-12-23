import type { CallResult } from "@/lib/call-result";
import { residentLabel, type ResidentContact } from "@/lib/resident-contacts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BellRing, Check, Clock, LifeBuoy, Mic, MicOff, Pause, Phone, PhoneForwarded, PhoneOff, Play, Plus, X } from "lucide-react";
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
  resident?: ResidentContact | null;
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
        <span className="truncate">Último: <b>{label}</b> {formatRelativeAge(now - info.endedAtMs)}{dur}</span>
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

/** Um único cartão de retorno, usado na janela flutuante e no telefone principal. */
export function CallResultCard({
  result,
  enabled,
  onDial,
  onDismiss,
  compact = false,
  inline = false,
}: {
  result: CallResult;
  enabled: boolean;
  onDial: (peer: string) => void;
  onDismiss: () => void;
  compact?: boolean;
  inline?: boolean;
}) {
  return (
    <div role="status" className={`${inline ? "h-5 max-w-[135px] px-1 py-0.5 gap-1" : compact ? "h-full px-2 py-1 gap-1.5" : "mt-0.5 px-2 py-1 gap-1.5"} flex min-h-0 w-full items-center rounded-xl border border-warning/45 bg-secondary`}>
      <div className="min-w-0 flex-1">
        <p className={`${inline ? "text-[9px]" : "text-xs"} truncate font-display font-semibold text-foreground`}>{result.peer}</p>
        <p hidden={inline} className={`truncate text-[10px] ${result.failed ? "text-destructive" : "text-muted-foreground"}`} title={result.label}>{result.label}</p>
      </div>
      <button
        disabled={!enabled}
        aria-label="Tentar novamente"
        title="Ligar de novo para o mesmo número"
        onClick={() => onDial(result.peer)}
        className={`${inline ? "h-4 px-1 text-[8px]" : "h-7 px-2 text-[10px]"} flex shrink-0 items-center gap-1 rounded-lg bg-success font-semibold text-success-foreground transition hover:bg-success/90 disabled:opacity-40`}
      >
        <Phone size={12} /> {compact ? "Rediscar" : "Ligar"}
      </button>
      <button aria-label="Fechar resultado da chamada" onClick={onDismiss} className={`${inline ? "h-4 w-4" : "h-7 w-7"} flex shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-card hover:text-foreground`}>
        <X size={13} />
      </button>
    </div>
  );
}

function FloatingCallBody({ state, now, onAction }: {
  state: CallWindowState;
  now: number;
  onAction: (a: CallWindowAction) => void;
}) {
  const [newDial, setNewDial] = useState(false);
  const [target, setTarget] = useState("");
  const [showTransfer, setShowTransfer] = useState(false);
  const [showLastContact, setShowLastContact] = useState(false);
  const [sosSent, setSosSent] = useState(false);
  const [dtmfFlash, setDtmfFlash] = useState(false);
  const selected = state.calls.find((c) => c.id === state.selectedId) || state.calls[0] || null;
  const callState = selected?.state || null;
  const isSpyCall = !!selected && historyNumber(selected.peer) === SPY_LISTEN_CODE;
  const showNotice = !!state.condoNotice && !state.condoNoticeDismissed;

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
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden p-2">
      <div className="flex h-7 shrink-0 items-center gap-1 rounded-xl bg-background/60 p-1" aria-label="Linhas ativas">
        {state.calls.map((c, n) => (
          <button
            key={c.id}
            onClick={() => { setNewDial(false); onAction({ type: "resume", id: c.id }); }}
            title={`${c.peer} · ${CALL_LABEL[c.state]}`}
            className={`flex h-5 min-w-0 flex-1 items-center justify-center gap-1 rounded-lg px-1.5 text-[9px] font-medium transition ${c.id === selected?.id && !newDial ? "bg-card text-foreground shadow ring-1 ring-primary/40" : "text-muted-foreground hover:bg-card/60"}`}
          >
            {c.state === "held" ? <Pause size={8} className="shrink-0 text-warning" /> : <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${c.state === "active" ? "bg-success" : "bg-warning animate-pulse"}`} />}
            <span className="truncate">Linha {n + 1}</span>
          </button>
        ))}
        {state.calls.length < 4 && (
          <button
            onClick={() => setNewDial((v) => !v)}
            aria-label="Nova linha"
            title="Discar outra linha (a atual entra em espera)"
            className={`flex h-5 w-6 shrink-0 items-center justify-center rounded-lg transition ${newDial ? "bg-primary text-primary-foreground" : "text-primary hover:bg-primary/10"}`}
          >
            <Plus size={12} />
          </button>
        )}
        {selected && state.result && state.calls.every((c) => c.state === "held") && !newDial && <CallResultCard compact inline result={state.result} enabled={state.registered} onDial={(peer) => onAction({ type: "dial", target: peer })} onDismiss={() => onAction({ type: "dismissResult" })} />}
        {state.lastContact && (
          <button
            aria-label="Ver último atendimento"
            title="Quem atendeu este número por último"
            onClick={() => setShowLastContact((v) => !v)}
            className={`flex h-5 w-6 shrink-0 items-center justify-center rounded-lg ${showLastContact ? "bg-primary/20 text-primary" : "text-muted-foreground hover:bg-card"}`}
          >
            <Clock size={11} />
          </button>
        )}
        {selected?.startedAt && !newDial && (
          <span className="ml-auto shrink-0 px-1 font-display text-[10px] font-semibold tabular-nums text-success">{formatDuration(now - selected.startedAt)}</span>
        )}
      </div>

      <div className="relative mt-1 min-h-0 flex-1">
        {newDial ? (
          <div className="flex h-full items-center gap-1.5 rounded-xl border border-primary/35 bg-secondary/40 px-2">
            <input
              autoFocus
              value={target}
              maxLength={32}
              aria-label="Número da nova linha flutuante"
              onChange={(e) => setTarget(e.target.value.replace(/[^0-9*#+]/g, ""))}
              onKeyDown={(e) => { if (e.key === "Enter") dialNow(); if (e.key === "Escape") setNewDial(false); }}
              placeholder="Ramal ou apto"
              className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-background px-2 font-display text-sm text-foreground outline-none placeholder:text-[10px] placeholder:text-muted-foreground focus:border-primary"
            />
          </div>
        ) : selected ? (
          <div className="flex h-full items-center gap-2 rounded-xl border border-border bg-secondary/40 px-3 py-1">
            <div className="min-w-0 flex-1">
              <p className="truncate font-display text-xl font-semibold leading-tight tracking-tight text-foreground" title={selected.peer}>{selected.peer}</p>
              {state.resident?.peer === historyNumber(selected.peer) && <p className="truncate text-[10px] font-medium text-primary" title={residentLabel(state.resident)}>{residentLabel(state.resident)}</p>}
              <p className={`truncate text-[10px] leading-tight ${callState === "held" ? "text-warning" : "text-muted-foreground"}`}>
                {CALL_LABEL[selected.state]}{historyNumber(selected.peer) !== selected.peer ? ` · ${historyNumber(selected.peer)}` : ""}
              </p>
              {state.lastContact && <p className="truncate text-[9px] text-primary" title={`${state.lastContact.operatorName} (${state.lastContact.operatorExt})`}>Último: {state.lastContact.operatorName || state.lastContact.operatorExt} ({state.lastContact.operatorExt})</p>}
              {isSpyCall && callState === "active" && (
                <button aria-label="Alternar chamada em escuta" onClick={sendSpyNext} className={`mt-0.5 rounded px-1.5 py-0.5 text-[9px] font-semibold ${dtmfFlash ? "bg-primary text-primary-foreground" : "bg-primary/15 text-primary"}`}>
                  {dtmfFlash ? "Sinal * enviado…" : "* · Próxima chamada"}
                </button>
              )}
            </div>
            {(callState === "active" || callState === "held") && !isSpyCall && <HoldToSos sent={sosSent} onConfirm={requestSos} />}
          </div>
        ) : state.result ? (
          <CallResultCard compact result={state.result} enabled={state.registered} onDial={(peer) => onAction({ type: "dial", target: peer })} onDismiss={() => onAction({ type: "dismissResult" })} />
        ) : (
          <div className="flex h-full items-center justify-center rounded-xl border border-border/60 bg-secondary/25 text-[10px] text-muted-foreground">Nenhuma chamada ativa</div>
        )}

        {showLastContact && state.lastContact && !showNotice && (
          <div className="absolute inset-0 z-20 flex items-center rounded-xl border border-primary/35 bg-card px-1.5">
            <div className="min-w-0 flex-1">
              <LastContactStrip info={state.lastContact} ownExt={state.ownExt} now={now} canCall={state.registered && state.calls.length < 4} onCallColleague={(ext) => onAction({ type: "dial", target: ext })} />
            </div>
            <button aria-label="Fechar último atendimento" onClick={() => setShowLastContact(false)} className="ml-1 shrink-0 rounded p-1 text-muted-foreground hover:text-foreground"><X size={12} /></button>
          </div>
        )}

        {showNotice && state.condoNotice && (
          <div role="alert" className="absolute inset-0 z-30 flex items-center gap-1.5 rounded-xl border border-warning bg-card px-2 py-1 ring-1 ring-warning/40">
            <BellRing size={14} className="shrink-0 animate-bounce text-warning" />
            <div className="min-w-0 flex-1" title={state.condoNotice.message}>
              <p className="truncate text-[9px] font-bold uppercase tracking-wide text-warning">Mural · Cond. {state.condoNotice.condoId}</p>
              <p className="line-clamp-2 break-words text-[10px] font-medium leading-tight text-foreground">{state.condoNotice.message}</p>
            </div>
            {state.condoNoticeKey && (
              <button type="button" aria-label="Ciente do aviso do condomínio" onClick={() => onAction({ type: "dismissNotice", key: state.condoNoticeKey! })} className="shrink-0 rounded-md bg-warning px-2 py-1 text-[9px] font-semibold text-warning-foreground shadow-sm transition hover:brightness-110">Ciente</button>
            )}
          </div>
        )}
      </div>

      <div className="mt-1 flex h-11 shrink-0 items-stretch gap-1 rounded-xl border-t border-border/70 pt-1">
        {newDial ? (
          <>
            <button onClick={() => setNewDial(false)} className="flex-1 rounded-lg text-[10px] font-medium text-muted-foreground hover:bg-secondary">Cancelar</button>
            <button onClick={dialNow} disabled={!target.trim() || !state.registered} className="flex flex-[2] items-center justify-center gap-1.5 rounded-lg bg-success text-[11px] font-semibold text-success-foreground disabled:opacity-40"><Phone size={14} /> Ligar</button>
          </>
        ) : selected && callState === "ringing" ? (
          <>
            <button aria-label="Atender" onClick={() => onAction({ type: "answer", id: selected.id })} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-success text-[11px] font-semibold text-success-foreground"><Phone size={15} /> Atender</button>
            <button aria-label="Recusar" onClick={() => onAction({ type: "hangup", id: selected.id })} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-destructive text-[11px] font-semibold text-destructive-foreground"><PhoneOff size={15} /> Recusar</button>
          </>
        ) : selected ? (
          <>
            <CtrlButton label="Mudo" aria="Mudo" onClick={() => onAction({ type: "mute" })} disabled={callState !== "active"} active={state.muted}>{state.muted ? <MicOff size={15} /> : <Mic size={15} />}</CtrlButton>
            {callState === "held" ? (
              <CtrlButton label="Retomar" aria="Retomar" tone="success" onClick={() => onAction({ type: "resume", id: selected.id })}><Play size={15} /></CtrlButton>
            ) : (
              <CtrlButton label="Espera" aria="Espera" tone="warning" disabled={callState !== "active"} onClick={() => onAction({ type: "hold", id: selected.id })}><Pause size={15} /></CtrlButton>
            )}
            <CtrlButton label="Transferir" aria="Transferir" disabled={callState !== "active" && callState !== "held"} onClick={() => setShowTransfer(true)}><PhoneForwarded size={15} /></CtrlButton>
            <CtrlButton label="Desligar" aria="Desligar" tone="danger" onClick={() => onAction({ type: "hangup", id: selected.id })}><PhoneOff size={15} /></CtrlButton>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center gap-1.5 text-[9px] text-muted-foreground"><span className={`h-1.5 w-1.5 rounded-full ${state.registered ? "bg-success" : "bg-warning"}`} />{state.registered ? "Conectado e pronto" : "Aguardando conexão"}</div>
        )}
      </div>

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
  label: string; aria: string; onClick: () => void; disabled?: boolean; active?: boolean; tone?: "warning" | "success" | "danger"; children: ReactNode;
}) {
  const toneCls = tone === "warning" ? "text-warning" : tone === "success" ? "text-success" : tone === "danger" ? "text-destructive" : active ? "text-destructive" : "text-foreground";
  return (
    <button aria-label={aria} title={label} onClick={onClick} disabled={disabled} className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg transition hover:bg-secondary disabled:opacity-30 disabled:hover:bg-transparent ${toneCls}`}>
      <span className={`flex h-6 w-6 items-center justify-center rounded-full ring-1 ${tone === "danger" ? "bg-destructive text-destructive-foreground ring-destructive" : "bg-card/80 ring-border"}`}>{children}</span>
      <span className={`text-[8px] font-medium ${tone === "danger" ? "text-destructive" : "text-muted-foreground"}`}>{label}</span>
    </button>
  );
}

const SOS_HOLD_MS = 1000;

/** Apoio dentro do cartão ativo: o anel completo em 1 segundo antes de enviar. */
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
    }, 25);
  };
  const circumference = 2 * Math.PI * 18;
  return (
    <div className="group relative flex w-11 shrink-0 flex-col items-center">
      {!sent && progress === 0 && (
        <span className="pointer-events-none absolute bottom-full right-0 z-40 mb-1 hidden w-32 rounded-lg border border-border bg-popover px-2 py-1 text-center text-[9px] leading-tight text-popover-foreground shadow-lg group-hover:block">Segure por 1s para pedir apoio</span>
      )}
      <button
        type="button"
        aria-label="Pedir apoio (segure para enviar)"
        title={sent ? "Pedido de apoio enviado à supervisão" : "Segure por 1 segundo para pedir apoio"}
        onPointerDown={start}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onContextMenu={(e) => e.preventDefault()}
        className={`relative flex h-10 w-10 select-none items-center justify-center rounded-full transition ${sent ? "bg-success/15 text-success" : "bg-destructive/10 text-destructive hover:bg-destructive/20"}`}
      >
        <svg aria-hidden className="absolute inset-0 h-10 w-10 -rotate-90" viewBox="0 0 40 40">
          <circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
          <circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - (sent ? 1 : progress))} />
        </svg>
        {sent ? <Check size={16} className="relative" /> : <LifeBuoy size={17} className="relative" />}
      </button>
      <span role={sent ? "status" : undefined} className={`mt-0.5 text-[8px] font-medium ${sent ? "text-success" : "text-muted-foreground"}`}>{sent ? "Enviado" : progress > 0 ? "Segure…" : "Apoio"}</span>
    </div>
  );
}

/** Janela flutuante independente do Tauri (/?view=call). */
export function CallWindowView() {
  const [st, setSt] = useState<CallWindowState>({ calls: [], selectedId: null, muted: false, registered: false, ownExt: "", lastContact: null, onTop: true });
  const [now, setNow] = useState(() => Date.now());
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
      const offMove = await win.onMoved(({ payload }) => saveCallPosition(NATIVE_CALL_POSITION_KEY, payload));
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
      <FloatingCallBody state={st} now={now} onAction={emitAction} />
    </div>
  );
}

/** Versão web/preview arrastável da janela flutuante de chamadas. */
export function WebFloatingCall({ state, now, onAction, onDock }: {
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
      const clamped = clampCallPosition(next, { x: 8, y: 8, width: window.innerWidth - 16, height: window.innerHeight - 16 }, { width: rect?.width || DEFAULT_CALL_WINDOW_SIZE.width, height: rect?.height || DEFAULT_CALL_WINDOW_SIZE.height });
      positionRef.current = clamped;
      setPos(clamped);
    };
    applyPosition(readCallPosition(WEB_CALL_POSITION_KEY) || positionRef.current);
    const onMove = (e: MouseEvent) => { if (dragRef.current) applyPosition({ x: e.clientX - dragRef.current.dx, y: e.clientY - dragRef.current.dy }); };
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
    <div ref={windowRef} style={{ left: pos.x, top: pos.y, width: DEFAULT_CALL_WINDOW_SIZE.width, height: DEFAULT_CALL_WINDOW_SIZE.height }} className="fixed z-40 max-w-[calc(100vw-16px)]" role="dialog" aria-label="Janela flutuante de chamadas">
      <div className="relative flex h-full flex-col overflow-hidden rounded-2xl border border-primary/40 bg-card shadow-2xl">
        <div onMouseDown={(e) => { dragRef.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; }} className="flex h-7 shrink-0 cursor-move select-none items-center justify-between border-b border-border bg-secondary/70 px-2.5">
          <span className="text-[10px] font-semibold text-foreground">Controle de chamadas</span>
          <button onClick={onDock} title="Voltar para o modo chamada única" aria-label="Encaixar no telefone" className="rounded p-0.5 text-muted-foreground hover:text-foreground"><X size={13} /></button>
        </div>
        <FloatingCallBody state={state} now={now} onAction={onAction} />
      </div>
    </div>
  );
}
