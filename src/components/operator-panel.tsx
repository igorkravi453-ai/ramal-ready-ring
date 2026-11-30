import { useState } from "react";
import { BellRing, Clock, Megaphone, MessageSquare, ParkingSquare, Phone, PhoneIncoming, RotateCcw, Send, Trash2, Trophy, Users, X } from "lucide-react";
import { buildShiftRanking, formatDuration, formatRelativeAge, isPhysicalDndReason, pickupCode, type CloudPresence } from "@/lib/softphone";
import { INTERACTION_MAX_PAYLOAD, sendOperatorInteraction } from "@/lib/interactions";
import type { LastContact } from "@/lib/cloud-extras";
import { deactivateTeamNotice, NOTICE_MAX_CONDO_ID, NOTICE_MAX_MESSAGE, publishTeamNotice, type TeamNotice } from "@/lib/team-board";
import type { ParkedCall } from "@/lib/parked-calls";

/** Painel simplificado do operador: último atendimento, mural da gerência e recado livre para colegas. */
export function OperatorPanelModal({
  ownExt,
  ownName,
  cloudItems,
  aliases,
  notices,
  parkedCalls,
  messagingEnabled,
  lastContact,
  activePeer,
  now,
  canCall,
  onCall,
  onPickupParked,
  onDismissParked,
  onClose,
}: {
  ownExt: string;
  ownName: string;
  cloudItems: Record<string, CloudPresence>;
  aliases: Record<string, string>;
  notices: TeamNotice[];
  parkedCalls: ParkedCall[];
  messagingEnabled: boolean;
  lastContact: LastContact | null;
  activePeer: string;
  now: number;
  canCall: boolean;
  onCall: (ext: string) => void;
  onPickupParked: (item: ParkedCall) => void;
  onDismissParked: (item: ParkedCall) => void;
  onClose: () => void;
}) {
  const colleagues = buildShiftRanking(cloudItems, now, aliases).filter((c) => c.ext !== ownExt);
  const ringingColleagues = colleagues.filter((c) => c.state === "ringing");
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-sm flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-card p-4">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 font-display text-base font-semibold text-foreground">
            <Users size={16} className="text-primary" /> Painel do Operador
          </h2>
          <button aria-label="Fechar painel do operador" onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X size={18} />
          </button>
        </div>

        {parkedCalls.length > 0 && (
          <section className="space-y-1.5 rounded-xl border border-warning/60 bg-warning/10 p-2.5">
            <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-warning">
              <ParkingSquare size={11} /> Chamadas estacionadas ({parkedCalls.length})
            </p>
            <ul className="space-y-1.5">
              {parkedCalls.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-warning/40 bg-card/80 px-2 py-1.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-foreground">
                      Vaga {p.slot}{p.peer ? ` · ${p.peer}` : ""}
                    </p>
                    <p className="truncate text-[10px] text-muted-foreground">
                      Por {p.parkedByName || p.parkedByExt} · {formatDuration(now - p.createdAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      disabled={!canCall}
                      onClick={() => { onPickupParked(p); onClose(); }}
                      className="flex items-center gap-1 rounded-lg bg-warning px-2 py-1 text-[10px] font-semibold text-primary-foreground hover:brightness-110 disabled:opacity-40"
                    >
                      <Phone size={10} /> Puxar {p.slot}
                    </button>
                    <button
                      aria-label={`Remover aviso da vaga ${p.slot}`}
                      title="Limpar aviso"
                      onClick={() => onDismissParked(p)}
                      className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    >
                      <X size={12} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {ringingColleagues.length > 0 && (
          <section className="space-y-1.5 rounded-xl border border-success/50 bg-success/10 p-2.5">
            <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-success">
              <PhoneIncoming size={11} /> Tocando agora — puxar direto
            </p>
            <ul className="space-y-1">
              {ringingColleagues.map((c) => (
                <li key={c.ext} className="flex items-center justify-between gap-2 rounded-lg bg-card/80 px-2 py-1.5">
                  <span className="truncate text-xs font-medium text-foreground">
                    {c.name} <span className="text-muted-foreground">({c.ext})</span>
                  </span>
                  <button
                    disabled={!canCall}
                    onClick={() => { const code = pickupCode(c.ext); if (code) { onCall(code); onClose(); } }}
                    title={`Discar ${pickupCode(c.ext)} para atender esta chamada`}
                    className="flex shrink-0 items-center gap-1 rounded-lg bg-success px-2.5 py-1 text-[10px] font-semibold text-success-foreground hover:brightness-110 disabled:opacity-40"
                  >
                    <PhoneIncoming size={10} /> Puxar ({pickupCode(c.ext)})
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="rounded-xl border border-primary/30 bg-primary/10 p-2.5">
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

        <section className="space-y-1.5">
          <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            <Megaphone size={11} /> Mural da gerência ({notices.length})
          </p>
          {notices.length === 0 ? (
            <p className="rounded-xl border border-border bg-secondary/30 px-2.5 py-2 text-[11px] text-muted-foreground">
              Nenhum aviso ativo no mural.
            </p>
          ) : (
            <ul className="max-h-32 space-y-1.5 overflow-y-auto">
              {notices.map((n) => (
                <li key={n.id} className="rounded-xl border border-warning/40 bg-warning/10 px-2.5 py-2">
                  <div className="flex items-center justify-between gap-1 text-[10px]">
                    {n.condoId ? (
                      <span className="rounded bg-warning/25 px-1.5 py-0.5 font-semibold text-warning">Cond. {n.condoId}</span>
                    ) : (
                      <span className="font-semibold text-warning">Aviso geral</span>
                    )}
                    <span className="text-muted-foreground">{n.authorName} · {formatRelativeAge(now - n.createdAt)}</span>
                  </div>
                  <p className="mt-1 text-xs leading-snug text-foreground">{n.message}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-1.5">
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
            <form onSubmit={handleSend} className="space-y-2">
              <div className="flex flex-wrap gap-1">
                {colleagues.map((c) => {
                  const active = c.ext === effectiveTarget;
                  const dot = c.state === "idle" ? "bg-success" : c.state === "busy" ? "bg-primary" : c.state === "dnd" ? (isPhysicalDndReason(c.reason) ? "bg-away" : "bg-desk") : "bg-warning";
                  return (
                    <button
                      type="button"
                      key={c.ext}
                      onClick={() => setTargetExt(c.ext)}
                      className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${active ? "border-primary bg-primary/15 font-medium text-foreground" : "border-border bg-secondary/40 text-muted-foreground hover:text-foreground"}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
                      <span>{c.name}</span>
                      <span className="text-[9px] opacity-75">({c.ext})</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-1.5">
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
      </div>
    </div>
  );
}

/** Aba lateral estilo post-it com ranking do plantão ao passar o mouse ou clicar. */
export function RankingPostIt({
  cloudItems,
  aliases,
  ownExt,
  ownCount,
  now,
  onResetOwn,
}: {
  cloudItems: Record<string, CloudPresence>;
  aliases: Record<string, string>;
  ownExt: string;
  ownCount: number;
  now: number;
  onResetOwn: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [filter, setFilter] = useState<"all" | "idle">("all");
  const ranking = buildShiftRanking(cloudItems, now, aliases);
  const visible = filter === "idle" ? ranking.filter((r) => r.state === "idle") : ranking;
  const open = hovered || pinned;

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="absolute left-0 top-1/2 z-30 flex -translate-y-1/2 items-center"
    >
      <button
        type="button"
        aria-label="Ranking do plantão"
        onClick={() => { if (pinned) { setPinned(false); setHovered(false); } else setPinned(true); }}
        title="Passe o mouse ou clique para ver o ranking do plantão"
        className="flex flex-col items-center gap-0.5 rounded-r-lg border border-l-0 border-warning/60 bg-warning/20 px-1 py-1.5 text-[9px] font-bold text-warning shadow transition hover:bg-warning/30"
      >
        <Trophy size={11} />
        <span className="font-display tabular-nums leading-none">{ownCount}</span>
      </button>
      {open && (
        <div className="ml-0.5 w-52 rounded-r-2xl border border-l-0 border-warning/50 bg-card/95 p-2.5 shadow-xl backdrop-blur">
          <div className="flex items-center justify-between gap-1">
            <p className="flex items-center gap-1 font-display text-xs font-semibold text-warning">
              <Trophy size={12} /> Ranking do plantão
            </p>
            <div className="flex gap-0.5 text-[9px]">
              <button onClick={() => setFilter("all")} className={`rounded px-1.5 py-0.5 ${filter === "all" ? "bg-warning/20 text-warning font-semibold" : "text-muted-foreground"}`}>Todos</button>
              <button onClick={() => setFilter("idle")} className={`rounded px-1.5 py-0.5 ${filter === "idle" ? "bg-success/20 text-success font-semibold" : "text-muted-foreground"}`}>Livres</button>
            </div>
          </div>
          {visible.length === 0 ? (
            <p className="py-3 text-center text-[10px] text-muted-foreground">Sem operadores no plantão.</p>
          ) : (
            <ol className="mt-1.5 max-h-48 space-y-1 overflow-y-auto">
              {visible.map((r, i) => (
                <li
                  key={r.ext}
                  className={`flex items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-[11px] ${r.ext === ownExt ? "bg-primary/15 font-semibold text-foreground ring-1 ring-primary/30" : "bg-secondary/50 text-foreground"}`}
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
          <div className="mt-2 flex items-center justify-between border-t border-border pt-1.5 text-[10px] text-muted-foreground">
            <span>Você: <b className="text-foreground tabular-nums">{ownCount}</b></span>
            <button onClick={onResetOwn} title="Zerar contador do meu plantão" className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-secondary hover:text-foreground">
              <RotateCcw size={10} /> Zerar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Modal da gerência para publicar e gerenciar avisos no mural (com ID opcional de condomínio). */
export function NoticeBoardModal({
  notices,
  authorName,
  now,
  onClose,
}: {
  notices: TeamNotice[];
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