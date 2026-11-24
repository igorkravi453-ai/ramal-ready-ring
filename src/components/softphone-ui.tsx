import { useEffect, useState } from "react";
import { Plus, Trash2, X, Minus, Square, MessageSquare } from "lucide-react";
import { formatDuration, freshCloud, mergeContactsWithCloud, trafficLight, type AuditContact, type Presence } from "@/lib/softphone";
import { useCloudPresenceMonitor } from "@/lib/cloud-presence";
import { useSupervisorInteractions } from "@/lib/interactions";
import { InteractionModal } from "@/components/interaction-ui";
import { isNative, nEmit, nListen, setOnTop, winAction } from "@/lib/native-sip";

export type Contact = AuditContact;
export type Semaforo = { on: boolean; green: number; yellow: number };
export const DEFAULT_SEMAFORO: Semaforo = { on: false, green: 5, yellow: 10 };
export type MonitorState = {
  contacts: Contact[];
  pres: Record<string, Presence>;
  presSince: Record<string, number>;
  dndReasons: Record<string, string>;
  aa?: Record<string, boolean>;
  activeCalls?: Record<string, number>;
  cloudLive?: boolean;
  senderExt?: string;
  senderName?: string;
  registered: boolean;
  semaforo: Semaforo;
  onTop: boolean;
};

export const PRES: Record<Presence, { label: string; dot: string }> = {
  idle: { label: "Livre", dot: "bg-success" },
  ringing: { label: "Tocando", dot: "bg-warning animate-pulse" },
  busy: { label: "Em ligação", dot: "bg-primary" },
  dnd: { label: "Não perturbe", dot: "bg-destructive" },
  offline: { label: "Desconectado", dot: "bg-muted-foreground" },
  unknown: { label: "Sem status", dot: "bg-muted" },
};

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm"><div className="max-h-[92vh] w-full max-w-sm space-y-3 overflow-y-auto rounded-2xl border border-border bg-card p-4"><div className="flex items-center justify-between"><h2 className="font-display text-base font-semibold text-foreground">{title}</h2><button aria-label="Fechar" onClick={onClose} className="text-muted-foreground hover:text-foreground"><X size={18} /></button></div>{children}</div></div>;
}

export function TitleBar({ title, maximize = true }: { title: string; maximize?: boolean }) {
  const btn = "flex h-8 w-10 items-center justify-center text-muted-foreground transition hover:bg-secondary hover:text-foreground";
  return <div data-tauri-drag-region onDoubleClick={() => maximize && winAction("maximize")} className="z-40 flex h-8 shrink-0 select-none items-center justify-between border-b border-border bg-card"><span data-tauri-drag-region className="flex min-w-0 items-center gap-2 truncate pl-3 text-[11px] font-medium text-muted-foreground"><img src="/favicon.png" alt="" className="h-3.5 w-3.5 rounded" data-tauri-drag-region />{title}</span><div className="flex shrink-0"><button aria-label="Minimizar" onClick={() => winAction("minimize")} className={btn}><Minus size={14} /></button>{maximize && <button aria-label="Maximizar" onClick={() => winAction("maximize")} className={btn}><Square size={11} /></button>}<button aria-label="Fechar" onClick={() => winAction("close")} className={`${btn} hover:bg-destructive hover:text-destructive-foreground`}><X size={15} /></button></div></div>;
}

export function presenceCounts(contacts: Contact[], pres: Record<string, Presence>) {
  const counts = { idle: 0, ringing: 0, busy: 0, dnd: 0, offline: 0, unknown: 0 } as Record<Presence, number>;
  contacts.filter((c) => c.blf).forEach((c) => { counts[pres[c.ext] || "unknown"]++; });
  return counts;
}

function initials(n: string) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?"; }

export function OpsPanel({ contacts, pres, presSince, dndReasons = {}, aa = {}, activeCalls = {}, cloudLive = false, senderExt = "", senderName = "Supervisão", now, semaforo, onCall, onAdd, onRemove, registered, fill }: {
  contacts: Contact[]; pres: Record<string, Presence>; presSince: Record<string, number>; dndReasons?: Record<string, string>; aa?: Record<string, boolean>; activeCalls?: Record<string, number>; cloudLive?: boolean; senderExt?: string; senderName?: string; now: number; semaforo: Semaforo;
  onCall: (ext: string) => void; onAdd: () => void; onRemove: (id: string) => void; registered: boolean; fill?: boolean;
}) {
  const [filter, setFilter] = useState<"all" | "alert">("all");
  const [interactTarget, setInteractTarget] = useState<Contact | null>(null);
  const latestInteractions = useSupervisorInteractions(true);
  const counts = presenceCounts(contacts, pres);
  const order: Presence[] = ["dnd", "ringing", "busy", "idle", "unknown", "offline"];
  const p = (c: Contact): Presence => c.blf ? pres[c.ext] || "unknown" : "unknown";
  const list = contacts
    .filter((c) => filter === "all" || ["dnd", "busy", "ringing"].includes(p(c)) || aa[c.ext] === false)
    .sort((a, b) => order.indexOf(p(a)) - order.indexOf(p(b)));
  const dndList = list.filter((c) => p(c) === "dnd");
  const rest = list.filter((c) => p(c) !== "dnd");
  const inCall = counts.busy + counts.ringing;
  const light = trafficLight(counts.busy, semaforo.green, semaforo.yellow);
  const lightCls = { green: "bg-success", yellow: "bg-warning", red: "bg-destructive animate-pulse" }[light];
  const ticker: [Presence, number, string][] = [["idle", counts.idle, "Livre"], ["busy", inCall, "Ocupado"], ["dnd", counts.dnd, "DND"], ["offline", counts.offline, "Offline"]];
  const card = (c: Contact) => {
    const st = p(c);
    const tone = st === "idle" ? "text-success" : st === "dnd" ? "text-destructive" : st === "busy" ? "text-primary" : st === "ringing" ? "text-warning" : "text-muted-foreground";
    const since = presSince[c.ext];
    const callCount = activeCalls[c.ext] || 0;
    const statusLine = st === "dnd"
      ? `DND${dndReasons[c.ext] ? ` · ${dndReasons[c.ext]}` : ""}${since ? ` há ${formatDuration(now - since)}` : ""}`
      : st === "busy"
        ? `Em ligação${callCount > 1 ? ` (${callCount})` : ""}${since ? ` · ${formatDuration(now - since)}` : ""}`
        : c.blf ? PRES[st].label : "Sem presença";
    const lastSent = latestInteractions[c.ext];
    const pendingAck = !!lastSent && !lastSent.acknowledgedAt;
    return (
      <li key={c.id} className={`group relative rounded-lg border bg-secondary/40 px-2 py-1.5 transition hover:bg-secondary ${st === "dnd" ? (since && now - since > 15 * 60_000 ? "border-destructive animate-pulse" : "border-destructive/70") : aa[c.ext] === false ? "border-warning/60" : "border-border"}`}>
        <button onClick={() => onCall(c.ext)} title={`Ligar para ${c.ext}`} className="flex w-full items-center gap-2 pr-7 text-left">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent font-display text-[9px] text-foreground">{initials(c.name)}</span>
          <span className="min-w-0 flex-1"><span className="flex items-center gap-1 text-[11px] font-medium text-foreground"><span className="min-w-0 truncate">{c.name} <span className="text-muted-foreground">({c.ext})</span></span>{c.ext in aa && <span title={aa[c.ext] ? "Atendimento automático ligado" : "Atendimento automático desligado"} className={`shrink-0 rounded px-1 text-[8px] font-semibold ${aa[c.ext] ? "bg-success/15 text-success" : "bg-warning/20 text-warning"}`}>{aa[c.ext] ? "AA" : "AA OFF"}</span>}</span><span className={`flex items-center gap-1 text-[10px] ${tone}`}><span className={`h-1.5 w-1.5 shrink-0 rounded-full ${PRES[st].dot}`} /><span className="truncate tabular-nums">{statusLine}</span></span></span>
        </button>
        <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
          {!c.auto && <button aria-label={`Remover ${c.name}`} onClick={() => onRemove(c.id)} className="rounded-full p-1 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"><Trash2 size={11} /></button>}
          <button
            aria-label={`Interagir com ${c.name}`}
            title="Cutucar, reagir, enviar mensagem ou encerrar DND"
            onClick={() => setInteractTarget(c)}
            className={`relative rounded-full p-1 transition ${pendingAck ? "text-warning hover:bg-warning/15" : "text-muted-foreground hover:bg-primary/15 hover:text-primary"}`}
          >
            <MessageSquare size={12} />
            {pendingAck && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-warning" />}
          </button>
        </div>
      </li>
    );
  };
  return (
    <section className={`flex min-h-0 w-full flex-1 flex-col bg-card p-3 ${fill ? "h-full" : "h-[600px] rounded-3xl border border-border shadow-[var(--shadow-phone)]"}`}>
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <h2 className="truncate font-display text-sm font-semibold text-foreground">Operadores</h2>
          <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-medium ${cloudLive ? "bg-success/15 text-success" : "bg-warning/15 text-warning"}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${cloudLive ? "bg-success" : "bg-warning animate-pulse"}`} />
            {cloudLive ? "Ao vivo" : "Conectando"}
          </span>
        </div>
        <div className="flex shrink-0 gap-1 text-[10px]">
          {(["all", "alert"] as const).map((f) => <button key={f} onClick={() => setFilter(f)} className={`rounded-md px-1.5 py-1 ${filter === f ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-secondary"}`}>{f === "all" ? "Todos" : "Alertas"}</button>)}
          <button onClick={onAdd} aria-label="Adicionar contato" className="flex items-center gap-0.5 rounded-md px-1.5 py-1 text-primary hover:bg-primary/10"><Plus size={12} />Contato</button>
        </div>
      </div>
      {semaforo.on && (
        <div role="status" className="mt-2 flex items-center gap-2 rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5" title={`Verde até ${semaforo.green} · amarelo até ${semaforo.yellow} · vermelho acima`}>
          <span className="flex gap-1 rounded-full bg-background px-1.5 py-1">{(["green", "yellow", "red"] as const).map((l) => <span key={l} className={`h-2.5 w-2.5 rounded-full ${l === light ? lightCls : "bg-muted"}`} />)}</span>
          <span className="text-[11px] text-foreground"><b className="font-display">{counts.busy}</b> em atendimento</span>
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-secondary/40 px-2.5 py-1 text-[10px]">
        {ticker.map(([k, n, l]) => <span key={k} className={`flex items-center gap-1 ${k === "idle" ? "text-success" : k === "offline" ? "text-muted-foreground" : k === "busy" ? "text-primary" : "text-destructive"}`}><span className={`h-1.5 w-1.5 rounded-full ${PRES[k].dot}`} />{l}: {n}</span>)}
      </div>
      {!registered && !cloudLive && <p className="mt-2 text-[11px] text-muted-foreground">Aguardando conexão para atualizar os status.</p>}
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto pr-0.5">
        {list.length === 0 && <p className="py-10 text-center text-xs text-muted-foreground">Nenhuma estação ativa no momento. Assim que um operador abrir o Softphone ele aparece aqui automaticamente.</p>}
        {dndList.length > 0 && <ul className="mb-1.5 grid grid-cols-[repeat(auto-fill,minmax(175px,1fr))] gap-1.5 rounded-lg border border-destructive/50 bg-destructive/5 p-1">{dndList.map(card)}</ul>}
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(175px,1fr))] gap-1.5">{rest.map(card)}</ul>
      </div>
      {interactTarget && (
        <InteractionModal
          contact={interactTarget}
          presence={p(interactTarget)}
          {...(dndReasons[interactTarget.ext] ? { dndReason: dndReasons[interactTarget.ext] } : {})}
          {...(presSince[interactTarget.ext] ? { since: presSince[interactTarget.ext] } : {})}
          now={now}
          senderExt={senderExt}
          senderName={senderName}
          {...(latestInteractions[interactTarget.ext] ? { lastSent: latestInteractions[interactTarget.ext] } : {})}
          onCall={onCall}
          onClose={() => setInteractTarget(null)}
        />
      )}
    </section>
  );
}

export function ContactModal({ onClose, onAdd }: { onClose: () => void; onAdd: (c: Contact) => void }) {
  const [c, setC] = useState<Contact>({ id: crypto.randomUUID(), name: "", ext: "", blf: true });
  return (
    <Modal title="Novo contato" onClose={onClose}>
      {(["name", "ext"] as const).map((k) => (<label key={k} className="block text-xs text-muted-foreground">{k === "name" ? "Nome" : "Número / Ramal"}<input maxLength={k === "name" ? 60 : 32} value={c[k]} placeholder={k === "name" ? "Maria" : "2103"} onChange={(e) => setC({ ...c, [k]: k === "ext" ? e.target.value.replace(/[^0-9*#+]/g, "") : e.target.value })} className="mt-1 w-full rounded-xl border border-input bg-secondary px-3 py-2 text-sm text-foreground outline-none focus:border-primary" /></label>))}
      <label className="flex items-center gap-2 text-sm text-foreground"><input type="checkbox" checked={c.blf} onChange={(e) => setC({ ...c, blf: e.target.checked })} className="accent-[var(--primary)]" />Inscrição de presença</label>
      <button disabled={!c.ext} onClick={() => onAdd({ ...c, name: c.name.trim() || c.ext })} className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground disabled:opacity-40">Adicionar</button>
    </Modal>
  );
}

/** Janela separada de monitoramento: no desktop espelha o telefone; no navegador conecta direto na nuvem. */
export function MonitorView() {
  const [native, setNative] = useState(false);
  const [st, setSt] = useState<MonitorState | null>(null);
  const [webContacts, setWebContacts] = useState<Contact[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [adding, setAdding] = useState(false);
  const cloud = useCloudPresenceMonitor(!native);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!isNative()) {
      try { setWebContacts(JSON.parse(localStorage.getItem("contacts") || "[]")); } catch {}
      return;
    }
    setNative(true);
    let off: (() => void) | undefined;
    nListen<MonitorState>("monitor-state", setSt).then((f) => { off = f; nEmit("monitor-ready"); });
    return () => off?.();
  }, []);
  useEffect(() => { if (st) setOnTop(st.onTop); }, [st?.onTop]);

  if (!native) {
    const mergedContacts = mergeContactsWithCloud(webContacts, cloud.items, now);
    const pres: Record<string, Presence> = {};
    const presSince: Record<string, number> = {};
    const dndReasons: Record<string, string> = {};
    const aa: Record<string, boolean> = {};
    const activeCalls: Record<string, number> = {};
    for (const item of Object.values(cloud.items)) {
      const online = freshCloud(item, now);
      pres[item.ext] = online ? item.state : "offline";
      presSince[item.ext] = item.since;
      if (online && item.state === "dnd" && item.reason) dndReasons[item.ext] = item.reason;
      if (online) aa[item.ext] = item.aa;
      if (online && item.activeCalls > 0) activeCalls[item.ext] = item.activeCalls;
    }
    const saveWeb = (list: Contact[]) => { setWebContacts(list); localStorage.setItem("contacts", JSON.stringify(list)); };
    return (
      <div className="flex h-screen flex-col overflow-hidden bg-background">
        <OpsPanel fill contacts={mergedContacts} pres={pres} presSince={presSince} dndReasons={dndReasons} aa={aa} activeCalls={activeCalls} cloudLive={cloud.live} now={now} semaforo={DEFAULT_SEMAFORO} registered={false}
          onCall={() => {}} onAdd={() => setAdding(true)} onRemove={(id) => saveWeb(webContacts.filter((c) => c.id !== id))} />
        {adding && <ContactModal onClose={() => setAdding(false)} onAdd={(c) => { saveWeb([...webContacts, c]); setAdding(false); }} />}
      </div>
    );
  }

  const contacts = st?.contacts || [];
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      <TitleBar title="Monitoramento de operadores" />
      <OpsPanel fill contacts={contacts} pres={st?.pres || {}} presSince={st?.presSince || {}} dndReasons={st?.dndReasons || {}} aa={st?.aa || {}} activeCalls={st?.activeCalls || {}} cloudLive={!!st?.cloudLive} senderExt={st?.senderExt || ""} senderName={st?.senderName || "Supervisão"} now={now} semaforo={st?.semaforo || DEFAULT_SEMAFORO} registered={!!st?.registered}
        onCall={(ext) => nEmit("monitor-dial", ext)} onAdd={() => setAdding(true)} onRemove={(id) => nEmit("monitor-contacts", contacts.filter((c) => !c.auto && c.id !== id))} />
      {adding && <ContactModal onClose={() => setAdding(false)} onAdd={(c) => { nEmit("monitor-contacts", [...contacts.filter((x) => !x.auto), c]); setAdding(false); }} />}
    </div>
  );
}
