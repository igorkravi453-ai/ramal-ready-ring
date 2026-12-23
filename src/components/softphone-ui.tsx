import { operatorNameError } from "@/lib/operator-identity";
import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, X, Minus, Square, MessageSquare, MessageSquareOff, MessageSquareText, Megaphone, ArrowUpDown, Pencil, KeyRound, AlertTriangle, Check, Headphones, GripVertical, LifeBuoy, SkipForward } from "lucide-react";
import { stationDisplayName, callDurationAlert, formatDndReasonStatus, formatDuration, freshCloud, intervalStatus, isEditableElement, isIntervalDndReason, isPhysicalDndReason, mergeContactsWithCloud, orderContacts, reorderStation, resolveStationPresence, resolveStationSince, spyListenCode, trafficLight, type AuditContact, type Presence } from "@/lib/softphone";
import { useCloudPresenceMonitor } from "@/lib/cloud-presence";
import { useSupervisorAlerts } from "@/lib/cloud-extras";
import { useSupervisorInteractions } from "@/lib/interactions";
import { setOperatorMessagingEnabled, useTeamNotices, useTeamSettings } from "@/lib/team-board";
import { InteractionModal } from "@/components/interaction-ui";
import { NoticeBoardModal } from "@/components/operator-panel";
import { CentralPinModal } from "@/components/pin-modal";
import { isNative, nEmit, nListen, setOnTop, winAction } from "@/lib/native-sip";
import { FeedbackInboxModal } from "@/components/feedback-ui";
import { useUnreadSoftphoneFeedback } from "@/lib/feedback";

export type Contact = AuditContact;
export type Semaforo = { on: boolean; green: number; yellow: number };
export const DEFAULT_SEMAFORO: Semaforo = { on: false, green: 5, yellow: 10 };
export type MonitorState = {
  contacts: Contact[];
  pres: Record<string, Presence>;
  presSince: Record<string, number>;
  dndReasons: Record<string, string>;
  aa?: Record<string, boolean>;
  activeCalls?: Record<string, number>;
  callsAnswered?: Record<string, number>;
  stationOrder?: string[];
  stationAliases?: Record<string, string>;
  cloudLive?: boolean;
  senderExt?: string;
  senderName?: string;
  registered: boolean;
  spyActive?: boolean;
  semaforo: Semaforo;
  onTop: boolean;
};

export const PRES: Record<Presence, { label: string; dot: string }> = {
  idle: { label: "Livre", dot: "bg-success" },
  ringing: { label: "Tocando", dot: "bg-warning animate-pulse" },
  busy: { label: "Em ligação", dot: "bg-primary" },
  dnd: { label: "Não perturbe", dot: "bg-destructive" },
  offline: { label: "Desconectado", dot: "bg-muted-foreground" },
  unknown: { label: "Sem status", dot: "bg-muted" },
};

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm"><div className="max-h-[92vh] w-full max-w-sm space-y-3 overflow-y-auto rounded-2xl border border-border bg-card p-4"><div className="flex items-center justify-between"><h2 className="font-display text-base font-semibold text-foreground">{title}</h2><button aria-label="Fechar" onClick={onClose} className="text-muted-foreground hover:text-foreground"><X size={18} /></button></div>{children}</div></div>;
}

export function TitleBar({ title, maximize = true, onClose }: { title: string; maximize?: boolean; onClose?: () => void }) {
  const btn = "flex h-8 w-10 items-center justify-center text-muted-foreground transition hover:bg-secondary hover:text-foreground";
  return <div data-tauri-drag-region onDoubleClick={() => maximize && winAction("maximize")} className="z-40 flex h-8 shrink-0 select-none items-center justify-between border-b border-border bg-card"><span data-tauri-drag-region className="flex min-w-0 items-center gap-2 truncate pl-3 text-[11px] font-medium text-muted-foreground"><img src="/favicon.png" alt="" className="h-3.5 w-3.5 rounded" data-tauri-drag-region />{title}</span><div className="flex shrink-0"><button aria-label="Minimizar" onClick={() => winAction("minimize")} className={btn}><Minus size={14} /></button>{maximize && <button aria-label="Maximizar" onClick={() => winAction("maximize")} className={btn}><Square size={11} /></button>}<button aria-label="Fechar" onClick={() => onClose ? onClose() : winAction("close")} className={`${btn} hover:bg-destructive hover:text-destructive-foreground`}><X size={15} /></button></div></div>;
}

export function presenceCounts(contacts: Contact[], pres: Record<string, Presence>) {
  const counts = { idle: 0, ringing: 0, busy: 0, dnd: 0, offline: 0, unknown: 0 } as Record<Presence, number>;
  contacts.filter((c) => c.blf).forEach((c) => { counts[pres[c.ext] || "unknown"]++; });
  return counts;
}

function initials(n: string) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?"; }

export function OpsPanel({ contacts, pres, presSince, dndReasons = {}, aa = {}, activeCalls = {}, callsAnswered = {}, stationOrder = [], stationAliases = {}, cloudLive = false, senderExt = "", senderName = "Supervisão", now, semaforo, onCall, onSpyNext, spyActive = false, onAdd, onRemove, onOrderChange, onRename, registered, fill }: {
  contacts: Contact[]; pres: Record<string, Presence>; presSince: Record<string, number>; dndReasons?: Record<string, string>; aa?: Record<string, boolean>; activeCalls?: Record<string, number>; callsAnswered?: Record<string, number>; stationOrder?: string[]; stationAliases?: Record<string, string>; cloudLive?: boolean; senderExt?: string; senderName?: string; now: number; semaforo: Semaforo;
  onCall: (ext: string) => void; onSpyNext?: () => void; spyActive?: boolean; onAdd: () => void; onRemove: (id: string) => void; onOrderChange?: (order: string[]) => void; onRename?: (ext: string, alias: string) => void; registered: boolean; fill?: boolean;
}) {
  const [interactTarget, setInteractTarget] = useState<Contact | null>(null);
  const [organizing, setOrganizing] = useState(false);
  const [dragExt, setDragExt] = useState<string | null>(null);
  const [dragOverExt, setDragOverExt] = useState<string | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const dragStateRef = useRef<{ ext: string; label: string; over: string | null } | null>(null);
  const orderArgsRef = useRef<{ stationOrder: string[]; visibleExts: string[]; onOrderChange: ((order: string[]) => void) | undefined }>({ stationOrder, visibleExts: [], onOrderChange });
  useEffect(() => {
    try { setEditedNames(JSON.parse(localStorage.getItem("stationNameOverrides") || "{}")); } catch { /* Ignore invalid local labels. */ }
  }, []);
  const [editingExt, setEditingExt] = useState<string | null>(null);
  const [editError, setEditError] = useState("");
  const [editedNames, setEditedNames] = useState<Record<string, { name: string; operator: string }>>({});
  const [editValue, setEditValue] = useState("");
  const [showPinModal, setShowPinModal] = useState(false);
  const [showNoticeModal, setShowNoticeModal] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [msgToggleBusy, setMsgToggleBusy] = useState(false);
  const stationFeedback = useUnreadSoftphoneFeedback(true);
  const latestInteractions = useSupervisorInteractions(true);
  const supAlerts = useSupervisorAlerts(true);
  const teamNotices = useTeamNotices(true);
  const { messagingEnabled } = useTeamSettings(true);
  const counts = presenceCounts(contacts, pres);
  const p = (c: Contact): Presence => c.blf ? pres[c.ext] || "unknown" : "unknown";
  const ordered = orderContacts(contacts, stationOrder);
  const visibleExts = ordered.map((c) => c.ext);
  orderArgsRef.current = { stationOrder, visibleExts, onOrderChange };

  useEffect(() => {
    if (!dragExt) return;
    const readTargetExt = (x: number, y: number): string | null => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-station-ext]");
      return el?.dataset["stationExt"] || null;
    };
    const onMove = (e: PointerEvent) => {
      if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) setDragPos({ x: e.clientX, y: e.clientY });
      const over = readTargetExt(e.clientX, e.clientY);
      if (dragStateRef.current) dragStateRef.current.over = over;
      setDragOverExt(over);
    };
    const finish = (commit: boolean, x?: number, y?: number) => {
      const cur = dragStateRef.current;
      if (commit && cur) {
        const over = (typeof x === "number" && typeof y === "number" ? readTargetExt(x, y) : null) || cur.over;
        if (over && over !== cur.ext) {
          const { stationOrder: ord, visibleExts: vis, onOrderChange: cb } = orderArgsRef.current;
          cb?.(reorderStation(ord, vis, cur.ext, over));
        }
      }
      dragStateRef.current = null;
      setDragExt(null);
      setDragOverExt(null);
      setDragPos(null);
    };
    const onUp = (e: PointerEvent) => finish(true, e.clientX, e.clientY);
    const onCancel = () => finish(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [dragExt]);
  const sosExts = new Set(supAlerts.alerts.filter((a) => a.kind === "sos_call").map((a) => a.ext));
  const list = ordered;
  const inCall = counts.busy + counts.ringing;
  const light = trafficLight(counts.busy, semaforo.green, semaforo.yellow);
  const lightCls = { green: "bg-success", yellow: "bg-warning", red: "bg-destructive animate-pulse" }[light];
  const ticker: [Presence, number, string][] = [["idle", counts.idle, "Livre"], ["busy", inCall, "Ocupado"], ["dnd", counts.dnd, "DND"], ["offline", counts.offline, "Offline"]];

  async function toggleOperatorMessaging() {
    if (msgToggleBusy) return;
    setMsgToggleBusy(true);
    await setOperatorMessagingEnabled(!messagingEnabled);
    setMsgToggleBusy(false);
  }

  function startEdit(c: Contact, currentLabel: string) {
    if (organizing || !onRename) return;
    setEditingExt(c.ext);
    setEditValue(""); setEditError("");
  }
  function commitEdit(ext: string) {
    const error = operatorNameError(editValue);
    if (error) { setEditError(error); return; }
    const operator = contacts.find((c) => c.ext === ext)?.operatorName || "";
    setEditedNames((cur) => {
      const next = { ...cur, [ext]: { name: editValue.trim(), operator } };
      localStorage.setItem("stationNameOverrides", JSON.stringify(next));
      return next;
    });
    onRename?.(ext, editValue.trim());
    setEditingExt(null);
  }

  const card = (c: Contact) => {
    const st = p(c);
    const savedEdit = editedNames[c.ext];
    const displayName = savedEdit && savedEdit.operator === (c.operatorName || "") ? savedEdit.name : stationDisplayName(stationAliases[c.ext] || c.name, c.operatorName, c.ext);
    const dndReason = dndReasons[c.ext] || "";
    const awayDnd = st === "dnd" && isPhysicalDndReason(dndReason);
    const intervalDnd = st === "dnd" && isIntervalDndReason(dndReason);
    const since = presSince[c.ext];
    const intervalExceeded = intervalDnd && !!since && intervalStatus(since, now).exceeded;
    const intervalTime = intervalDnd && since != null
      ? intervalStatus(since, now)
      : null;
    const intervalClock = intervalTime
      ? `${intervalTime.exceeded ? "+" : ""}${formatDuration(intervalTime.exceeded ? intervalTime.exceededMs : intervalTime.remainingMs)}`
      : null;
    const longCall = st === "busy" && since ? callDurationAlert(now - since) : "normal";
    const tone = st === "idle"
      ? "text-success"
      : st === "dnd"
        ? (awayDnd ? "text-away" : intervalDnd ? "text-interval" : "text-desk")
        : st === "busy"
          ? (longCall === "critical" ? "text-destructive font-semibold" : longCall === "warn" ? "text-warning font-semibold" : "text-primary")
          : st === "ringing"
            ? "text-warning"
            : "text-muted-foreground";
    const statusDot = st === "dnd"
      ? (awayDnd ? "bg-away" : intervalDnd ? "bg-interval" : "bg-desk")
      : st === "busy" && longCall === "critical"
        ? "bg-destructive animate-pulse"
        : st === "busy" && longCall === "warn"
          ? "bg-warning"
          : PRES[st].dot;
    const callCount = activeCalls[c.ext] || 0;
    const answered = callsAnswered[c.ext] || 0;
    const statusLine = st === "dnd"
      ? `DND${dndReason ? ` · ${formatDndReasonStatus(dndReason, since, now)}` : ""}${callCount > 0 ? " · Em ligação" : ""}${!intervalDnd && since ? ` há ${formatDuration(now - since)}` : ""}`
      : st === "busy"
        ? `Em ligação${callCount > 1 ? ` (${callCount})` : ""}${since ? ` · ${formatDuration(now - since)}` : ""}`
        : c.blf ? PRES[st].label : "Sem presença";
    const lastSent = latestInteractions[c.ext];
    const pendingAck = !!lastSent && !lastSent.acknowledgedAt;
    const isEditing = editingExt === c.ext;
    const hasSos = sosExts.has(c.ext);
    const cardTone = hasSos
      ? "border-destructive bg-destructive/20 animate-pulse ring-1 ring-destructive"
      : st === "dnd"
      ? (awayDnd
          ? (since && now - since > 15 * 60_000 ? "border-away bg-away/20 animate-pulse" : "border-away/80 bg-away/15")
          : intervalDnd
            ? (intervalExceeded ? "border-interval bg-interval/25 animate-pulse" : "border-interval/80 bg-interval/15")
            : "border-desk/80 bg-desk/10")
      : st === "busy"
        ? (longCall === "critical"
            ? "border-destructive bg-destructive/15 animate-pulse"
            : longCall === "warn"
              ? "border-warning bg-warning/15"
              : "border-primary/60 bg-primary/10")
        : st === "ringing"
          ? "border-warning/80 bg-warning/10"
          : aa[c.ext] === false && st !== "offline"
            ? "border-warning/60 bg-secondary/40"
            : st === "offline"
              ? "border-border/60 bg-secondary/20 opacity-65"
              : "border-border bg-secondary/40";
    return (
      <li
        key={c.id}
        data-station-ext={c.ext}
        onPointerDown={(e) => {
          if (!organizing || e.button > 0) return;
          e.preventDefault();
          dragStateRef.current = { ext: c.ext, label: `${displayName} (${c.ext})`, over: c.ext };
          setDragExt(c.ext);
          setDragOverExt(c.ext);
          setDragPos(Number.isFinite(e.clientX) && Number.isFinite(e.clientY) ? { x: e.clientX, y: e.clientY } : null);
        }}
        className={`group relative rounded-lg border px-2 py-1.5 transition ${dragExt === c.ext ? "opacity-40" : ""} ${dragOverExt === c.ext && dragExt && dragExt !== c.ext ? "ring-2 ring-primary scale-[1.01]" : ""} hover:bg-secondary ${cardTone} ${organizing ? "touch-none select-none cursor-grab active:cursor-grabbing ring-1 ring-primary/30" : ""}`}
      >
        {isEditing ? (
          <div className="flex items-center gap-1 pr-1">
            <input
              autoFocus
              maxLength={40}
              value={editValue}
              placeholder={c.name || c.ext}
              aria-label={`Renomear estação ${c.ext}`}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") commitEdit(c.ext); if (e.key === "Escape") setEditingExt(null); }}
              onBlur={() => commitEdit(c.ext)}
              className="min-w-0 flex-1 rounded border border-primary bg-background px-1.5 py-0.5 text-[11px] text-foreground outline-none"
            />
            <button onMouseDown={(e) => { e.preventDefault(); commitEdit(c.ext); }} aria-label="Salvar nome" className="rounded bg-primary px-1.5 py-0.5 text-[10px] text-primary-foreground"><Check size={11} /></button>
          </div>
        ) : (
          <button
            onClick={() => !organizing && onCall(c.ext)}
            onDoubleClick={(e) => { e.stopPropagation(); startEdit(c, displayName); }}
            title={organizing ? "Segure e arraste para posicionar" : `Ligar para ${c.ext} (clique duplo para renomear)`}
            className="flex w-full items-center gap-2 pr-10 text-left"
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent font-display text-[9px] text-foreground">{initials(displayName)}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 text-[11px] font-medium text-foreground">
                <span className="min-w-0 truncate">{displayName} <span className="text-muted-foreground">({c.ext})</span></span>
                {hasSos && (
                  <span className="shrink-0 rounded bg-destructive px-1 text-[8px] font-bold text-destructive-foreground">APOIO</span>
                )}
                {longCall !== "normal" && (
                  <span className={`shrink-0 rounded px-1 text-[8px] font-bold ${longCall === "critical" ? "bg-destructive text-destructive-foreground" : "bg-warning/25 text-warning"}`}>
                    {longCall === "critical" ? "8m+" : "5m+"}
                  </span>
                )}
                {answered > 0 && st !== "offline" && (
                  <span title={`${answered} atendimentos no plantão`} className="shrink-0 rounded bg-secondary px-1 text-[8px] font-semibold tabular-nums text-muted-foreground">{answered}</span>
                )}
                {c.ext in aa && st !== "offline" && (
                  <span title={aa[c.ext] ? "Atendimento automático ligado" : "Atendimento automático desligado"} className={`shrink-0 rounded px-1 text-[8px] font-semibold ${aa[c.ext] ? "bg-success/15 text-success" : "bg-warning/20 text-warning"}`}>{aa[c.ext] ? "AA" : "AA OFF"}</span>
                )}
              </span>
              {!intervalDnd && <span title={statusLine} className={`flex items-center gap-1 text-[10px] ${tone}`}><span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDot}`} /><span className="truncate tabular-nums">{statusLine}</span></span>}
            </span>
          </button>
        )}
        {isEditing && editError && <p role="alert" className="mt-1 text-[9px] text-destructive">{editError}</p>}
        {!isEditing && lastSent && <div className="mt-1 rounded-md bg-secondary/40 px-1.5 py-1 text-[9px]">
          <p className="truncate" title={lastSent.payload}>Último: {lastSent.payload || (lastSent.kind === "nudge" ? "Cutucada" : "Aviso")}</p>
          <p className="truncate text-muted-foreground" title={`${lastSent.senderName} (${lastSent.senderExt})`}>{lastSent.senderName || lastSent.senderExt} ({lastSent.senderExt}) · {new Date(lastSent.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</p>
          <p className={pendingAck ? "text-warning" : "text-success"}>{pendingAck ? "Aguardando ciência" : "Ciente"}</p>
        </div>}
        {!isEditing && intervalDnd && (
          <div className="mt-1 flex items-center justify-between gap-1 rounded-md bg-interval/10 px-1.5 py-1 text-[10px] text-interval">
            <span className="flex min-w-0 items-center gap-1">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-interval" />
              <span>Intervalo</span>
              {callCount > 0 && <span title="Em ligação" aria-label="Em ligação" className="shrink-0"><Headphones size={10} /></span>}
            </span>
            {intervalClock && (
              <span
                aria-label={`${intervalTime?.exceeded ? "Intervalo excedido" : "Tempo restante de intervalo"}: ${intervalClock}`}
                title={formatDndReasonStatus(dndReason, since, now)}
                className="shrink-0 whitespace-nowrap rounded bg-interval/20 px-1.5 py-0.5 font-semibold tabular-nums"
              >{intervalClock}</span>
            )}
          </div>
        )}
        {!isEditing && (
          <div className="absolute right-1 top-1.5 flex items-center gap-0.5">
            {organizing ? (
              <span aria-hidden className="flex items-center text-primary/70"><GripVertical size={13} /></span>
            ) : (
              <>
                {onRename && <button aria-label={`Renomear ${displayName}`} title="Renomear estação" onClick={() => startEdit(c, displayName)} className="hidden rounded-full p-1 text-muted-foreground hover:text-foreground group-hover:flex"><Pencil size={10} /></button>}
                {!c.auto && <button aria-label={`Remover ${displayName}`} onClick={() => onRemove(c.id)} className="hidden rounded-full p-1 text-muted-foreground hover:text-destructive group-hover:flex"><Trash2 size={11} /></button>}
                <button
                  aria-label={`Interagir com ${displayName}`}
                  title="Cutucar, reagir, enviar mensagem ou encerrar DND"
                  onClick={() => setInteractTarget({ ...c, name: displayName })}
                  className={`relative rounded-full p-1 transition ${pendingAck ? "text-warning hover:bg-warning/15" : "text-muted-foreground hover:bg-primary/15 hover:text-primary"}`}
                >
                  <MessageSquare size={12} />
                  {pendingAck && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-warning" />}
                </button>
              </>
            )}
          </div>
        )}
      </li>
    );
  };
  return (
    <section className={`flex min-h-0 w-full flex-1 flex-col bg-card p-3 ${fill ? "h-full" : "h-[600px] rounded-3xl border border-border shadow-[var(--shadow-phone)]"}`}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex shrink-0 items-center gap-1.5">
          <h2 className="font-display text-sm font-semibold text-foreground">Operadores</h2>
          <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-medium ${cloudLive ? "bg-success/15 text-success" : "bg-warning/15 text-warning"}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${cloudLive ? "bg-success" : "bg-warning animate-pulse"}`} />
            {cloudLive ? "Ao vivo" : "Conectando"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1 text-[10px]">
          {onOrderChange && (
            <button onClick={() => { setOrganizing((v) => !v); setEditingExt(null); }} aria-label={organizing ? "Concluir organização" : "Organizar posições"} title="Fixar e organizar a posição das estações" className={`flex items-center gap-0.5 rounded-md px-1.5 py-1 font-medium ${organizing ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground"}`}>
              <ArrowUpDown size={11} />{organizing ? "Concluir" : "Organizar"}
            </button>
          )}
          <button onClick={() => setShowNoticeModal(true)} aria-label="Mural de recados" title="Publicar avisos no mural e alertas por condomínio" className={`relative flex items-center gap-0.5 rounded-md px-1.5 py-1 font-medium ${teamNotices.length > 0 ? "bg-warning/15 text-warning" : "text-muted-foreground hover:bg-secondary hover:text-foreground"}`}>
            <Megaphone size={11} />Mural{teamNotices.length > 0 ? ` (${teamNotices.length})` : ""}
          </button>
          <button onClick={() => setShowFeedback(true)} aria-label="Abrir feedbacks" title="Sugestões e problemas enviados pelas estações" className={`relative flex items-center gap-0.5 rounded-md px-1.5 py-1 font-medium ${stationFeedback.unread > 0 ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-secondary hover:text-foreground"}`}>
            <MessageSquareText size={11} />Feedbacks
            {stationFeedback.unread > 0 && <span aria-label={`${stationFeedback.unread} feedbacks não lidos`} className="absolute right-0 top-0 h-1.5 w-1.5 rounded-full bg-primary ring-1 ring-card" />}
          </button>
          <button onClick={() => setShowPinModal(true)} aria-label="Alterar PIN da equipe" title="Alterar PIN central de todas as estações" className="flex items-center gap-0.5 rounded-md px-1.5 py-1 text-muted-foreground hover:bg-secondary hover:text-foreground"><KeyRound size={11} />PIN</button>
          <button onClick={onAdd} aria-label="Adicionar contato" className="flex items-center gap-0.5 rounded-md px-1.5 py-1 text-primary hover:bg-primary/10"><Plus size={12} />Contato</button>
        </div>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary/30 px-2.5 py-1 text-[10px]">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          {messagingEnabled ? <MessageSquare size={11} className="text-primary" /> : <MessageSquareOff size={11} className="text-destructive" />}
          Recados entre operadores
        </span>
        <button
          type="button"
          disabled={msgToggleBusy}
          onClick={() => void toggleOperatorMessaging()}
          aria-label="Alternar recados entre operadores"
          className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition disabled:opacity-40 ${messagingEnabled ? "bg-success/15 text-success hover:bg-success/25" : "bg-destructive/15 text-destructive hover:bg-destructive/25"}`}
        >
          {messagingEnabled ? "Liberado" : "Bloqueado"}
        </button>
      </div>
      {supAlerts.alerts.length > 0 && (
        <div className="mt-2 space-y-1">
          {supAlerts.alerts.slice(0, 3).map((a) => a.kind === "sos_call" ? (
            <div key={a.id} role="alert" className="flex items-center justify-between gap-2 rounded-lg border border-destructive bg-destructive/20 px-2.5 py-1.5 text-[11px] text-destructive">
              <span className="flex min-w-0 items-center gap-1.5 truncate font-semibold">
                <LifeBuoy size={13} className="shrink-0 animate-pulse" />
                <span className="truncate">
                  APOIO · <b>{a.operatorName || a.ext}</b> ({a.ext}){a.details ? ` · ${a.details}` : ""}
                </span>
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  onClick={() => { const code = spyListenCode(); if (code) onCall(code); }}
                  title="Entrar na escuta geral (555); use * para localizar a chamada"
                  className="flex items-center gap-1 rounded bg-destructive px-1.5 py-0.5 text-[10px] font-semibold text-destructive-foreground hover:brightness-110"
                >
                  <Headphones size={10} /> Ouvir ({spyListenCode()})
                </button>
                <button onClick={() => supAlerts.dismiss(a.id)} className="rounded bg-background/85 px-1.5 py-0.5 text-[10px] font-semibold text-foreground hover:bg-background">Ciente</button>
              </div>
            </div>
          ) : (
            <div key={a.id} role="alert" className="flex items-center justify-between gap-2 rounded-lg border border-warning/70 bg-warning/15 px-2.5 py-1.5 text-[11px] text-warning">
              <span className="flex min-w-0 items-center gap-1.5 truncate font-medium">
                <AlertTriangle size={13} className="shrink-0" />
                <span className="truncate">
                  AA desativado · <b>{a.operatorName || a.ext}</b> ({a.ext}) · {new Date(a.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                </span>
              </span>
              <button onClick={() => supAlerts.dismiss(a.id)} className="shrink-0 rounded bg-background/80 px-1.5 py-0.5 text-[10px] font-semibold text-foreground hover:bg-background">OK</button>
            </div>
          ))}
        </div>
      )}
      {organizing && (
        <p className="mt-1.5 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-[10px] text-primary">
          Segure e arraste os cartões para definir a ordem fixa da sala. Clique em <b>Concluir</b> ao terminar.
        </p>
      )}
      {semaforo.on && (
        <div role="status" className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5" title={`Verde até ${semaforo.green} · amarelo até ${semaforo.yellow} · vermelho acima`}>
          <span className="flex items-center gap-2">
            <span className="flex gap-1 rounded-full bg-background px-1.5 py-1">{(["green", "yellow", "red"] as const).map((l) => <span key={l} className={`h-2.5 w-2.5 rounded-full ${l === light ? lightCls : "bg-muted"}`} />)}</span>
            <span className="text-[11px] text-foreground"><b className="font-display">{counts.busy}</b> em atendimento</span>
          </span>
          {spyActive && onSpyNext ? (
            <button
              onClick={onSpyNext}
              aria-label="Próxima chamada na escuta"
              title="Enviar * ao Issabel para pular para a próxima chamada"
              className="flex items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground hover:brightness-110"
            >
              <SkipForward size={11} /> Próxima (*)
            </button>
          ) : (
            <button
              onClick={() => { const code = spyListenCode(); if (code) onCall(code); }}
              disabled={inCall === 0}
              aria-label="Ouvir fila (555)"
              title="Escuta geral da fila; * alterna entre as chamadas"
              className="flex items-center gap-1 rounded-md bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary/25 disabled:opacity-40"
            >
              <Headphones size={11} /> Ouvir fila ({spyListenCode()})
            </button>
          )}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/40 px-2.5 py-1 text-[10px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {ticker.map(([k, n, l]) => <span key={k} className={`flex items-center gap-1 ${k === "idle" ? "text-success" : k === "offline" ? "text-muted-foreground" : k === "busy" ? "text-primary" : "text-destructive"}`}><span className={`h-1.5 w-1.5 rounded-full ${PRES[k].dot}`} />{l}: {n}</span>)}
        </div>
        {!semaforo.on && (
          spyActive && onSpyNext ? (
            <button
              onClick={onSpyNext}
              aria-label="Próxima chamada na escuta"
              title="Enviar * ao Issabel para pular para a próxima chamada"
              className="flex shrink-0 items-center gap-1 rounded-md bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground hover:brightness-110"
            >
              <SkipForward size={11} /> Próxima (*)
            </button>
          ) : (
            <button
              onClick={() => { const code = spyListenCode(); if (code) onCall(code); }}
              disabled={inCall === 0}
              aria-label="Ouvir fila (555)"
              title="Escuta geral da fila; * alterna entre as chamadas"
              className="flex shrink-0 items-center gap-1 rounded-md bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary/25 disabled:opacity-40"
            >
              <Headphones size={11} /> Ouvir fila ({spyListenCode()})
            </button>
          )
        )}
      </div>
      {!registered && !cloudLive && <p className="mt-2 text-[11px] text-muted-foreground">Aguardando conexão para atualizar os status.</p>}
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto pr-0.5">
        {list.length === 0 && <p className="py-10 text-center text-xs text-muted-foreground">Nenhuma estação ativa no momento. Assim que um operador abrir o Softphone ele aparece aqui automaticamente.</p>}
        {list.length > 0 && <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(190px,100%),1fr))] gap-1.5">{list.map(card)}</ul>}
      </div>
      {dragExt && dragPos && dragStateRef.current && (
        <div
          aria-hidden
          style={{ left: dragPos.x + 12, top: dragPos.y + 12 }}
          className="pointer-events-none fixed z-50 flex items-center gap-1.5 rounded-lg border border-primary bg-card/95 px-2.5 py-1 text-[11px] font-medium text-foreground shadow-xl backdrop-blur"
        >
          <GripVertical size={12} className="text-primary" />
          <span>{dragStateRef.current.label}</span>
        </div>
      )}
      {showPinModal && <CentralPinModal onClose={() => setShowPinModal(false)} />}
      {showNoticeModal && <NoticeBoardModal notices={teamNotices} authorName={senderName} now={now} onClose={() => setShowNoticeModal(false)} />}
      {showFeedback && <FeedbackInboxModal onClose={() => setShowFeedback(false)} onChanged={() => void stationFeedback.refresh()} />}
      {interactTarget && (
        <InteractionModal
          contact={interactTarget}
          presence={p(interactTarget)}
          {...(dndReasons[interactTarget.ext] ? { dndReason: dndReasons[interactTarget.ext] } : {})}
          {...(presSince[interactTarget.ext] ? { since: presSince[interactTarget.ext] } : {})}
          now={now}
          senderExt={senderExt}
          senderName={senderName}
          {...(latestInteractions[interactTarget.ext] ? { lastSent: latestInteractions[interactTarget.ext] } : {})}
          onCall={onCall}
          onClose={() => setInteractTarget(null)}
        />
      )}
    </section>
  );
}

export function ContactModal({ onClose, onAdd }: { onClose: () => void; onAdd: (c: Contact) => void }) {
  const [c, setC] = useState<Contact>({ id: crypto.randomUUID(), name: "", ext: "", blf: true });
  return (
    <Modal title="Novo contato" onClose={onClose}>
      {(["name", "ext"] as const).map((k) => (<label key={k} className="block text-xs text-muted-foreground">{k === "name" ? "Nome" : "Número / Ramal"}<input maxLength={k === "name" ? 60 : 32} value={c[k]} placeholder={k === "name" ? "Maria" : "2103"} onChange={(e) => setC({ ...c, [k]: k === "ext" ? e.target.value.replace(/[^0-9*#+]/g, "") : e.target.value })} className="mt-1 w-full rounded-xl border border-input bg-secondary px-3 py-2 text-sm text-foreground outline-none focus:border-primary" /></label>))}
      <label className="flex items-center gap-2 text-sm text-foreground"><input type="checkbox" checked={c.blf} onChange={(e) => setC({ ...c, blf: e.target.checked })} className="accent-[var(--primary)]" />Inscrição de presença</label>
      <button disabled={!c.ext} onClick={() => onAdd({ ...c, name: c.name.trim() || c.ext })} className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground disabled:opacity-40">Adicionar</button>
    </Modal>
  );
}

/** Janela separada de monitoramento: no desktop espelha o telefone; no navegador conecta direto na nuvem. */
export function MonitorView() {
  const [native, setNative] = useState(false);
  const [st, setSt] = useState<MonitorState | null>(null);
  const [webContacts, setWebContacts] = useState<Contact[]>([]);
  const [webOrder, setWebOrder] = useState<string[]>([]);
  const [webAliases, setWebAliases] = useState<Record<string, string>>({});
  const [now, setNow] = useState(() => Date.now());
  const [adding, setAdding] = useState(false);
  const cloud = useCloudPresenceMonitor(!native);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!isNative()) {
      try { setWebContacts(JSON.parse(localStorage.getItem("contacts") || "[]")); } catch {}
      try { setWebOrder(JSON.parse(localStorage.getItem("stationOrder") || "[]")); } catch {}
      try { setWebAliases(JSON.parse(localStorage.getItem("stationAliases") || "{}")); } catch {}
      return;
    }
    setNative(true);
    let off: (() => void) | undefined;
    nListen<MonitorState>("monitor-state", setSt).then((f) => { off = f; nEmit("monitor-ready"); });
    return () => off?.();
  }, []);
  useEffect(() => { if (st) setOnTop(st.onTop); }, [st?.onTop]);
  useEffect(() => {
    if (!native || !st?.spyActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "*" || e.ctrlKey || e.metaKey || e.altKey || isEditableElement(e.target)) return;
      e.preventDefault();
      void nEmit("monitor-dtmf", "*");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [native, st?.spyActive]);

  if (!native) {
    const mergedContacts = mergeContactsWithCloud(webContacts, cloud.items, now);
    const pres: Record<string, Presence> = {};
    const presSince: Record<string, number> = {};
    const dndReasons: Record<string, string> = {};
    const aa: Record<string, boolean> = {};
    const activeCalls: Record<string, number> = {};
    const callsAnswered: Record<string, number> = {};
    for (const item of Object.values(cloud.items)) {
      const online = freshCloud(item, now);
      pres[item.ext] = resolveStationPresence(item, undefined, now);
      const since = resolveStationSince(item, undefined, undefined, now);
      if (since != null) presSince[item.ext] = since;
      if (online && item.state === "dnd" && item.reason) dndReasons[item.ext] = item.reason;
      if (online) aa[item.ext] = item.aa;
      if (online && item.activeCalls > 0) activeCalls[item.ext] = item.activeCalls;
      if (online && item.callsAnswered > 0) callsAnswered[item.ext] = item.callsAnswered;
    }
    const saveWeb = (list: Contact[]) => { setWebContacts(list); localStorage.setItem("contacts", JSON.stringify(list)); };
    const saveOrder = (next: string[]) => { setWebOrder(next); localStorage.setItem("stationOrder", JSON.stringify(next)); };
    const saveAlias = (ext: string, alias: string) => {
      const next = { ...webAliases };
      if (alias) next[ext] = alias; else delete next[ext];
      setWebAliases(next);
      localStorage.setItem("stationAliases", JSON.stringify(next));
    };
    return (
      <div className="flex h-screen flex-col overflow-hidden bg-background">
        <OpsPanel fill contacts={mergedContacts} pres={pres} presSince={presSince} dndReasons={dndReasons} aa={aa} activeCalls={activeCalls} callsAnswered={callsAnswered} stationOrder={webOrder} stationAliases={webAliases} cloudLive={cloud.live} now={now} semaforo={DEFAULT_SEMAFORO} registered={false}
          onCall={() => {}} onAdd={() => setAdding(true)} onRemove={(id) => saveWeb(webContacts.filter((c) => c.id !== id))} onOrderChange={saveOrder} onRename={saveAlias} />
        {adding && <ContactModal onClose={() => setAdding(false)} onAdd={(c) => { saveWeb([...webContacts, c]); setAdding(false); }} />}
      </div>
    );
  }

  const contacts = st?.contacts || [];
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      <TitleBar title="Monitoramento de operadores" />
      <OpsPanel fill contacts={contacts} pres={st?.pres || {}} presSince={st?.presSince || {}} dndReasons={st?.dndReasons || {}} aa={st?.aa || {}} activeCalls={st?.activeCalls || {}} callsAnswered={st?.callsAnswered || {}} stationOrder={st?.stationOrder || []} stationAliases={st?.stationAliases || {}} cloudLive={!!st?.cloudLive} senderExt={st?.senderExt || ""} senderName={st?.senderName || "Supervisão"} now={now} semaforo={st?.semaforo || DEFAULT_SEMAFORO} registered={!!st?.registered} spyActive={!!st?.spyActive}
        onCall={(ext) => nEmit("monitor-dial", ext)} onSpyNext={() => { void nEmit("monitor-dtmf", "*"); }} onAdd={() => setAdding(true)} onRemove={(id) => nEmit("monitor-contacts", contacts.filter((c) => !c.auto && c.id !== id))} onOrderChange={(ord) => { setSt((cur) => (cur ? { ...cur, stationOrder: ord } : cur)); void nEmit("monitor-order", ord); }} onRename={(ext, alias) => nEmit("monitor-rename", { ext, alias })} />
      {adding && <ContactModal onClose={() => setAdding(false)} onAdd={(c) => { nEmit("monitor-contacts", [...contacts.filter((x) => !x.auto), c]); setAdding(false); }} />}
    </div>
  );
}
