import { useState } from "react";
import { ArrowRightLeft, PhoneForwarded, X } from "lucide-react";
import type { UiCall } from "@/components/call-window";

/** Controle compacto de transferência direta (cega) ou com consulta (conectar duas linhas). */
export function TransferModal({
  calls,
  selectedId,
  colleagues,
  onTransfer,
  onClose,
}: {
  calls: UiCall[];
  selectedId: string | null;
  colleagues?: { ext: string; name: string }[];
  onTransfer: (callId: string, target: string, replaceCallId?: string) => void;
  onClose: () => void;
}) {
  const [target, setTarget] = useState("");
  const current = calls.find((c) => c.id === selectedId) || calls[0] || null;
  const otherCall = current ? calls.find((c) => c.id !== current.id && (c.state === "active" || c.state === "held")) || null : null;

  if (!current) return null;

  function sendBlind() {
    const clean = target.trim();
    if (!clean || !current) return;
    onTransfer(current.id, clean);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm">
      <div className="w-full max-w-xs space-y-3 rounded-2xl border border-border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 font-display text-sm font-semibold text-foreground">
            <PhoneForwarded size={15} className="text-primary" /> Transferir chamada
          </h2>
          <button aria-label="Fechar" onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X size={16} />
          </button>
        </div>

        <p className="text-[11px] text-muted-foreground">
          Linha atual: <b className="text-foreground">{current.peer}</b>
        </p>

        {otherCall && (
          <div className="space-y-1.5 rounded-xl border border-primary/40 bg-primary/10 p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-primary">Com consulta (2 linhas)</p>
            <button
              onClick={() => { onTransfer(otherCall.id, current.peer, current.id); onClose(); }}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition hover:brightness-110"
            >
              <ArrowRightLeft size={13} /> Conectar {otherCall.peer} com {current.peer}
            </button>
          </div>
        )}

        <div className="space-y-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Transferência direta</p>
          <form
            onSubmit={(e) => { e.preventDefault(); sendBlind(); }}
            className="flex gap-1.5"
          >
            <input
              autoFocus
              maxLength={32}
              value={target}
              onChange={(e) => setTarget(e.target.value.replace(/[^0-9*#+]/g, ""))}
              placeholder="Ramal destino (ex: 2102)"
              aria-label="Ramal para transferir"
              className="min-w-0 flex-1 rounded-xl border border-input bg-secondary px-3 py-1.5 text-xs text-foreground outline-none focus:border-primary"
            />
            <button
              type="submit"
              disabled={!target.trim()}
              className="shrink-0 rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-40"
            >
              Enviar
            </button>
          </form>
        </div>

        {colleagues && colleagues.length > 0 && (
          <div className="space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Equipe em plantão</p>
            <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
              {colleagues.map((col) => (
                <button
                  key={col.ext}
                  onClick={() => { onTransfer(current.id, col.ext); onClose(); }}
                  className="rounded-lg border border-border bg-secondary/60 px-2 py-1 text-[11px] text-foreground transition hover:border-primary/60 hover:bg-primary/15"
                >
                  {col.name !== col.ext ? `${col.name} (${col.ext})` : col.ext}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}