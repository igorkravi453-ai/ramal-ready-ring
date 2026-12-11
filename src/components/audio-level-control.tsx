import type { ReactNode } from "react";
import { audioLevelTone } from "@/lib/audio-level";

export function AudioLevelControl({
  icon,
  label,
  value,
  max,
  level,
  onChange,
  ariaLabel,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  max: number;
  level: number;
  onChange: (value: number) => void;
  ariaLabel: string;
}) {
  const normalized = Math.max(0, Math.min(1, level));
  const percent = Math.round(normalized * 100);
  const tone = audioLevelTone(normalized);
  const toneClass = tone === "destructive" ? "bg-destructive" : tone === "warning" ? "bg-warning" : "bg-success";

  return (
    <label className="block min-w-0" title={`${label} ${value}% · atividade de áudio ${percent}%`}>
      <span className="flex items-center gap-1">
        <span className="shrink-0 text-muted-foreground">{icon}</span>
        <input
          type="range"
          min={0}
          max={max}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className="h-3 w-full min-w-0 cursor-pointer accent-primary opacity-75 transition-opacity hover:opacity-100"
          aria-label={ariaLabel}
        />
      </span>
      <span
        role="meter"
        aria-label={`${label}: atividade de áudio ao vivo`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="ml-[17px] mt-0.5 block h-1 overflow-hidden rounded-full bg-muted/45"
      >
        <span
          className={`block h-full rounded-full ${toneClass} opacity-80 transition-[width,background-color] duration-100`}
          style={{ width: `${percent}%` }}
        />
      </span>
    </label>
  );
}
