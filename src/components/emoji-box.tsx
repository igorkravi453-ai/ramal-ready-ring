import { lazy, Suspense, useState } from "react";
import { Smile, X } from "lucide-react";
import type { Categories, EmojiClickData, EmojiStyle, Theme } from "emoji-picker-react";
const Picker = lazy(() => import("emoji-picker-react"));

/** Native Unicode emojis: no image downloads and no automatic message sending. */
export function EmojiBox({ onSelect }: { onSelect: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" aria-label="Escolher emoji" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="shrink-0 rounded-lg p-1.5 text-muted-foreground hover:bg-secondary hover:text-primary"><Smile size={18} /></button>
    {open && <div role="dialog" aria-label="Caixa de emojis" className="fixed inset-0 z-[80] flex items-center justify-center bg-background/80 p-2" onClick={() => setOpen(false)}>
      <div className="w-full max-w-[330px] rounded-xl border border-border bg-card p-1" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-2 py-1 text-xs"><span>Emojis · escolha para inserir</span><button type="button" aria-label="Fechar emojis" onClick={() => setOpen(false)} className="p-1"><X size={16} /></button></div>
        <Suspense fallback={<p role="status" className="p-4 text-xs">Carregando emojis…</p>}>
          <Picker width="100%" height={350} theme={"dark" as Theme} emojiStyle={"native" as EmojiStyle} categories={[
            { category: "suggested" as Categories, name: "Recentes" },
            { category: "smileys_people" as Categories, name: "Carinhas e pessoas" },
            { category: "animals_nature" as Categories, name: "Animais e natureza" },
            { category: "food_drink" as Categories, name: "Comidas e bebidas" },
            { category: "travel_places" as Categories, name: "Viagens e lugares" },
            { category: "activities" as Categories, name: "Atividades" },
            { category: "objects" as Categories, name: "Objetos" },
            { category: "symbols" as Categories, name: "Símbolos" },
            { category: "flags" as Categories, name: "Bandeiras" },
          ]} searchPlaceholder="Buscar emojis" previewConfig={{ showPreview: false }} onEmojiClick={(data: EmojiClickData) => { onSelect(data.emoji); setOpen(false); }} />
        </Suspense>
      </div>
    </div>}
  </>;
}
