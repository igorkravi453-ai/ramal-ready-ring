import { useState } from "react";
import { AudioLines, BellRing, Check, Headphones, MessageSquare, Moon, Phone, PhoneIncoming, Send, X } from "lucide-react";
import {
  INTERACTION_MAX_PAYLOAD,
  QUICK_MESSAGES,
  QUICK_REACTIONS,
  interactionSummary,
  sendOperatorInteraction,
  type InteractionKind,
  type OperatorInteraction,
} from "@/lib/interactions";
import { formatDuration, pickupCode, spyListenCode, spyWhisperCode, type AuditContact, type Presence } from "@/lib/softphone";

/** Banner compacto no topo do Softphone do operador para avisos/cutucadas/reações da supervisão. */
export function OperatorAlertBanner({
  alerts,
  reaction,
  onAck,
  onDismissReaction,
}: {
  alerts: OperatorInteraction[];
  reaction: OperatorInteraction | null;
  onAck: (item: OperatorInteraction) => void;
  onDismissReaction: () => void;
}) {
  const current = alerts[0] || null;
  if (!current && !reaction) return null;

  return (
    <div className="mt-1.5 flex shrink-0 flex-col gap-1">
      {current && (
        <div
          role="alert"
          className={`flex items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 ${
            current.kind === "nudge"
              ? "animate-pulse border-warning bg-warning/20 text-warning"
              : current.kind === "clear_dnd"
                ? "border-success/60 bg-success/15 text-success"
                : "border-primary/60 bg-primary/15 text-foreground"
          }`}
        >
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1 truncate text-[10px] font-semibold">
              {current.kind === "nudge" ? <BellRing size={11} className="shrink-0" /> : <MessageSquare size={11} className="shrink-0 text-primary" />}
              <span className="truncate">
                {current.kind === "nudge"
                  ? `Cutucada · ${current.senderName || "Supervisão"}`
                  : current.kind === "clear_dnd"
                    ? "Pausa encerrada pela supervisão"
                    : current.senderName || "Supervisão"}
              </span>
              {alerts.length > 1 && <span className="shrink-0 rounded bg-background/60 px-1 text-[9px]">+{alerts.length - 1}</span>}
            </p>
            {current.kind === "message" && current.payload && (
              <p className="line-clamp-2 text-[11px] leading-tight text-foreground">{current.payload}</p>
            )}
            {current.kind === "nudge" && (
              <p className="truncate text-[10px] leading-tight text-foreground">Atenção solicitada pela supervisão</p>
            )}
          </div>
          <button
            onClick={() => onAck(current)}
            className="flex shrink-0 items-center gap-0.5 rounded-md bg-background/90 px-2 py-1 text-[10px] font-semibold text-foreground shadow-sm transition hover:bg-background"
          >
            <Check size={11} />
            {current.kind === "clear_dnd" ? "OK" : "Ciente"}
          </button>
        </div>
      )}
      {reaction && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary/90 px-2 py-1 text-[11px] text-foreground">
          <span className="truncate">
            <span className="mr-1 text-sm">{reaction.payload}</span>
            <span className="text-[10px] text-muted-foreground">de {reaction.senderName || "Supervisão"}</span>
          </span>
          <button aria-label="Fechar reação" onClick={onDismissReaction} className="text-muted-foreground hover:text-foreground">
            <X size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

/** Modal de interação do supervisor com um operador específico. */
export function InteractionModal({
  contact,
  presence,
  dndReason,
  since,
  now,
  senderExt,
  senderName,
  lastSent,
  onCall,
  onClose,
}: {
  contact: AuditContact;
  presence: Presence;
  dndReason?: string;
  since?: number;
  now: number;
  senderExt: string;
  senderName: string;
  lastSent?: OperatorInteraction;
  onCall: (ext: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  async function send(kind: InteractionKind, payload = "") {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    const res = await sendOperatorInteraction({
      targetExt: contact.ext,
      senderExt,
      senderName: senderName || senderExt || "Supervisão",
      kind,
      payload,
    });
    setBusy(false);
    if (res) {
      setFeedback({ ok: true, text: `Enviado: ${interactionSummary(res)}` });
      if (kind === "message") setText("");
    } else {
      setFeedback({ ok: false, text: "Não foi possível enviar. Verifique a conexão." });
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm">
      <div className="max-h-[92vh] w-full max-w-sm space-y-3 overflow-y-auto rounded-2xl border border-border bg-card p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="truncate font-display text-base font-semibold text-foreground">
              {contact.name} <span className="text-xs font-normal text-muted-foreground">({contact.ext})</span>
            </h2>
            <p className="text-[11px] text-muted-foreground">
              {presence === "dnd"
                ? `Em DND${dndReason ? ` · ${dndReason}` : ""}${since ? ` há ${formatDuration(now - since)}` : ""}`
                : presence === "busy"
                  ? `Em ligação${since ? ` há ${formatDuration(now - since)}` : ""}`
                  : presence === "idle"
                    ? "Livre"
                    : presence === "ringing"
                      ? "Tocando"
                      : "Offline"}
            </p>
          </div>
          <button aria-label="Fechar" onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X size={18} />
          </button>
        </div>

        {presence === "ringing" && (
          <button
            onClick={() => { const code = pickupCode(contact.ext); if (code) { onCall(code); onClose(); } }}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-success py-2 text-xs font-semibold text-success-foreground transition hover:brightness-110"
          >
            <PhoneIncoming size={14} /> Puxar ligação ({pickupCode(contact.ext)})
          </button>
        )}

        {presence === "busy" && contact.ext !== senderExt && (
          <div className="space-y-1.5 rounded-xl border border-primary/30 bg-primary/10 p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-primary">Supervisão da chamada</p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => { const code = spyListenCode(contact.ext); if (code) { onCall(code); onClose(); } }}
                title={`Discar ${spyListenCode(contact.ext)} — escuta silenciosa`}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-card px-2 py-1.5 text-[11px] font-semibold text-foreground hover:bg-primary/20"
              >
                <Headphones size={13} className="text-primary" /> Ouvir ({spyListenCode(contact.ext)})
              </button>
              <button
                onClick={() => { const code = spyWhisperCode(contact.ext); if (code) { onCall(code); onClose(); } }}
                title={`Discar ${spyWhisperCode(contact.ext)} — falar só com o operador`}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-warning/40 bg-card px-2 py-1.5 text-[11px] font-semibold text-foreground hover:bg-warning/20"
              >
                <AudioLines size={13} className="text-warning" /> Sussurrar ({spyWhisperCode(contact.ext)})
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            disabled={busy}
            onClick={() => send("nudge")}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-warning/50 bg-warning/15 px-3 py-2 text-xs font-semibold text-warning transition hover:bg-warning/25 disabled:opacity-40"
          >
            <BellRing size={14} /> Cutucar
          </button>
          <button
            disabled={busy}
            onClick={() => send("clear_dnd")}
            className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition disabled:opacity-40 ${
              presence === "dnd"
                ? "border-destructive bg-destructive text-destructive-foreground hover:brightness-110"
                : "border-border bg-secondary text-foreground hover:bg-accent"
            }`}
          >
            <Moon size={14} /> Encerrar DND
          </button>
        </div>

        <div>
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Reação rápida</p>
          <div className="grid grid-cols-3 gap-1.5">
            {QUICK_REACTIONS.map((r) => (
              <button
                key={r.label}
                disabled={busy}
                onClick={() => send("reaction", `${r.emoji} ${r.label}`)}
                className="flex items-center justify-center gap-1 rounded-xl border border-border bg-secondary/60 px-2 py-1.5 text-xs text-foreground transition hover:bg-secondary disabled:opacity-40"
              >
                <span>{r.emoji}</span>
                <span>{r.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Mensagem rápida</p>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {QUICK_MESSAGES.map((msg) => (
              <button
                key={msg}
                disabled={busy}
                onClick={() => send("message", msg)}
                className="rounded-lg border border-border bg-secondary/50 px-2 py-1 text-[11px] text-foreground transition hover:border-primary/50 hover:bg-primary/10 disabled:opacity-40"
              >
                {msg}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) void send("message", text);
            }}
            className="flex gap-1.5"
          >
            <input
              value={text}
              maxLength={INTERACTION_MAX_PAYLOAD}
              onChange={(e) => setText(e.target.value)}
              placeholder="Escreva um recado curto..."
              aria-label="Mensagem para o operador"
              className="min-w-0 flex-1 rounded-xl border border-input bg-secondary px-3 py-1.5 text-xs text-foreground outline-none focus:border-primary"
            />
            <button
              type="submit"
              disabled={busy || !text.trim()}
              aria-label="Enviar mensagem"
              className="flex shrink-0 items-center gap-1 rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-40"
            >
              <Send size={13} /> Enviar
            </button>
          </form>
        </div>

        {feedback && (
          <p className={`text-xs ${feedback.ok ? "text-success" : "text-destructive"}`}>{feedback.text}</p>
        )}

        {lastSent && (
          <div className="flex items-center justify-between rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5 text-[10px] text-muted-foreground">
            <span className="truncate">Último: {interactionSummary(lastSent)}</span>
            <span className={`shrink-0 font-medium ${lastSent.acknowledgedAt ? "text-success" : "text-warning"}`}>
              {lastSent.acknowledgedAt
                ? `Ciente ${new Date(lastSent.acknowledgedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
                : "Aguardando ciência"}
            </span>
          </div>
        )}

        <button
          onClick={() => { onCall(contact.ext); onClose(); }}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-secondary/50 py-2 text-xs font-medium text-foreground transition hover:bg-secondary"
        >
          <Phone size={13} /> Ligar para {contact.ext}
        </button>
      </div>
    </div>
  );
}