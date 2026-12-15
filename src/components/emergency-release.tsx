import { useEffect, useRef, useState } from "react";
import { ChevronsRight, DoorClosed, DoorOpen } from "lucide-react";

/** Deliberate slide, never a click, sends the existing emergency service code. */
export function EmergencyRelease({ disabled, onRelease }: { disabled: boolean; onRelease: () => void }) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; start: number; travel: number; progress: number } | null>(null);
  const [progress, setProgress] = useState(0);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => { setSent(false); setProgress(0); }, 1800);
    return () => clearTimeout(timer);
  }, [sent]);
  useEffect(() => {
    if (disabled) { drag.current = null; setProgress(0); }
  }, [disabled]);
  const release = () => {
    if (disabled || sent) return;
    setSent(true);
    setProgress(1);
    onRelease();
  };
  return (
    <div ref={track} className={`relative mt-1.5 h-8 w-full shrink-0 overflow-hidden rounded-lg border ${sent ? "border-success/50 bg-success/15 text-success" : "border-destructive/45 bg-destructive/10 text-destructive"} ${disabled ? "opacity-40" : ""}`}>
      <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 bg-current opacity-10" style={{ width: `${progress * 100}%` }} />
      <span className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1 pl-7 text-[10px] font-semibold">
        {sent ? "Comando enviado · *2" : "Deslize para liberar · *2"}{!sent && <ChevronsRight size={12} />}
      </span>
      <button
        type="button"
        aria-label="Liberação de emergência"
        aria-describedby="emergency-instructions"
        disabled={disabled || sent}
        title="Somente em emergência. Arraste até o fim para discar *2."
        className={`absolute inset-y-0 left-0 m-0.5 flex w-7 touch-none items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-ring ${sent ? "bg-success text-success-foreground" : "bg-destructive text-destructive-foreground"}`}
        style={{ left: `calc(${progress * 100}% - ${progress * 32}px)` }}
        onPointerDown={(e) => {
          if (e.button !== 0 || disabled || sent) return;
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
          if (completed) release(); else setProgress(0);
        }}
        onPointerCancel={() => { drag.current = null; setProgress(0); }}
        onLostPointerCapture={() => { if (drag.current) { drag.current = null; setProgress(0); } }}
        onKeyDown={(e) => {
          if (["End", "Home", "Escape", "Enter"].includes(e.key)) { e.preventDefault(); e.stopPropagation(); }
          if (e.key === "End") { e.preventDefault(); setProgress(1); }
          else if (e.key === "Escape" || e.key === "Home") { e.preventDefault(); setProgress(0); }
          else if (e.key === "Enter" && progress === 1) { e.preventDefault(); release(); }
        }}
      >
        {sent ? <DoorOpen size={16} /> : <DoorClosed size={16} />}
      </button>
      <span id="emergency-instructions" className="sr-only">Arraste a porta até o fim e solte. Pelo teclado, pressione End e depois Enter. Escape cancela.</span>
    </div>
  );
}