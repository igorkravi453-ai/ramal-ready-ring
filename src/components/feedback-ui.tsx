import { useEffect, useState } from "react";
import { AlertCircle, Check, Lightbulb, MessageSquareText, Send, X } from "lucide-react";
import { FEEDBACK_MAX_MESSAGE, feedbackInputError, listSoftphoneFeedback, markSoftphoneFeedbackRead, submitSoftphoneFeedback, type FeedbackKind, type SoftphoneFeedback } from "@/lib/feedback";
import { formatRelativeAge } from "@/lib/softphone";

const closeButton = "rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground";

export function FeedbackButton({ ownExt, ownName, appVersion }: { ownExt: string; ownName: string; appVersion: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label="Enviar feedback ou melhoria"
        title="Feedback ou melhoria do Softphone"
        onClick={() => setOpen(true)}
        className="absolute right-0 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full border border-muted-foreground/15 text-[11px] font-bold text-muted-foreground/25 transition hover:border-primary/40 hover:bg-primary/10 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
      >!</button>
      {open && <FeedbackComposer ownExt={ownExt} ownName={ownName} appVersion={appVersion} onClose={() => setOpen(false)} />}
    </>
  );
}

function FeedbackComposer({ ownExt, ownName, appVersion, onClose }: { ownExt: string; ownName: string; appVersion: string; onClose: () => void }) {
  const [kind, setKind] = useState<FeedbackKind>("improvement");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const validation = feedbackInputError(ownExt, message);
    if (validation) { setError(validation); return; }
    setBusy(true);
    setError("");
    const ok = await submitSoftphoneFeedback({ ext: ownExt, operatorName: ownName, kind, message, appVersion });
    setBusy(false);
    if (ok) setSent(true);
    else setError("Não foi possível enviar. Verifique a conexão e tente novamente.");
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Feedback e melhorias" className="w-full max-w-xs rounded-2xl border border-border bg-card p-4 shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 font-display text-sm font-semibold text-foreground"><MessageSquareText size={15} className="text-primary" /> Feedback e melhorias</h2>
          <button aria-label="Fechar feedback" onClick={onClose} disabled={busy} className={closeButton}><X size={15} /></button>
        </div>
        {sent ? (
          <div className="py-5 text-center">
            <span className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-success/15 text-success"><Check size={19} /></span>
            <p className="mt-2 text-xs font-medium text-foreground">Obrigado! Sua mensagem foi enviada à supervisão.</p>
            <button onClick={onClose} className="mt-3 rounded-lg bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground">Fechar</button>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-3 space-y-2.5">
            <p className="text-[10px] text-muted-foreground">{ownName || "Operador"} · ramal {ownExt || "não identificado"}</p>
            <div className="grid grid-cols-2 gap-1.5">
              <button type="button" onClick={() => setKind("improvement")} aria-pressed={kind === "improvement"} className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] ${kind === "improvement" ? "border-primary bg-primary/15 text-primary" : "border-border text-muted-foreground"}`}><Lightbulb size={12} /> Melhoria</button>
              <button type="button" onClick={() => setKind("problem")} aria-pressed={kind === "problem"} className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] ${kind === "problem" ? "border-primary bg-primary/15 text-primary" : "border-border text-muted-foreground"}`}><AlertCircle size={12} /> Problema</button>
            </div>
            <label className="block text-[11px] text-muted-foreground">Mensagem
              <textarea autoFocus rows={4} maxLength={FEEDBACK_MAX_MESSAGE} value={message} onChange={(event) => { setMessage(event.target.value); setError(""); }} aria-label="Mensagem do feedback" placeholder="Conte o que poderia melhorar ou o que aconteceu." className="mt-1 w-full resize-none rounded-xl border border-input bg-secondary px-3 py-2 text-xs leading-relaxed text-foreground outline-none focus:border-primary" />
            </label>
            <p className="text-right text-[9px] text-muted-foreground">{message.length}/{FEEDBACK_MAX_MESSAGE}</p>
            {error && <p role="alert" className="text-[11px] text-destructive">{error}</p>}
            <button type="submit" disabled={busy || !message.trim() || !ownExt} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary py-2 text-xs font-semibold text-primary-foreground disabled:opacity-40"><Send size={12} /> {busy ? "Enviando…" : "Enviar à supervisão"}</button>
          </form>
        )}
      </div>
    </div>
  );
}

export function FeedbackInboxModal({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [pin, setPin] = useState("");
  const [credential, setCredential] = useState("");
  const [items, setItems] = useState<SoftphoneFeedback[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function authorize(event?: React.FormEvent) {
    event?.preventDefault();
    if (!pin || busy) return;
    setBusy(true);
    setError("");
    try {
      const list = await listSoftphoneFeedback(pin);
      setItems(list);
      setCredential(pin);
      setPin("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível abrir os feedbacks.");
    } finally { setBusy(false); }
  }

  async function markRead(item: SoftphoneFeedback) {
    if (item.status === "read" || busy) return;
    setBusy(true);
    const ok = await markSoftphoneFeedbackRead(credential, item.id);
    setBusy(false);
    if (!ok) { setError("Não foi possível marcar como lido."); return; }
    setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, status: "read" } : entry));
    onChanged();
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-label="Feedbacks das estações" className="flex max-h-[88vh] w-full max-w-md flex-col rounded-2xl border border-border bg-card p-4 shadow-xl">
        <div className="flex shrink-0 items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 font-display text-sm font-semibold text-foreground"><MessageSquareText size={15} className="text-primary" /> Feedbacks das estações</h2>
          <button aria-label="Fechar feedbacks" onClick={onClose} className={closeButton}><X size={16} /></button>
        </div>
        {!credential ? (
          <form onSubmit={authorize} className="mt-4 space-y-2">
            <p className="text-[11px] leading-relaxed text-muted-foreground">As mensagens ficam privadas. Use o PIN central da supervisão para consultar.</p>
            <label className="block text-xs text-muted-foreground">PIN da supervisão
              <input autoFocus type="password" inputMode="numeric" maxLength={8} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))} aria-label="PIN para feedbacks" className="mt-1 w-full rounded-xl border border-input bg-secondary px-3 py-2 text-sm text-foreground outline-none focus:border-primary" />
            </label>
            {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
            <button disabled={!pin || busy} className="w-full rounded-xl bg-primary py-2 text-xs font-semibold text-primary-foreground disabled:opacity-40">{busy ? "Abrindo…" : "Abrir feedbacks"}</button>
          </form>
        ) : (
          <>
            <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
              {items.length === 0 ? <p className="py-8 text-center text-xs text-muted-foreground">Nenhum feedback enviado pelas estações.</p> : (
                <ul className="space-y-2">
                  {items.map((item) => (
                    <li key={item.id} className={`rounded-xl border p-2.5 ${item.status === "new" ? "border-primary/45 bg-primary/10" : "border-border bg-secondary/25"}`}>
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className={`flex items-center gap-1 font-semibold ${item.kind === "problem" ? "text-destructive" : "text-primary"}`}>{item.kind === "problem" ? <AlertCircle size={11} /> : <Lightbulb size={11} />}{item.kind === "problem" ? "Problema" : "Melhoria"}</span>
                        <span className="text-muted-foreground">{formatRelativeAge(Date.now() - item.createdAt)}</span>
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">{item.message}</p>
                      <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                        <span className="min-w-0 truncate">{item.operatorName || item.ext} · {item.ext}{item.appVersion ? ` · v${item.appVersion}` : ""}</span>
                        {item.status === "new" ? <button disabled={busy} onClick={() => void markRead(item)} className="shrink-0 rounded-md bg-primary px-2 py-1 font-semibold text-primary-foreground disabled:opacity-40">Marcar como lido</button> : <span className="flex shrink-0 items-center gap-1 text-success"><Check size={11} /> Lido</span>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {error && <p role="alert" className="mt-2 shrink-0 text-xs text-destructive">{error}</p>}
          </>
        )}
      </div>
    </div>
  );
}
