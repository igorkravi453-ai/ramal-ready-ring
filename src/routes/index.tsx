import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Phone, PhoneOff, Delete, Settings, Volume2, Mic, MicOff, Moon, Zap, X, Users, Grid3x3, Plus, Trash2, ShieldCheck } from "lucide-react";
import { canDisableAutoAnswer, canEnableSupervisor, parsePresence, DND_ON_CODE, DND_OFF_CODE, type Presence } from "@/lib/softphone";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Softphone SIP — Issabel" },
      { name: "description", content: "Softphone SIP moderno para ramais Issabel na rede interna." },
      { property: "og:title", content: "Softphone SIP — Issabel" },
      { property: "og:description", content: "Softphone SIP moderno para ramais Issabel na rede interna." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Softphone,
});

type Cfg = { user: string; domain: string; login: string; password: string; ws: string };
function wsUrl(c: Cfg) { return c.ws || `wss://${c.domain}:8089/ws`; }
const EMPTY: Cfg = { user: "", domain: "", login: "", password: "", ws: "" };
const KEYS: [string, string][] = [
  ["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"],
  ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", "+"], ["#", ""],
];
type Contact = { id: string; name: string; ext: string; blf: boolean };
const PRES: Record<Presence, { label: string; dot: string; card: string }> = {
  idle: { label: "Livre", dot: "bg-success", card: "border-border" },
  ringing: { label: "Tocando", dot: "bg-warning animate-pulse", card: "border-warning/50" },
  busy: { label: "Em ligação", dot: "bg-primary", card: "border-primary/50" },
  dnd: { label: "Não perturbe", dot: "bg-destructive", card: "border-destructive/60 bg-destructive/10" },
  offline: { label: "Desconectado", dot: "bg-muted-foreground", card: "border-border opacity-60" },
  unknown: { label: "Sem status", dot: "bg-muted", card: "border-border" },
};
type RegState = "off" | "connecting" | "registered" | "failed";

function Softphone() {
  const [cfg, setCfg] = useState<Cfg>(EMPTY);
  const [showCfg, setShowCfg] = useState(false);
  const [reg, setReg] = useState<RegState>("off");
  const [number, setNumber] = useState("");
  const [callState, setCallState] = useState<"idle" | "ringing" | "calling" | "active">("idle");
  const [peer, setPeer] = useState("");
  const [volume, setVolume] = useState(80);
  const [muted, setMuted] = useState(false);
  const [dnd, setDnd] = useState(false);
  const [autoAnswer, setAutoAnswer] = useState(true);
  const [pinOpen, setPinOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [pinErr, setPinErr] = useState(false);
  const [log, setLog] = useState("");
  const [supervisor, setSupervisor] = useState(false);
  const [tab, setTab] = useState<"dial" | "ops">("dial");
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [pres, setPres] = useState<Record<string, Presence>>({});
  const [supPin, setSupPin] = useState<null | string>(null);
  const [supErr, setSupErr] = useState(false);
  const [newC, setNewC] = useState<null | Contact>(null);
  const [filter, setFilter] = useState<"all" | "alert">("all");
  const subsRef = useRef<Record<string, any>>({});
  const uaRef = useRef<any>(null);
  const sessRef = useRef<any>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const autoRef = useRef(autoAnswer);
  const dndRef = useRef(dnd);
  autoRef.current = autoAnswer;
  dndRef.current = dnd;

  useEffect(() => {
    const saved = localStorage.getItem("sipcfg");
    if (saved) { const c = JSON.parse(saved); setCfg(c); connect(c); } else setShowCfg(true);
    setDnd(localStorage.getItem("dnd") === "1");
    setSupervisor(localStorage.getItem("supervisor") === "1");
    try { setContacts(JSON.parse(localStorage.getItem("contacts") || "[]")); } catch {}
    return () => uaRef.current?.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const subs = subsRef.current;
    const ua = uaRef.current;
    const wanted = supervisor && reg === "registered" ? contacts.filter((c) => c.blf && c.ext) : [];
    const keys = new Set(wanted.map((c) => c.ext));
    for (const ext of Object.keys(subs)) if (!keys.has(ext)) { try { subs[ext].terminate(); } catch {} delete subs[ext]; }
    for (const c of wanted) {
      if (subs[c.ext] || !ua) continue;
      try {
        const sub = ua.subscribe(`sip:${c.ext}@${cfg.domain}`, "dialog", "application/dialog-info+xml", { expires: 600 });
        sub.on("notify", (_f: boolean, _req: any, body?: string) => setPres((p) => ({ ...p, [c.ext]: parsePresence(body || "") })));
        sub.on("terminated", () => { delete subs[c.ext]; setPres((p) => ({ ...p, [c.ext]: "offline" })); });
        sub.subscribe();
        subs[c.ext] = sub;
      } catch { setPres((p) => ({ ...p, [c.ext]: "unknown" })); }
    }
  }, [supervisor, reg, contacts, cfg.domain]);

  function saveContacts(list: Contact[]) { setContacts(list); localStorage.setItem("contacts", JSON.stringify(list)); }
  function submitSup() {
    if (supPin !== null && canEnableSupervisor(supPin)) { setSupervisor(true); localStorage.setItem("supervisor", "1"); setSupPin(null); }
    else setSupErr(true);
  }
  function disableSup() { setSupervisor(false); setTab("dial"); localStorage.setItem("supervisor", "0"); }

  useEffect(() => { if (audioRef.current) audioRef.current.volume = volume / 100; }, [volume]);

  async function connect(c: Cfg) {
    uaRef.current?.stop();
    if (!c.domain || !c.login) return;
    const JsSIP = (await import("jssip")).default;
    setReg("connecting");
    try {
      const socket = new JsSIP.WebSocketInterface(wsUrl(c));
      const ua = new JsSIP.UA({
        sockets: [socket],
        uri: `sip:${c.user || c.login}@${c.domain}`,
        authorization_user: c.login,
        password: c.password,
        display_name: c.user || c.login,
        register: true,
      });
      ua.on("registered", () => setReg("registered"));
      ua.on("unregistered", () => setReg("off"));
      ua.on("registrationFailed", (e: any) => { setReg("failed"); setLog(e.cause || "Falha no registro"); });
      ua.on("disconnected", () => setReg((r) => (r === "registered" ? "failed" : r)));
      ua.on("newRTCSession", (e: any) => {
        const s = e.session;
        if (s.direction === "incoming") {
          if (dndRef.current || sessRef.current) { s.terminate({ status_code: 486 }); return; }
          bind(s);
          setPeer(s.remote_identity?.uri?.user || "Desconhecido");
          setCallState("ringing");
          if (autoRef.current) setTimeout(() => answer(), 600);
        }
      });
      ua.start();
      uaRef.current = ua;
    } catch (err: any) { setReg("failed"); setLog(String(err?.message || err)); }
  }

  function bind(s: any) {
    sessRef.current = s;
    s.on("peerconnection", (e: any) => attach(e.peerconnection));
    if (s.connection) attach(s.connection);
    s.on("confirmed", () => setCallState("active"));
    const end = () => { sessRef.current = null; setCallState("idle"); setPeer(""); setMuted(false); };
    s.on("ended", end); s.on("failed", end);
  }
  function attach(pc: RTCPeerConnection) {
    pc.addEventListener("track", (ev) => { if (audioRef.current) { audioRef.current.srcObject = ev.streams[0] ?? null; audioRef.current.play().catch(() => {}); } });
  }
  function answer() { sessRef.current?.answer({ mediaConstraints: { audio: true, video: false } }); }
  function call(target = number) {
    if (!uaRef.current || !target) return;
    const s = uaRef.current.call(`sip:${target}@${cfg.domain}`, { mediaConstraints: { audio: true, video: false } });
    bind(s); setPeer(target); setCallState("calling");
    return s;
  }
  function hangup() { sessRef.current?.terminate(); }
  function toggleMute() {
    const s = sessRef.current; if (!s) return;
    muted ? s.unmute() : s.mute(); setMuted(!muted);
  }
  function press(k: string) {
    if (callState === "active") sessRef.current?.sendDTMF(k);
    else setNumber((n) => n + k);
  }
  function toggleDnd() {
    const next = !dnd;
    if (uaRef.current && reg === "registered") {
      const s = uaRef.current.call(`sip:${next ? DND_ON_CODE : DND_OFF_CODE}@${cfg.domain}`, { mediaConstraints: { audio: true, video: false } });
      s.on("confirmed", () => setTimeout(() => s.terminate(), 2500));
    }
    setDnd(next); localStorage.setItem("dnd", next ? "1" : "0");
  }
  function toggleAuto() {
    if (autoAnswer) { setPin(""); setPinErr(false); setPinOpen(true); } else setAutoAnswer(true);
  }
  function submitPin() {
    if (canDisableAutoAnswer(pin)) { setAutoAnswer(false); setPinOpen(false); } else setPinErr(true);
  }
  function save() { localStorage.setItem("sipcfg", JSON.stringify(cfg)); setShowCfg(false); connect(cfg); }

  const statusTxt = { off: "Desconectado", connecting: "Conectando…", registered: "Registrado", failed: "Falha" }[reg];
  const counts = { idle: 0, ringing: 0, busy: 0, dnd: 0, offline: 0, unknown: 0 } as Record<Presence, number>;
  contacts.filter((c) => c.blf).forEach((c) => { counts[pres[c.ext] || "unknown"]++; });
  const alertCount = counts.dnd;
  const dot = { off: "bg-muted-foreground", connecting: "bg-warning", registered: "bg-success", failed: "bg-destructive" }[reg];

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <audio ref={audioRef} autoPlay />
      <div className="w-full max-w-sm rounded-[2rem] border border-border bg-card p-6 shadow-[var(--shadow-phone)]">
        <header className="flex items-center justify-between">
          <div>
            <p className="font-display text-lg font-semibold text-foreground">{cfg.user || cfg.login || "Sem conta"}</p>
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className={`h-2 w-2 rounded-full ${dnd ? "bg-destructive" : dot}`} />
              {dnd ? "Não perturbe" : statusTxt}{cfg.domain && ` · ${cfg.domain}`}
            </p>
          </div>
          <button aria-label="Configurações" onClick={() => setShowCfg(true)} className="rounded-full p-2 text-muted-foreground hover:bg-secondary hover:text-foreground"><Settings size={20} /></button>
        </header>

        {supervisor && (
          <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-secondary p-1 text-sm">
            <button onClick={() => setTab("dial")} className={`flex items-center justify-center gap-2 rounded-lg py-1.5 ${tab === "dial" ? "bg-card text-foreground shadow" : "text-muted-foreground"}`}><Grid3x3 size={15} />Teclado</button>
            <button onClick={() => setTab("ops")} className={`flex items-center justify-center gap-2 rounded-lg py-1.5 ${tab === "ops" ? "bg-card text-foreground shadow" : "text-muted-foreground"}`}>
              <Users size={15} />Operadores
              {alertCount > 0 && <span className="rounded-full bg-destructive px-1.5 text-[10px] font-semibold text-destructive-foreground">{alertCount}</span>}
            </button>
          </div>
        )}

        {tab === "ops" && supervisor ? (
          <OpsPanel contacts={contacts} pres={pres} filter={filter} setFilter={setFilter} counts={counts}
            onCall={(ext) => { if (reg === "registered" && callState === "idle") { call(ext); setTab("dial"); } }}
            onAdd={() => setNewC({ id: crypto.randomUUID(), name: "", ext: "", blf: true })}
            onRemove={(id) => saveContacts(contacts.filter((c) => c.id !== id))} registered={reg === "registered"} />
        ) : (<>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <Toggle on={dnd} onClick={toggleDnd} icon={<Moon size={16} />} label="DND" tone="destructive" />
          <Toggle on={autoAnswer} onClick={toggleAuto} icon={<Zap size={16} />} label="Atend. auto" tone="primary" />
        </div>

        <div className="mt-6 flex h-20 flex-col items-center justify-center">
          {callState === "idle" ? (
            <input value={number} onChange={(e) => setNumber(e.target.value)} onKeyDown={(e) => e.key === "Enter" && call()}
              placeholder="Digite o número" className="w-full bg-transparent text-center font-display text-3xl tracking-wider text-foreground outline-none placeholder:text-base placeholder:text-muted-foreground" />
          ) : (
            <>
              <p className="font-display text-3xl text-foreground">{peer}</p>
              <p className="text-sm text-primary">{{ ringing: "Chamada recebida", calling: "Chamando…", active: "Em chamada" }[callState]}</p>
            </>
          )}
        </div>

        <div className="mt-4 grid grid-cols-3 gap-3">
          {KEYS.map(([k, sub]) => (
            <button key={k} onClick={() => press(k)} className="flex h-16 flex-col items-center justify-center rounded-2xl bg-secondary text-foreground transition active:scale-95 hover:bg-accent">
              <span className="font-display text-2xl">{k}</span>
              <span className="text-[10px] tracking-widest text-muted-foreground">{sub}</span>
            </button>
          ))}
        </div>

        <div className="mt-5 flex items-center justify-center gap-6">
          <button aria-label="Mudo" onClick={toggleMute} disabled={callState !== "active"} className="rounded-full p-3 text-muted-foreground disabled:opacity-30 hover:bg-secondary">
            {muted ? <MicOff size={22} /> : <Mic size={22} />}
          </button>
          {callState === "idle" ? (
            <button aria-label="Ligar" onClick={() => call()} disabled={reg !== "registered" || !number} className="flex h-16 w-16 items-center justify-center rounded-full bg-success text-success-foreground shadow-lg transition active:scale-95 disabled:opacity-40"><Phone /></button>
          ) : callState === "ringing" ? (
            <div className="flex gap-4">
              <button aria-label="Atender" onClick={answer} className="flex h-16 w-16 items-center justify-center rounded-full bg-success text-success-foreground"><Phone /></button>
              <button aria-label="Recusar" onClick={hangup} className="flex h-16 w-16 items-center justify-center rounded-full bg-destructive text-destructive-foreground"><PhoneOff /></button>
            </div>
          ) : (
            <button aria-label="Desligar" onClick={hangup} className="flex h-16 w-16 items-center justify-center rounded-full bg-destructive text-destructive-foreground transition active:scale-95"><PhoneOff /></button>
          )}
          <button aria-label="Apagar" onClick={() => setNumber((n) => n.slice(0, -1))} className="rounded-full p-3 text-muted-foreground hover:bg-secondary"><Delete size={22} /></button>
        </div>

        <div className="mt-6 flex items-center gap-3 text-muted-foreground">
          <Volume2 size={18} />
          <input type="range" min={0} max={100} value={volume} onChange={(e) => setVolume(+e.target.value)} className="w-full accent-[var(--primary)]" aria-label="Volume" />
          <span className="w-8 text-right text-xs">{volume}</span>
        </div>
        </>)}
        {log && reg === "failed" && <p className="mt-3 text-center text-xs text-destructive">{log}</p>}
      </div>

      {showCfg && (
        <Modal title="Conta SIP" onClose={() => setShowCfg(false)}>
          {([
            ["domain", "Servidor SIP / Domínio", "192.168.200.11"], ["user", "Usuário", "2102"],
            ["login", "Login", "2102"], ["password", "Senha", ""],
          ] as [keyof Cfg, string, string][]).map(([k, l, ph]) => (
            <label key={k} className="block text-xs text-muted-foreground">{l}
              <input type={k === "password" ? "password" : "text"} value={cfg[k]} placeholder={ph}
                onChange={(e) => setCfg({ ...cfg, [k]: e.target.value })}
                className="mt-1 w-full rounded-xl border border-input bg-secondary px-3 py-2 text-sm text-foreground outline-none focus:border-primary" />
            </label>
          ))}
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">Avançado</summary>
            <label className="mt-2 block">WebSocket (vazio = automático)
              <input value={cfg.ws} placeholder={cfg.domain ? wsUrl({ ...cfg, ws: "" }) : "wss://IP:8089/ws"}
                onChange={(e) => setCfg({ ...cfg, ws: e.target.value })}
                className="mt-1 w-full rounded-xl border border-input bg-secondary px-3 py-2 text-sm text-foreground outline-none focus:border-primary" />
            </label>
          </details>
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">Gestão</summary>
            <div className="mt-2 flex items-center justify-between rounded-xl border border-border px-3 py-2">
              <span className="flex items-center gap-2"><ShieldCheck size={14} />Modo supervisor</span>
              {supervisor
                ? <button onClick={disableSup} className="rounded-lg bg-primary/15 px-2 py-1 text-primary">Ativo · desativar</button>
                : <button onClick={() => { setSupPin(""); setSupErr(false); }} className="rounded-lg bg-secondary px-2 py-1 text-foreground">Ativar</button>}
            </div>
          </details>
          <button onClick={save} className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground">Salvar e registrar</button>
        </Modal>
      )}

      {supPin !== null && (
        <Modal title="PIN do supervisor" onClose={() => setSupPin(null)}>
          <input autoFocus type="password" inputMode="numeric" value={supPin} onChange={(e) => { setSupPin(e.target.value); setSupErr(false); }}
            onKeyDown={(e) => e.key === "Enter" && submitSup()}
            className="w-full rounded-xl border border-input bg-secondary px-3 py-3 text-center text-2xl tracking-[0.5em] text-foreground outline-none focus:border-primary" />
          {supErr && <p className="text-center text-xs text-destructive">PIN incorreto</p>}
          <button onClick={submitSup} className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground">Ativar</button>
        </Modal>
      )}

      {newC && (
        <Modal title="Novo contato" onClose={() => setNewC(null)}>
          {(["name", "ext"] as const).map((k) => (
            <label key={k} className="block text-xs text-muted-foreground">{k === "name" ? "Nome" : "Número / Ramal"}
              <input value={newC[k]} placeholder={k === "name" ? "Maria" : "2103"} onChange={(e) => setNewC({ ...newC, [k]: e.target.value })}
                className="mt-1 w-full rounded-xl border border-input bg-secondary px-3 py-2 text-sm text-foreground outline-none focus:border-primary" />
            </label>
          ))}
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" checked={newC.blf} onChange={(e) => setNewC({ ...newC, blf: e.target.checked })} className="accent-[var(--primary)]" />
            Inscrição de presença
          </label>
          <button disabled={!newC.ext} onClick={() => { saveContacts([...contacts, { ...newC, name: newC.name || newC.ext }]); setNewC(null); }}
            className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground disabled:opacity-40">Adicionar</button>
        </Modal>
      )}

      {pinOpen && (
        <Modal title="PIN para desativar" onClose={() => setPinOpen(false)}>
          <input autoFocus type="password" inputMode="numeric" value={pin} onChange={(e) => { setPin(e.target.value); setPinErr(false); }}
            onKeyDown={(e) => e.key === "Enter" && submitPin()}
            className="w-full rounded-xl border border-input bg-secondary px-3 py-3 text-center text-2xl tracking-[0.5em] text-foreground outline-none focus:border-primary" />
          {pinErr && <p className="text-center text-xs text-destructive">PIN incorreto</p>}
          <button onClick={submitPin} className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground">Confirmar</button>
        </Modal>
      )}
    </main>
  );
}

function Toggle({ on, onClick, icon, label, tone }: { on: boolean; onClick: () => void; icon: React.ReactNode; label: string; tone: "primary" | "destructive" }) {
  const active = tone === "primary" ? "bg-primary/15 text-primary border-primary/40" : "bg-destructive/15 text-destructive border-destructive/40";
  return (
    <button onClick={onClick} className={`flex items-center justify-center gap-2 rounded-xl border py-2 text-sm transition ${on ? active : "border-border text-muted-foreground hover:bg-secondary"}`}>
      {icon}{label}<span className="text-[10px] font-semibold">{on ? "ON" : "OFF"}</span>
    </button>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm space-y-3 rounded-3xl border border-border bg-card p-6">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-foreground">{title}</h2>
          <button aria-label="Fechar" onClick={onClose} className="text-muted-foreground hover:text-foreground"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function OpsPanel({ contacts, pres, filter, setFilter, counts, onCall, onAdd, onRemove, registered }: {
  contacts: Contact[]; pres: Record<string, Presence>; filter: "all" | "alert"; setFilter: (f: "all" | "alert") => void;
  counts: Record<Presence, number>; onCall: (ext: string) => void; onAdd: () => void; onRemove: (id: string) => void; registered: boolean;
}) {
  const order: Presence[] = ["dnd", "ringing", "busy", "idle", "unknown", "offline"];
  const list = contacts
    .filter((c) => filter === "all" || ["dnd", "busy", "ringing"].includes(pres[c.ext] || ""))
    .sort((a, b) => order.indexOf(pres[a.ext] || "unknown") - order.indexOf(pres[b.ext] || "unknown"));
  return (
    <div className="mt-4">
      <div className="grid grid-cols-4 gap-1 text-center text-[11px]">
        {(["idle", "busy", "dnd", "offline"] as Presence[]).map((k) => (
          <div key={k} className="rounded-lg bg-secondary py-1.5">
            <p className="flex items-center justify-center gap-1 font-display text-base text-foreground"><span className={`h-2 w-2 rounded-full ${PRES[k].dot}`} />{counts[k] + (k === "busy" ? counts.ringing : 0)}</p>
            <p className="text-muted-foreground">{PRES[k].label}</p>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-between text-xs">
        <div className="flex gap-1">
          {(["all", "alert"] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`rounded-lg px-2 py-1 ${filter === f ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-secondary"}`}>{f === "all" ? "Todos" : "Ocupados / DND"}</button>
          ))}
        </div>
        <button onClick={onAdd} className="flex items-center gap-1 rounded-lg px-2 py-1 text-primary hover:bg-primary/10"><Plus size={14} />Contato</button>
      </div>
      {!registered && <p className="mt-2 text-center text-xs text-muted-foreground">Registre o ramal para ver os status.</p>}
      <ul className="mt-2 max-h-[26rem] space-y-2 overflow-y-auto pr-1">
        {list.length === 0 && <li className="py-10 text-center text-sm text-muted-foreground">Nenhum contato. Adicione os ramais dos operadores.</li>}
        {list.map((c) => {
          const p = c.blf ? pres[c.ext] || "unknown" : "unknown";
          return (
            <li key={c.id} className={`group flex items-center gap-3 rounded-2xl border px-3 py-2.5 ${PRES[p].card}`}>
              <span className={`h-3 w-3 shrink-0 rounded-full ${PRES[p].dot}`} />
              <button onClick={() => onCall(c.ext)} className="min-w-0 flex-1 text-left">
                <p className="truncate text-sm font-medium text-foreground">{c.name}</p>
                <p className="text-xs text-muted-foreground">{c.ext} · {c.blf ? PRES[p].label : "Sem presença"}</p>
              </button>
              <button aria-label="Ligar" onClick={() => onCall(c.ext)} className="rounded-full p-2 text-success hover:bg-success/10"><Phone size={16} /></button>
              <button aria-label="Remover" onClick={() => onRemove(c.id)} className="rounded-full p-2 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"><Trash2 size={14} /></button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
