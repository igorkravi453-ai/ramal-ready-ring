import { useEffect, useRef, useState } from "react";
import { ChevronsRight, DoorClosed, DoorOpen } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/** A deliberate slide requests confirmation; only Confirmar sends the service code. */
export function EmergencyRelease({ disabled, onRelease }: { disabled: boolean; onRelease: () => void }) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; start: number; travel: number; progress: number } | null>(null);
  const [progress, setProgress] = useState(0);
  const [sent, setSent] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const pending = useRef(false);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const closeConfirmation = () => {
    pending.current = false;
    setConfirming(false);
    setProgress(0);
  };
  const requestConfirmation = () => {
    if (disabled || sent || pending.current) return;
    pending.current = true;
    setProgress(1);
    setConfirming(true);
  };
  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => { setSent(false); setProgress(0); }, 1800);
    return () => clearTimeout(timer);
  }, [sent]);
  useEffect(() => {
    if (disabled) {
      drag.current = null;
      pending.current = false;
      setConfirming(false);
      setProgress(0);
    }
  }, [disabled]);
  const release = () => {
    if (disabled || sent || !pending.current) return;
    pending.current = false;
    setConfirming(false);
    setSent(true);
    setProgress(1);
    onRelease();
  };
  return (
    <>
    <div ref={track} className={`relative mt-1.5 h-8 w-1/2 shrink-0 overflow-hidden rounded-lg border ${sent ? "border-success/50 bg-success/15 text-success" : "border-destructive/45 bg-destructive/10 text-destructive"} ${disabled ? "opacity-40" : ""}`}>
      <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 bg-current opacity-10" style={{ width: `${progress * 100}%` }} />
      <span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-end pr-2 opacity-50">
        {!sent && <ChevronsRight size={14} />}
      </span>
      <span role="status" className="sr-only">{sent ? "Comando enviado · *2" : ""}</span>
      <button
        type="button"
        aria-label="Liberação de emergência"
        aria-describedby="emergency-instructions"
        disabled={disabled || sent || confirming}
        title="Liberação de emergência. Arraste para confirmar. *2 somente com autorização."
        className={`absolute inset-y-0 left-0 m-0.5 flex w-7 touch-none items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-ring ${sent ? "bg-success text-success-foreground" : "bg-destructive text-destructive-foreground"}`}
        style={{ left: `calc(${progress * 100}% - ${progress * 32}px)` }}
        onPointerDown={(e) => {
          if (e.button !== 0 || disabled || sent || confirming) return;
          const travel = (track.current?.getBoundingClientRect().width ?? 0) - 32;
          if (travel <= 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture?.(e.pointerId);
          drag.current = { pointer: e.pointerId, start: e.clientX, travel, progress: 0 };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.pointer !== e.pointerId) return;
          d.progress = Math.max(0, Math.min(1, (e.clientX - d.start) / d.travel));
          setProgress(d.progress);
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          if (!d || d.pointer !== e.pointerId) return;
          const completed = Math.max(0, (e.clientX - d.start) / d.travel) >= 0.95;
          drag.current = null;
          if (completed) requestConfirmation(); else setProgress(0);
        }}
        onPointerCancel={() => { drag.current = null; setProgress(0); }}
        onLostPointerCapture={() => { if (drag.current) { drag.current = null; setProgress(0); } }}
        onKeyDown={(e) => {
          if (["End", "Home", "Escape", "Enter"].includes(e.key)) { e.preventDefault(); e.stopPropagation(); }
          if (e.key === "End") { e.preventDefault(); setProgress(1); }
          else if (e.key === "Escape" || e.key === "Home") { e.preventDefault(); setProgress(0); }
          else if (e.key === "Enter" && progress === 1) { e.preventDefault(); requestConfirmation(); }
        }}
      >
        {sent ? <DoorOpen size={16} /> : <DoorClosed size={16} />}
      </button>
      <span id="emergency-instructions" className="sr-only">Arraste a porta até o fim e solte para abrir a confirmação. Pelo teclado, pressione End e depois Enter. Escape cancela. *2 somente com autorização.</span>
    </div>
    <Dialog open={confirming} onOpenChange={(open) => { if (!open) closeConfirmation(); }}>
      <DialogContent className="w-[calc(100%-1rem)] max-w-xs gap-3 rounded-xl p-4" onOpenAutoFocus={(event) => { event.preventDefault(); cancelButton.current?.focus(); }}>
        <DialogTitle className="pr-6 text-base">Tem certeza?</DialogTitle>
        <DialogDescription>Liberação por *2 somente com autorização.</DialogDescription>
        <div className="flex justify-end gap-2">
          <button ref={cancelButton} type="button" onClick={closeConfirmation} className="rounded-md border px-3 py-2 text-xs focus-visible:outline-2 focus-visible:outline-ring">Cancelar</button>
          <button type="button" disabled={disabled || sent} onClick={release} className="rounded-md bg-destructive px-3 py-2 text-xs font-semibold text-destructive-foreground focus-visible:outline-2 focus-visible:outline-ring">Confirmar</button>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}