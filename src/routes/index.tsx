import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Phone, PhoneOff, Delete, Settings, Volume2, Mic, MicOff, Moon, Zap, X, Plus, Trash2, ShieldCheck, PanelRightClose, PanelRightOpen, LogOut, Power, Minus, Square } from "lucide-react";
import { canDisableAutoAnswer, canEnableSupervisor, parsePresence, DND_ON_CODE, DND_OFF_CODE, formatDuration, type Presence } from "@/lib/softphone";
import { isNative, nInvoke, nListen, animateWindowWidth, winAction } from "@/lib/native-sip";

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
  const [micVol, setMicVol] = useState(100);
  const gainRef = useRef<GainNode | null>(null);
  const [dnd, setDnd] = useState(false);
  const [autoAnswer, setAutoAnswer] = useState(true);
  const [pinOpen, setPinOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [pinErr, setPinErr] = useState(false);
  const [log, setLog] = useState("");
  const [supervisor, setSupervisor] = useState(false);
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
  const [native, setNative] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [dndSince, setDndSince] = useState<number | null>(null);
  const [offDuty, setOffDuty] = useState<number | null>(null);
  const [presSince, setPresSince] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  function updPres(ext: string, st: Presence) {
    setPres((cur) => {
      if (cur[ext] !== st) setPresSince((ps) => ({ ...ps, [ext]: Date.now() }));
      return { ...cur, [ext]: st };
    });
  }
  autoRef.current = autoAnswer;
  dndRef.current = dnd;

  useEffect(() => {
    if (!isNative()) return;
    setNative(true);
    const offs: Promise<() => void>[] = [
      nListen<{ state: RegState; reason?: string }>("sip-reg", (p) => { setReg(p.state); if (p.reason) setLog(p.reason); }),
      nListen<{ state: string; peer?: string }>("sip-call", (p) => {
        if (p.state === "incoming") {
          if (dndRef.current) { nInvoke("sip_hangup"); return; }
          setPeer(p.peer || "Desconhecido"); setCallState("ringing");
          if (autoRef.current) setTimeout(() => nInvoke("sip_answer").catch(() => {}), 600);
        } else if (p.state === "calling" || p.state === "ringing") setCallState("calling");
        else if (p.state === "active") setCallState("active");
        else if (p.state === "ended") { setCallState("idle"); setPeer(""); setMuted(false); }
      }),
      nListen<{ ext: string; body?: string; state?: Presence }>("sip-presence", (p) =>
        updPres(p.ext, p.state ?? parsePresence(p.body || ""))),
    ];
    return () => { offs.forEach((o) => o.then((f) => f())); };
  }, []);

  useEffect(() => {
    setPanelOpen(localStorage.getItem("panelOpen") !== "0");
    const saved = localStorage.getItem("sipcfg");
    const off = Number(localStorage.getItem("offDuty")) || null;
    setOffDuty(off);
    if (saved) { const c = JSON.parse(saved); setCfg(c); if (!off) connect(c); } else setShowCfg(true);
    setDnd(localStorage.getItem("dnd") === "1");
    setDndSince(Number(localStorage.getItem("dndSince")) || null);
    setSupervisor(localStorage.getItem("supervisor") === "1");
    try { setContacts(JSON.parse(localStorage.getItem("contacts") || "[]")); } catch {}
    return () => { uaRef.current?.stop(); if (isNative()) nInvoke("sip_unregister"); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const wanted = supervisor && reg === "registered" ? contacts.filter((c) => c.blf && c.ext) : [];
    if (isNative()) { if (reg === "registered") nInvoke("sip_subscribe", { exts: wanted.map((c) => c.ext) }).catch(() => {}); return; }
    const subs = subsRef.current;
    const ua = uaRef.current;
    const keys = new Set(wanted.map((c) => c.ext));
    for (const ext of Object.keys(subs)) if (!keys.has(ext)) { try { subs[ext].terminate(); } catch {} delete subs[ext]; }
    for (const c of wanted) {
      if (subs[c.ext] || !ua) continue;
      try {
        const sub = ua.subscribe(`sip:${c.ext}@${cfg.domain}`, "dialog", "application/dialog-info+xml", { expires: 600 });
        sub.on("notify", (_f: boolean, _req: any, body?: string) => updPres(c.ext, parsePresence(body || "")));
        sub.on("terminated", () => { delete subs[c.ext]; updPres(c.ext, "offline"); });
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
  function disableSup() { setSupervisor(false); localStorage.setItem("supervisor", "0"); }

  useEffect(() => { if (audioRef.current) audioRef.current.volume = volume / 100; }, [volume]);
  useEffect(() => { if (native) nInvoke("sip_audio", { speaker: volume, mic: micVol, muted }); }, [native, volume, micVol, muted]);

  // Janela desktop: largura acompanha o painel de operadores.
  const showPanel = supervisor && panelOpen;
  useEffect(() => { if (native) animateWindowWidth(showPanel ? 1080 : 420); }, [native, showPanel]);
  function togglePanel() { const n = !panelOpen; setPanelOpen(n); localStorage.setItem("panelOpen", n ? "1" : "0"); }

  async function connect(c: Cfg) {
    uaRef.current?.stop();
    if (!c.domain || !c.login) return;
    if (isNative()) {
      setReg("connecting");
      try { await nInvoke("sip_register", { server: c.domain, user: c.user, login: c.login, password: c.password }); }
      catch (err) { setReg("failed"); setLog(String(err)); }
      return;
    }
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
  useEffect(() => { if (gainRef.current) gainRef.current.gain.value = micVol / 100; }, [micVol]);
  async function micStream(): Promise<MediaStream> {
    const raw = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    try {
      const ctx = new AudioContext();
      const gain = ctx.createGain(); gain.gain.value = micVol / 100; gainRef.current = gain;
      const dest = ctx.createMediaStreamDestination();
      ctx.createMediaStreamSource(raw).connect(gain).connect(dest);
      return dest.stream;
    } catch { return raw; }
  }
  async function answer() {
    if (native) { nInvoke("sip_answer").catch((e) => setLog(String(e))); return; }
    const s = sessRef.current; if (!s) return;
    try { s.answer({ mediaStream: await micStream() }); } catch { s.answer({ mediaConstraints: { audio: true, video: false } }); }
  }
  function call(target = number) {
    if (native) { if (target) { setPeer(target); setCallState("calling"); nInvoke("sip_call", { target }).catch((e) => { setCallState("idle"); setLog(String(e)); }); } return; }
    if (!uaRef.current || !target) return;
    setPeer(target); setCallState("calling");
    micStream().catch(() => undefined).then((ms) => {
      const s = uaRef.current.call(`sip:${target}@${cfg.domain}`, ms ? { mediaStream: ms } : { mediaConstraints: { audio: true, video: false } });
      bind(s);
    });
  }
  function hangup() { if (native) { nInvoke("sip_hangup"); return; } sessRef.current?.terminate(); }
  function toggleMute() {
    if (native) { setMuted(!muted); return; }
    const s = sessRef.current; if (!s) return;
    muted ? s.unmute() : s.mute(); setMuted(!muted);
  }
  function press(k: string) {
    if (callState === "active") { if (native) nInvoke("sip_dtmf", { digit: k }); else sessRef.current?.sendDTMF(k); }
    else setNumber((n) => n + k);
  }
  function toggleDnd() {
    const next = !dnd;
    if (native && reg === "registered") nInvoke("sip_service", { code: next ? DND_ON_CODE : DND_OFF_CODE }).catch(() => {});
    else if (uaRef.current && reg === "registered") {
      const s = uaRef.current.call(`sip:${next ? DND_ON_CODE : DND_OFF_CODE}@${cfg.domain}`, { mediaConstraints: { audio: true, video: false } });
      s.on("confirmed", () => setTimeout(() => s.terminate(), 2500));
    }
    setDnd(next); localStorage.setItem("dnd", next ? "1" : "0");
    const since = next ? Date.now() : null;
    setDndSince(since); if (since) localStorage.setItem("dndSince", String(since)); else localStorage.removeItem("dndSince");
  }
  function endShift() {
    if (callState !== "idle") return;
    if (native) nInvoke("sip_unregister").catch(() => {}); else { uaRef.current?.stop(); uaRef.current = null; }
    setReg("off"); const t = Date.now(); setOffDuty(t); localStorage.setItem("offDuty", String(t));
  }
  function startShift() { setOffDuty(null); localStorage.removeItem("offDuty"); connect(cfg); }
  function toggleAuto() {
    if (autoAnswer) { setPin(""); setPinErr(false); setPinOpen(true); } else setAutoAnswer(true);
  }
  function submitPin() {
    if (canDisableAutoAnswer(pin)) { setAutoAnswer(false); setPinOpen(false); } else setPinErr(true);
  }
  function save() { localStorage.setItem("sipcfg", JSON.stringify(cfg)); setShowCfg(false); if (!offDuty) connect(cfg); }

  const statusTxt = { off: "Desconectado", connecting: "Conectando…", registered: "Registrado", failed: "Falha" }[reg];
  const counts = { idle: 0, ringing: 0, busy: 0, dnd: 0, offline: 0, unknown: 0 } as Record<Presence, number>;
  contacts.filter((c) => c.blf).forEach((c) => { counts[pres[c.ext] || "unknown"]++; });
  const dot = { off: "bg-muted-foreground", connecting: "bg-warning", registered: "bg-success", failed: "bg-destructive" }[reg];

  return (
    <div className="flex min-h-screen flex-col bg-background">
    {native && <TitleBar title={`Softphone${cfg.login ? ` · ${cfg.user || cfg.login}` : ""}`} />}
    <main className={`flex flex-1 items-center justify-center ${native ? "p-3" : "p-4"}`}>
      <audio ref={audioRef} autoPlay />
      <div className={supervisor ? `flex w-full flex-col gap-4 transition-[max-width] duration-300 lg:flex-row lg:items-stretch ${showPanel ? "max-w-6xl" : "max-w-sm"}` : "contents"}>
      <div className="relative w-full max-w-sm shrink-0 overflow-hidden rounded-[2rem] border border-border bg-card p-6 shadow-[var(--shadow-phone)]">
        <header className="flex items-center justify-between">
          <div>
            <p className="font-display text-lg font-semibold text-foreground">{cfg.user || cfg.login || "Sem conta"}</p>
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className={`h-2 w-2 rounded-full ${dnd ? "bg-destructive" : dot}`} />
              {dnd ? "Não perturbe" : statusTxt}{cfg.domain && ` · ${cfg.domain}`}
            </p>
          </div>
          <div className="flex items-center">
          {supervisor && (
            <button aria-label={panelOpen ? "Recolher operadores" : "Mostrar operadores"} title={panelOpen ? "Recolher operadores" : "Mostrar operadores"} onClick={togglePanel}
              className="relative rounded-full p-2 text-muted-foreground hover:bg-secondary hover:text-foreground">
              {panelOpen ? <PanelRightClose size={20} /> : <PanelRightOpen size={20} />}
              {!panelOpen && counts.dnd > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-destructive" />}
            </button>
          )}
          <button aria-label="Configurações" onClick={() => setShowCfg(true)} className="rounded-full p-2 text-muted-foreground hover:bg-secondary hover:text-foreground"><Settings size={20} /></button>
          </div>
        </header>

        {dnd && (
          <div role="alert" className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-destructive/60 bg-destructive/15 px-3 py-2 text-destructive">
            <span className="text-xs font-semibold">Em DND · <span className="font-display tabular-nums">{dndSince ? formatDuration(now - dndSince) : "--:--"}</span></span>
            <button onClick={toggleDnd} className="rounded-lg bg-destructive px-2 py-1 text-xs font-medium text-destructive-foreground">Sair do DND</button>
          </div>
        )}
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
          <Volume2 size={18} aria-label="Alto-falante" />
          <input type="range" min={0} max={100} value={volume} onChange={(e) => setVolume(+e.target.value)} className="w-full accent-[var(--primary)]" aria-label="Volume" />
          <span className="w-8 text-right text-xs">{volume}</span>
        </div>
        <div className="mt-3 flex items-center gap-3 text-muted-foreground">
          <Mic size={18} />
          <input type="range" min={0} max={200} value={micVol} onChange={(e) => setMicVol(+e.target.value)} className="w-full accent-[var(--primary)]" aria-label="Volume do microfone" />
          <span className="w-8 text-right text-xs">{micVol}</span>
        </div>
        {log && reg === "failed" && <p className="mt-3 text-center text-xs text-destructive">{log}</p>}
        <button onClick={endShift} disabled={callState !== "idle"} className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl border border-border py-2 text-sm text-muted-foreground transition hover:border-destructive/60 hover:text-destructive disabled:opacity-40">
          <LogOut size={16} /> Encerrar plantão
        </button>
        {offDuty && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-card/95 p-6 text-center backdrop-blur">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-secondary text-muted-foreground"><Power size={28} /></span>
            <div>
              <p className="font-display text-xl font-semibold text-foreground">Plantão encerrado</p>
              <p className="mt-1 text-sm text-muted-foreground">às {new Date(offDuty).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · ramal inativo, não recebe ligações</p>
            </div>
            <button onClick={startShift} className="flex items-center gap-2 rounded-2xl bg-success px-6 py-3 font-medium text-success-foreground shadow-lg transition active:scale-95"><Phone size={18} /> Iniciar plantão</button>
          </div>
        )}
      </div>
      {supervisor && (
        <div className={`flex min-w-0 transition-all duration-300 ease-out ${showPanel ? "flex-1 opacity-100" : "pointer-events-none max-h-0 opacity-0 lg:max-h-none lg:max-w-0 lg:-translate-x-4"} overflow-hidden`}>
        <OpsPanel contacts={contacts} pres={pres} presSince={presSince} now={now} filter={filter} setFilter={setFilter} counts={counts}
          onCall={(ext) => { if (reg === "registered" && callState === "idle") call(ext); }}
          onAdd={() => setNewC({ id: crypto.randomUUID(), name: "", ext: "", blf: true })}
          onRemove={(id) => saveContacts(contacts.filter((c) => c.id !== id))} registered={reg === "registered"} />
        </div>
      )}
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
          {native ? <p className="text-xs text-muted-foreground">Conexão direta UDP 5060 (igual ao MicroSIP).</p> : <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">Avançado</summary>
            <label className="mt-2 block">WebSocket (vazio = automático)
              <input value={cfg.ws} placeholder={cfg.domain ? wsUrl({ ...cfg, ws: "" }) : "wss://IP:8089/ws"}
                onChange={(e) => setCfg({ ...cfg, ws: e.target.value })}
                className="mt-1 w-full rounded-xl border border-input bg-secondary px-3 py-2 text-sm text-foreground outline-none focus:border-primary" />
            </label>
          </details>}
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
    </div>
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

function initials(n: string) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?"; }
function OpsPanel({ contacts, pres, presSince, now, filter, setFilter, counts, onCall, onAdd, onRemove, registered }: {
  contacts: Contact[]; pres: Record<string, Presence>; filter: "all" | "alert"; setFilter: (f: "all" | "alert") => void;
  presSince: Record<string, number>; now: number; counts: Record<Presence, number>; onCall: (ext: string) => void; onAdd: () => void; onRemove: (id: string) => void; registered: boolean;
}) {
  const order: Presence[] = ["dnd", "ringing", "busy", "idle", "unknown", "offline"];
  const list = contacts
    .filter((c) => filter === "all" || ["dnd", "busy", "ringing"].includes(pres[c.ext] || ""))
    .sort((a, b) => order.indexOf(pres[a.ext] || "unknown") - order.indexOf(pres[b.ext] || "unknown"));
  const p = (c: Contact): Presence => (c.blf ? pres[c.ext] || "unknown" : "unknown");
  const dndList = list.filter((c) => p(c) === "dnd");
  const rest = list.filter((c) => p(c) !== "dnd");
  const ticker: [Presence, number, string][] = [["idle", counts.idle, "Livre"], ["busy", counts.busy + counts.ringing, "Ocupado"], ["dnd", counts.dnd, "DND"], ["offline", counts.offline, "Offline"]];
  const card = (c: Contact) => {
    const st = p(c);
    const tone = st === "idle" ? "text-success" : st === "dnd" || st === "busy" ? "text-destructive" : st === "ringing" ? "text-warning" : "text-muted-foreground";
    return (
      <li key={c.id} className={`group relative rounded-2xl border bg-secondary/40 p-3 transition hover:bg-secondary ${st === "dnd" ? (presSince[c.ext] && now - presSince[c.ext]! > 15 * 60_000 ? "border-destructive animate-pulse" : "border-destructive/70") : "border-border"}`}>
        {st === "dnd" && <span className="absolute right-3 top-0 rounded-b-md bg-destructive px-1.5 pb-1 pt-0.5 text-destructive-foreground"><span className="block h-2.5 w-2.5 rounded-full border-2 border-destructive-foreground" /></span>}
        <button onClick={() => onCall(c.ext)} className="flex w-full items-center gap-3 text-left">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent font-display text-sm text-foreground">{initials(c.name)}</span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-foreground">{c.name} ({c.ext})</span>
            <span className="block text-xs text-muted-foreground">{c.blf ? PRES[st].label : "Sem presença"}</span>
          </span>
        </button>
        <p className={`mt-3 flex items-center gap-1.5 text-sm ${tone}`}><span className={`h-2.5 w-2.5 rounded-full ${PRES[st].dot}`} />{st === "dnd" ? `DND${presSince[c.ext] ? ` há ${formatDuration(now - presSince[c.ext]!)}` : ""}` : PRES[st].label}</p>
        <button aria-label="Remover" onClick={() => onRemove(c.id)} className="absolute bottom-2 right-2 rounded-full p-1.5 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"><Trash2 size={14} /></button>
      </li>
    );
  };
  return (
    <section className="flex min-h-[32rem] w-full flex-1 flex-col rounded-[2rem] border border-border bg-card p-6 shadow-[var(--shadow-phone)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-foreground">
          Monitoramento de operadores
          <span className="rounded-md border border-success/40 bg-success/10 px-2 py-0.5 text-xs font-normal text-success">Ativo</span>
        </h2>
        <div className="flex gap-1 text-xs">
          {(["all", "alert"] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`rounded-lg px-2 py-1 ${filter === f ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-secondary"}`}>{f === "all" ? "Todos" : "Ocupados / DND"}</button>
          ))}
          <button onClick={onAdd} className="flex items-center gap-1 rounded-lg px-2 py-1 text-primary hover:bg-primary/10"><Plus size={14} />Contato</button>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border border-border bg-secondary/40 px-4 py-2 text-sm">
        <span className="text-muted-foreground">Ticker</span>
        {ticker.map(([k, n, l]) => (
          <span key={k} className={`flex items-center gap-1.5 ${k === "idle" ? "text-success" : k === "offline" ? "text-muted-foreground" : "text-destructive"}`}><span className={`h-2.5 w-2.5 rounded-full ${PRES[k].dot}`} />{l}: {n}</span>
        ))}
      </div>
      {!registered && <p className="mt-3 text-xs text-muted-foreground">Registre o ramal para ver os status em tempo real.</p>}
      <div className="mt-4 flex-1 overflow-y-auto pr-1 lg:max-h-[34rem]">
        {list.length === 0 && <p className="py-16 text-center text-sm text-muted-foreground">Nenhum contato. Clique em "Contato" para adicionar os ramais dos operadores.</p>}
        {dndList.length > 0 && <ul className="mb-3 grid gap-3 rounded-2xl border border-destructive/50 bg-destructive/5 p-2 sm:grid-cols-2">{dndList.map(card)}</ul>}
        <ul className="grid gap-3 sm:grid-cols-2">{rest.map(card)}</ul>
      </div>
    </section>
  );
}

function TitleBar({ title }: { title: string }) {
  const btn = "flex h-9 w-11 items-center justify-center text-muted-foreground transition hover:bg-secondary hover:text-foreground";
  return (
    <div data-tauri-drag-region onDoubleClick={() => winAction("maximize")} className="sticky top-0 z-40 flex h-9 select-none items-center justify-between border-b border-border bg-card">
      <span data-tauri-drag-region className="flex items-center gap-2 pl-3 text-xs font-medium text-muted-foreground">
        <img src="/favicon.png" alt="" className="h-4 w-4 rounded" data-tauri-drag-region />{title}
      </span>
      <div className="flex">
        <button aria-label="Minimizar" onClick={() => winAction("minimize")} className={btn}><Minus size={14} /></button>
        <button aria-label="Maximizar" onClick={() => winAction("maximize")} className={btn}><Square size={11} /></button>
        <button aria-label="Fechar" onClick={() => winAction("close")} className={`${btn} hover:bg-destructive hover:text-destructive-foreground`}><X size={15} /></button>
      </div>
    </div>
  );
}
