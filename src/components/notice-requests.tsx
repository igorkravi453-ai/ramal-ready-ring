import { useEffect, useState } from "react";
import { listNoticeRequests, reviewNoticeRequest, submitNoticeRequest, type NoticeRequest } from "@/lib/notice-requests";
import { verifyCentralPin } from "@/lib/cloud-extras";

export function NoticeRequestForm({ token }: { token: string | null }) {
  const [message, setMessage] = useState(""); const [condo, setCondo] = useState(""); const [busy, setBusy] = useState(false); const [feedback, setFeedback] = useState(""); const [items, setItems] = useState<NoticeRequest[]>([]);
  useEffect(() => {
    if (!token) return;
    let active = true;
    const load = () => { void listNoticeRequests("", token).then((rows) => { if (active) setItems(rows); }).catch(() => {}); };
    load(); const timer = window.setInterval(load, 20000);
    return () => { active = false; window.clearInterval(timer); };
  }, [token]);
  return <section className="space-y-1.5 border-t border-border pt-2">
    <p className="text-[10px] font-semibold uppercase text-muted-foreground">Solicitar aviso no mural</p>
    <p className="text-[10px] text-muted-foreground">A supervisão analisa antes de publicar.</p>
    <form className="space-y-1.5" onSubmit={async (e) => {
      e.preventDefault(); if (!token || busy || !message.trim()) return;
      setBusy(true);
      try {
        const ok = await submitNoticeRequest(token, condo, message);
        setFeedback(ok ? "Solicitação enviada. Aguardando aprovação." : "Não foi possível enviar. Verifique o plantão e a conexão.");
        if (ok) { setMessage(""); setCondo(""); setItems(await listNoticeRequests("", token)); }
      } catch { setFeedback("Falha de conexão. Tente novamente."); }
      finally { setBusy(false); }
    }}>
      <input aria-label="Condomínio da solicitação (opcional)" value={condo} maxLength={16} onChange={(e) => setCondo(e.target.value.replace(/\D/g, ""))} placeholder="ID do condomínio (opcional)" className="w-full rounded-lg border border-input bg-secondary px-2 py-1 text-xs" />
      <textarea aria-label="Aviso solicitado ao mural" value={message} maxLength={240} rows={2} onChange={(e) => setMessage(e.target.value)} placeholder="Escreva o aviso para a supervisão..." className="w-full resize-none rounded-lg border border-input bg-secondary px-2 py-1 text-xs" />
      <button disabled={!token || busy || !message.trim()} className="w-full rounded-lg bg-primary py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40">{busy ? "Enviando…" : "Enviar solicitação"}</button>
      {feedback && <p role="status" className="text-[10px] text-primary">{feedback}</p>}
    </form>
    {items.slice(0, 3).map((item) => <p key={item.id} className="truncate text-[10px] text-muted-foreground" title={item.message}>{item.status === "approved" ? "Aprovado" : item.status === "rejected" ? "Recusado" : "Aguardando aprovação"} · {item.message}</p>)}
  </section>;
}

export function NoticeRequestReview() {
  const [pin, setPin] = useState(""); const [authorizedPin, setAuthorizedPin] = useState(""); const [items, setItems] = useState<NoticeRequest[]>([]); const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [hours, setHours] = useState(8);
  useEffect(() => {
    if (!authorizedPin) return;
    let active = true; const load = () => { void listNoticeRequests(authorizedPin).then((rows) => { if (active) setItems(rows); }).catch(() => { if (active) setErr("Falha ao atualizar solicitações."); }); };
    load(); const timer = window.setInterval(load, 20000); return () => { active = false; window.clearInterval(timer); };
  }, [authorizedPin]);
  const pending = items.filter((item) => item.status === "pending");
  async function review(id: string, approve: boolean) {
    if (busy) return; setBusy(true); setErr("");
    try { const ok = await reviewNoticeRequest(id, authorizedPin, approve, hours); if (!ok) setErr("Não foi possível analisar. Confira o PIN ou se já foi analisado."); setItems(await listNoticeRequests(authorizedPin)); }
    catch { setErr("Falha de conexão. Tente novamente."); } finally { setBusy(false); }
  }
  return <section className="space-y-2 rounded-xl border border-primary/25 p-2">
    <p className="text-[11px] font-semibold text-primary">Solicitações dos operadores {authorizedPin && `(${pending.length})`}</p>
    {!authorizedPin ? <form className="flex gap-1" onSubmit={async (e) => {
      e.preventDefault(); if (busy) return; setBusy(true); setErr("");
      try { const check = await verifyCentralPin(pin); if (check.ok && !check.offlineFallback) { setAuthorizedPin(pin); setPin(""); } else setErr("Confira o PIN e a conexão para consultar."); } finally { setBusy(false); }
    }}><input aria-label="PIN para analisar solicitações" type="password" value={pin} maxLength={8} onChange={(e) => setPin(e.target.value)} placeholder="PIN da supervisão" className="min-w-0 flex-1 rounded border border-input bg-secondary px-2 py-1 text-xs" /><button disabled={busy || !pin} className="rounded bg-primary px-2 text-xs text-primary-foreground">Consultar</button></form> : <>
      <label className="flex items-center gap-2 text-[10px]">Duração após aprovação<select aria-label="Duração do aviso aprovado" value={hours} onChange={(e) => setHours(Number(e.target.value))} className="rounded border border-input bg-secondary"><option value={2}>2 horas</option><option value={8}>8 horas</option><option value={24}>24 horas</option></select></label>
      {pending.length === 0 && <p className="text-[10px] text-muted-foreground">Nenhuma solicitação pendente.</p>}
      <ul className="max-h-40 space-y-2 overflow-y-auto">{pending.map((item) => <li key={item.id} className="rounded-lg bg-secondary p-2 text-xs"><p className="font-semibold">{item.operator_name} ({item.operator_ext}){item.condo_id && ` · Cond. ${item.condo_id}`}</p><p className="text-[9px] text-muted-foreground">{new Date(item.created_at).toLocaleString("pt-BR")}</p><p className="my-1 break-words">{item.message}</p><div className="flex gap-2"><button disabled={busy} onClick={() => void review(item.id, true)} className="rounded bg-success px-2 py-1 text-success-foreground">Aprovar</button><button disabled={busy} onClick={() => void review(item.id, false)} className="rounded bg-destructive/15 px-2 py-1 text-destructive">Recusar</button></div></li>)}</ul>
    </>}
    {err && <p role="alert" className="text-[10px] text-destructive">{err}</p>}
  </section>;
}
