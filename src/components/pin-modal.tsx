import { useState } from "react";
import { KeyRound } from "lucide-react";
import { centralPinInputError } from "@/lib/softphone";
import { changeCentralPin } from "@/lib/cloud-extras";
import { Modal } from "@/components/softphone-ui";

/** Modal exclusivo da supervisão para trocar o PIN centralizado de todas as estações na hora. */
export function CentralPinModal({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState(false);

  const cls = "mt-1 w-full rounded-xl border border-input bg-secondary px-3 py-2 text-sm text-foreground outline-none focus:border-primary";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const inputErr = centralPinInputError(current, next, confirmation);
    if (inputErr) { setErr(inputErr); return; }
    setBusy(true);
    setErr("");
    const res = await changeCentralPin(current, next);
    setBusy(false);
    if (!res.ok) { setErr(res.error || "Não foi possível alterar o PIN"); return; }
    setOk(true);
    setCurrent(""); setNext(""); setConfirmation("");
  }

  return (
    <Modal title="PIN central da equipe" onClose={onClose}>
      <p className="text-[11px] text-muted-foreground">
        A alteração vale na hora para todas as estações conectadas. Nunca altera a senha do ramal no Issabel.
      </p>
      {ok ? (
        <div className="space-y-3 rounded-xl border border-success/40 bg-success/10 p-3 text-center">
          <p className="text-xs font-semibold text-success">PIN atualizado para todas as estações!</p>
          <button onClick={onClose} className="w-full rounded-xl bg-primary py-2 text-xs font-medium text-primary-foreground">Fechar</button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-2.5">
          <label className="block text-xs text-muted-foreground">
            PIN atual
            <input autoFocus type="password" inputMode="numeric" maxLength={8} value={current} onChange={(e) => { setCurrent(e.target.value.replace(/\D/g, "")); setErr(""); }} className={cls} />
          </label>
          <label className="block text-xs text-muted-foreground">
            Novo PIN (4 a 8 números)
            <input type="password" inputMode="numeric" maxLength={8} value={next} onChange={(e) => { setNext(e.target.value.replace(/\D/g, "")); setErr(""); }} className={cls} />
          </label>
          <label className="block text-xs text-muted-foreground">
            Confirmar novo PIN
            <input type="password" inputMode="numeric" maxLength={8} value={confirmation} onChange={(e) => { setConfirmation(e.target.value.replace(/\D/g, "")); setErr(""); }} className={cls} />
          </label>
          {err && <p className="text-xs text-destructive">{err}</p>}
          <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary py-2.5 text-xs font-semibold text-primary-foreground disabled:opacity-40">
            <KeyRound size={14} /> {busy ? "Atualizando…" : "Atualizar PIN em todas as estações"}
          </button>
        </form>
      )}
    </Modal>
  );
}