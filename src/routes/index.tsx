import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Phone, PhoneOff, Delete, Settings, Volume2, Mic, MicOff, Moon, Zap, X } from "lucide-react";
import { canDisableAutoAnswer, DND_ON_CODE, DND_OFF_CODE } from "@/lib/softphone";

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
    return () => uaRef.current?.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
          <button onClick={save} className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground">Salvar e registrar</button>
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
