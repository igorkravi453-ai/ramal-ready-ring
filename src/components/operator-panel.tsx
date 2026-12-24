import { EmojiBox } from "@/components/emoji-box";
import { isNative } from "@/lib/native-sip";
import { NoticeRequestForm, NoticeRequestReview } from "@/components/notice-requests";
import { clampCallPosition, readCallPosition, saveCallPosition } from "@/lib/call-position";
import { useEffect, useRef, useState } from "react";
import { BellRing, Clock, Megaphone, MessageSquare, Phone, Send, Trash2, Trophy, Users, X } from "lucide-react";
import { buildShiftRanking, formatDuration, formatRelativeAge, isPhysicalDndReason, type CloudPresence } from "@/lib/softphone";
import { INTERACTION_MAX_PAYLOAD, sendOperatorInteraction } from "@/lib/interactions";
import type { LastContact } from "@/lib/cloud-extras";
import { deactivateTeamNotice, NOTICE_MAX_CONDO_ID, NOTICE_MAX_MESSAGE, publishTeamNotice, type TeamNotice } from "@/lib/team-board";

/** Painel do operador focado no último atendimento e nos recados entre colegas. */
export function OperatorPanelModal({
  ownExt,
  ownName,
  cloudItems,
  aliases,
  messagingEnabled,
  lastContact,
  activePeer,
  now,
  canCall,
  onCall,
  onClose,
  onFloat, onDock, floating = false, standalone = false, shiftToken = null,
}: {
  onFloat?: () => void; onDock?: () => void; floating?: boolean; standalone?: boolean; shiftToken?: string | null;
  ownExt: string;
  ownName: string;
  cloudItems: Record<string, CloudPresence>;
  aliases: Record<string, string>;
  messagingEnabled: boolean;
  lastContact: LastContact | null;
  activePeer: string;
  now: number;
  canCall: boolean;
  onCall: (ext: string) => void;
  onClose: () => void;
}) {
  const [position, setPosition] = useState({ x: 20, y: 20 });
  const drag = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);
  useEffect(() => { const saved = readCallPosition("webOperatorPosition"); if (saved) setPosition(clampCallPosition(saved, { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }, { width: 350, height: 540 })); }, []);
  const colleagues = buildShiftRanking(cloudItems, now, aliases).filter((c) => c.ext !== ownExt);
  const [targetExt, setTargetExt] = useState(colleagues[0]?.ext || "");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const effectiveTarget = colleagues.some((c) => c.ext === targetExt) ? targetExt : (colleagues[0]?.ext || "");

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!messagingEnabled || !effectiveTarget || !text.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    const res = await sendOperatorInteraction({
      targetExt: effectiveTarget,
      senderExt: ownExt,
      senderName: ownName || ownExt || "Operador",
      kind: "message",
      payload: text,
    });
    setBusy(false);
    if (res) {
      setText("");
      setFeedback({ ok: true, msg: `Recado enviado para ${effectiveTarget}.` });
    } else {
      setFeedback({ ok: false, msg: "Falha ao enviar recado. Verifique a conexão." });
    }
  }

  const lcOther = !!lastContact && !!lastContact.operatorExt && lastContact.operatorExt !== ownExt;
  const lcLabel = lastContact
    ? (lastContact.operatorName && lastContact.operatorName !== lastContact.operatorExt
        ? `${lastContact.operatorName} (${lastContact.operatorExt})`
        : lastContact.operatorExt)
    : "";

  return (
    <div className={standalone ? "h-screen w-full overflow-hidden bg-card" : floating ? "fixed z-50 w-[350px] max-w-[calc(100vw-16px)]" : "fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm"} style={floating && !standalone ? { left: position.x, top: position.y } : undefined}>
      <div className={standalone ? "flex h-full w-full min-w-0 flex-col gap-2 overflow-hidden border border-border bg-card p-3" : "flex max-h-[92vh] w-full max-w-sm flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-card p-4"}>
        <div className={`flex shrink-0 items-center justify-between ${floating ? "cursor-move touch-none" : ""}`} onPointerDown={(e) => {
          if (!floating || (e.target as HTMLElement).closest("button")) return;
          if (standalone && isNative()) { void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().startDragging()); return; }
          drag.current = { x: position.x, y: position.y, startX: e.clientX, startY: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId);
        }} onPointerMove={(e) => { if (!drag.current) return; const d = drag.current; setPosition(clampCallPosition({ x: d.x + e.clientX - d.startX, y: d.y + e.clientY - d.startY }, { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }, { width: 350, height: 540 })); }} onPointerUp={() => { if (drag.current) { saveCallPosition("webOperatorPosition", position); drag.current = null; } }} onPointerCancel={() => { drag.current = null; }}>
          <h2 className="flex items-center gap-1.5 font-display text-base font-semibold text-foreground">
            <Users size={16} className="text-primary" /> Painel do Operador
          </h2>
          <div className="flex items-center gap-1">
          {(onFloat || onDock) && <button type="button" aria-label={floating ? "Voltar painel para tela principal" : "Abrir painel em janela flutuante"} onClick={floating ? onDock : onFloat} className="rounded px-1.5 py-1 text-[10px] text-primary">{floating ? "Acoplar" : "Flutuar"}</button>}
          <button aria-label="Fechar painel do operador" onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X size={18} />
          </button>
          </div>
        </div>

        <div className={standalone ? "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto compact-history" : "contents"}>
        <section className="shrink-0 rounded-xl border border-primary/30 bg-primary/10 p-2.5">
          <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-primary">
            <Clock size={11} /> Último atendimento{activePeer ? ` · ${activePeer}` : ""}
          </p>
          {lastContact ? (
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-foreground">{lcLabel}</p>
                <p className="text-[10px] text-muted-foreground">
                  {formatRelativeAge(now - lastContact.endedAtMs)}
                  {lastContact.durationSec > 0 ? ` · duração ${formatDuration(lastContact.durationSec * 1000)}` : ""}
                </p>
              </div>
              {lcOther && canCall && (
                <button
                  onClick={() => { onCall(lastContact.operatorExt); onClose(); }}
                  className="flex shrink-0 items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground hover:brightness-110"
                >
                  <Phone size={11} /> Chamar
                </button>
              )}
            </div>
          ) : (
            <p className="mt-1 text-[11px] text-muted-foreground">
              {activePeer ? "Nenhum atendimento anterior registrado para este número." : "Ao atender ou digitar um ramal/apto, aparece aqui quem falou por último."}
            </p>
          )}
        </section>

        <section className={standalone ? "flex min-h-[120px] flex-1 flex-col gap-1.5" : "space-y-1.5"}>
          <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            <MessageSquare size={11} /> Recado rápido para colega
          </p>
          {!messagingEnabled ? (
            <p className="rounded-xl border border-border bg-secondary/40 px-2.5 py-2 text-[11px] text-muted-foreground">
              Recados entre operadores desativados pela gerência.
            </p>
          ) : colleagues.length === 0 ? (
            <p className="rounded-xl border border-border bg-secondary/30 px-2.5 py-2 text-[11px] text-muted-foreground">
              Nenhum outro operador online no plantão.
            </p>
          ) : (
            <form onSubmit={handleSend} className={standalone ? "flex min-h-0 flex-1 flex-col gap-2" : "space-y-2"}>
              <div className={standalone ? "flex min-h-0 flex-1 content-start flex-wrap gap-1 overflow-y-auto compact-history" : "flex flex-wrap gap-1"}>
                {colleagues.map((c) => {
                  const active = c.ext === effectiveTarget;
                  const dot = c.state === "idle" ? "bg-success" : c.state === "busy" ? "bg-primary" : c.state === "dnd" ? (isPhysicalDndReason(c.reason) ? "bg-away" : "bg-desk") : "bg-warning";
                  return (
                    <button
                      type="button"
                      key={c.ext}
                      onClick={() => setTargetExt(c.ext)}
                      className={`flex max-w-full shrink-0 items-center gap-1 self-start rounded-lg border px-2 py-1 text-[11px] transition ${active ? "border-primary bg-primary/15 font-medium text-foreground" : "border-border bg-secondary/40 text-muted-foreground hover:text-foreground"}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
                      <span className="min-w-0 truncate">{c.name}</span>
                      <span className="shrink-0 text-[9px] opacity-75">({c.ext})</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex shrink-0 gap-1.5">
                <EmojiBox onSelect={(emoji) => setText((cur) => (cur + emoji).slice(0, INTERACTION_MAX_PAYLOAD))} />
                <input
                  value={text}
                  maxLength={INTERACTION_MAX_PAYLOAD}
                  onChange={(e) => { setText(e.target.value); setFeedback(null); }}
                  placeholder="Digite o recado livre..."
                  aria-label="Mensagem livre para colega"
                  className="min-w-0 flex-1 rounded-xl border border-input bg-secondary px-3 py-1.5 text-xs text-foreground outline-none focus:border-primary"
                />
                <button
                  type="submit"
                  disabled={busy || !text.trim() || !effectiveTarget}
                  className="flex shrink-0 items-center gap-1 rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-40"
                >
                  <Send size={12} /> Enviar
                </button>
              </div>
              {feedback && <p className={`text-[11px] ${feedback.ok ? "text-success" : "text-destructive"}`}>{feedback.msg}</p>}
            </form>
          )}
        </section>
        <div className="shrink-0"><NoticeRequestForm token={shiftToken} /></div>
        </div>
      </div>
    </div>
  );
}


/** Aba lateral esquerda estilo post-it para abrir o ranking para fora do telefone. */
export function RankingTab({
  ownCount,
  open,
  onClick,
  onMouseEnter,
  onMouseLeave,
}: {
  ownCount: number;
  open: boolean;
  onClick: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}) {
  return (
    <button
      type="button"
      aria-label="Ranking do plantão"
      aria-expanded={open}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      title="Passe o mouse ou clique para ver o ranking do plantão"
      className={`absolute left-0 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-0.5 rounded-r-md border border-l-0 px-1 py-1.5 text-[9px] font-semibold backdrop-blur transition ${open ? "border-warning/80 bg-warning/25 text-warning" : "border-border/70 bg-card/90 text-warning/90 hover:border-warning/60 hover:bg-warning/15"}`}
    >
      <Trophy size={11} />
      <span className="font-display tabular-nums leading-none">{ownCount}</span>
    </button>
  );
}

/** Conteúdo da gaveta lateral de ranking do plantão (abre para fora sem cobrir o teclado). */
export function RankingDrawerPanel({
  cloudItems,
  aliases,
  ownExt,
  ownCount,
  now,
  onClose,
}: {
  cloudItems: Record<string, CloudPresence>;
  aliases: Record<string, string>;
  ownExt: string;
  ownCount: number;
  now: number;
  onClose?: () => void;
}) {
  const ranking = buildShiftRanking(cloudItems, now, aliases);
  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex items-center justify-between gap-1">
        <p className="flex items-center gap-1.5 font-display text-[11px] font-semibold text-warning">
          <Trophy size={11} /> Ranking do plantão
        </p>
        {onClose && (
          <button type="button" aria-label="Fechar ranking" onClick={onClose} className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground">
            <X size={12} />
          </button>
        )}
      </div>
      {ranking.length === 0 ? (
        <p className="py-2.5 text-center text-[10px] text-muted-foreground">Sem operadores no plantão.</p>
      ) : (
        <ol className="mt-1.5 max-h-[240px] space-y-1 overflow-y-auto">
          {ranking.map((r, i) => (
            <li
              key={r.ext}
              className={`flex items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-[11px] ${r.ext === ownExt ? "bg-primary/12 font-semibold text-foreground ring-1 ring-primary/25" : "bg-secondary/40 text-foreground"}`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className={`w-4 shrink-0 text-center font-display text-[10px] font-bold ${i === 0 ? "text-warning" : "text-muted-foreground"}`}>{i + 1}º</span>
                <span className="truncate">{r.name}</span>
              </span>
              <span className="shrink-0 font-display text-xs font-bold tabular-nums text-primary">{r.callsAnswered}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-1.5 shrink-0 border-t border-border/60 pt-1.5 text-[10px] text-muted-foreground">
        <span>Você: <b className="text-foreground tabular-nums">{ownCount}</b></span>
      </div>
    </div>
  );
}

/** Aba lateral esquerda estilo post-it para o mural de avisos (pulsa quando há alerta do condomínio em chamada). */
export function MuralTab({
  count,
  hasCondoAlert,
  open,
  onClick,
  onMouseEnter,
  onMouseLeave,
}: {
  count: number;
  hasCondoAlert: boolean;
  open: boolean;
  onClick: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}) {
  const tone = hasCondoAlert
    ? "border-warning bg-warning/30 text-warning animate-pulse ring-1 ring-warning/50"
    : count > 0 || open
      ? "border-warning/60 bg-warning/15 text-warning hover:bg-warning/25"
      : "border-border/70 bg-card/90 text-muted-foreground hover:border-border hover:text-foreground";
  return (
    <button
      type="button"
      aria-label="Mural de avisos"
      aria-expanded={open}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      title={hasCondoAlert ? "Alerta do condomínio em atendimento! Clique para ver" : "Passe o mouse ou clique para ver os avisos do mural"}
      className={`absolute left-0 top-[calc(50%+48px)] z-30 flex -translate-y-1/2 flex-col items-center gap-0.5 rounded-r-md border border-l-0 px-1 py-1.5 text-[9px] font-semibold backdrop-blur transition ${tone}`}
    >
      {hasCondoAlert ? <BellRing size={11} className="animate-bounce" /> : <Megaphone size={11} />}
      <span className="font-display tabular-nums leading-none">{hasCondoAlert ? "!" : count}</span>
    </button>
  );
}

/** Conteúdo da gaveta lateral de mural de avisos (destaca o condomínio em chamada sem espremer o discador). */
export function MuralDrawerPanel({
  activeCondoNotice,
  condoDismissed,
  notices,
  now,
  onDismissCondo,
  onClose,
}: {
  activeCondoNotice: { id: string; condoId: string; message: string; authorName?: string; createdAt?: number } | null;
  condoDismissed: boolean;
  notices: TeamNotice[];
  now: number;
  onDismissCondo?: () => void;
  onClose?: () => void;
}) {
  const otherNotices = activeCondoNotice ? notices.filter((n) => n.id !== activeCondoNotice.id) : notices;
  return (
    <div className="flex min-h-0 flex-col gap-1.5">
      <div className="flex shrink-0 items-center justify-between gap-1">
        <p className="flex items-center gap-1.5 font-display text-[11px] font-semibold text-warning">
          {activeCondoNotice && !condoDismissed ? <BellRing size={11} className="animate-bounce" /> : <Megaphone size={11} />}
          Mural de avisos
        </p>
        {onClose && (
          <button type="button" aria-label="Fechar mural lateral" onClick={onClose} className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground">
            <X size={12} />
          </button>
        )}
      </div>

      {activeCondoNotice && (
        <div role="alert" className={`shrink-0 rounded-xl border p-2 ${condoDismissed ? "border-warning/35 bg-warning/10" : "border-warning bg-warning/15 ring-1 ring-warning/40"}`}>
          <div className="flex items-center justify-between gap-1.5">
            <span className="flex items-center gap-1 rounded bg-warning/30 px-1.5 py-0.5 text-[10px] font-bold text-warning">
              <BellRing size={10} /> Cond. {activeCondoNotice.condoId}
            </span>
            {!condoDismissed && onDismissCondo && (
              <button
                type="button"
                aria-label="Ciente do aviso do condomínio"
                onClick={onDismissCondo}
                className="rounded-md bg-warning px-2 py-0.5 text-[10px] font-semibold text-warning-foreground shadow-sm transition hover:brightness-110"
              >
                Ciente
              </button>
            )}
          </div>
          <p className="mt-1 whitespace-pre-wrap break-words text-[11px] font-medium leading-snug text-foreground">
            {activeCondoNotice.message}
          </p>
          {activeCondoNotice.authorName && (
            <p className="mt-1 text-[9px] text-muted-foreground">
              {activeCondoNotice.authorName}{activeCondoNotice.createdAt ? ` · ${formatRelativeAge(now - activeCondoNotice.createdAt)}` : ""}
            </p>
          )}
        </div>
      )}

      <div className="max-h-[240px] overflow-y-auto">
        {otherNotices.length === 0 ? (
          !activeCondoNotice && <p className="py-2.5 text-center text-[10px] text-muted-foreground">Nenhum aviso ativo no mural.</p>
        ) : (
          <ul className="space-y-1.5">
            {otherNotices.map((n) => (
              <li key={n.id} className="rounded-xl border border-warning/30 bg-warning/10 px-2 py-1.5">
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  {n.condoId ? (
                    <span className="rounded bg-warning/25 px-1.5 py-0.5 font-semibold text-warning">Cond. {n.condoId}</span>
                  ) : (
                    <span className="font-semibold text-warning">Aviso geral</span>
                  )}
                  <span className="truncate text-[9px] text-muted-foreground">{formatRelativeAge(now - n.createdAt)}</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words text-[11px] leading-snug text-foreground">{n.message}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Modal da gerência para publicar e gerenciar avisos no mural (com ID opcional de condomínio). */
export function NoticeBoardModal({
  authorizedPin = "",
  notices,
  authorName,
  now,
  onClose,
}: {
  notices: TeamNotice[];
  authorizedPin?: string;
  authorName: string;
  now: number;
  onClose: () => void;
}) {
  const [condoId, setCondoId] = useState("");
  const [message, setMessage] = useState("");
  const [hours, setHours] = useState("8");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!message.trim() || busy) return;
    setBusy(true);
    setErr("");
    const parsedHours = hours === "0" ? null : Number(hours);
    const res = await publishTeamNotice({ condoId, message, authorName, durationHours: parsedHours });
    setBusy(false);
    if (res) {
      setCondoId("");
      setMessage("");
    } else {
      setErr("Não foi possível publicar o aviso.");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-sm flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-card p-4">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 font-display text-base font-semibold text-foreground">
            <Megaphone size={16} className="text-warning" /> Mural de Recados
          </h2>
          <button aria-label="Fechar mural" onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X size={18} />
          </button>
        </div>

        <NoticeRequestReview authorizedPin={authorizedPin} />
        <form onSubmit={submit} className="space-y-2 rounded-xl border border-border bg-secondary/30 p-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-[11px] text-muted-foreground">
              ID do Condomínio (opcional)
              <input
                value={condoId}
                maxLength={NOTICE_MAX_CONDO_ID}
                onChange={(e) => setCondoId(e.target.value.replace(/[^0-9]/g, ""))}
                placeholder="Ex: 180"
                aria-label="ID do Condomínio"
                className="mt-1 w-full rounded-lg border border-input bg-secondary px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary"
              />
            </label>
            <label className="block text-[11px] text-muted-foreground">
              Duração
              <select
                value={hours}
                onChange={(e) => setHours(e.target.value)}
                aria-label="Duração do aviso"
                className="mt-1 w-full rounded-lg border border-input bg-secondary px-2 py-1.5 text-xs text-foreground outline-none focus:border-primary"
              >
                <option value="2">2 horas</option>
                <option value="8">8 horas</option>
                <option value="24">24 horas</option>
                <option value="0">Até remover</option>
              </select>
            </label>
          </div>
          <label className="block text-[11px] text-muted-foreground">
            Mensagem do aviso
            <textarea
              rows={2}
              value={message}
              maxLength={NOTICE_MAX_MESSAGE}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Ex: Portão social em manutenção até 18h."
              aria-label="Mensagem do mural"
              className="mt-1 w-full resize-none rounded-lg border border-input bg-secondary px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary"
            />
          </label>
          <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <BellRing size={11} className="shrink-0 text-warning" />
            Com ID preenchido, o Softphone alerta o operador ao tocar qualquer ramal que comece com esse ID.
          </p>
          {err && <p className="text-xs text-destructive">{err}</p>}
          <button type="submit" disabled={busy || !message.trim()} className="w-full rounded-xl bg-primary py-2 text-xs font-semibold text-primary-foreground disabled:opacity-40">
            {busy ? "Publicando…" : "Publicar no mural"}
          </button>
        </form>

        <div className="space-y-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Avisos ativos ({notices.length})</p>
          {notices.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">Nenhum aviso ativo no momento.</p>
          ) : (
            <ul className="max-h-48 space-y-1.5 overflow-y-auto">
              {notices.map((n) => (
                <li key={n.id} className="flex items-start justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 p-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[10px]">
                      {n.condoId ? (
                        <span className="rounded bg-warning/25 px-1.5 py-0.5 font-semibold text-warning">Cond. {n.condoId}</span>
                      ) : (
                        <span className="font-semibold text-warning">Geral</span>
                      )}
                      <span className="text-muted-foreground">{formatRelativeAge(now - n.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-xs leading-snug text-foreground">{n.message}</p>
                  </div>
                  <button
                    aria-label="Remover aviso"
                    onClick={() => void deactivateTeamNotice(n.id)}
                    className="shrink-0 rounded-lg p-1.5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                  >
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}