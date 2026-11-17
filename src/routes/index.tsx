import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Phone, PhoneOff, Delete, Settings, Volume2, Mic, MicOff, Moon, Zap, X, Plus, Trash2, ShieldCheck, PanelRightClose, PanelRightOpen, LogOut, Power, Minus, Square, Pause, Play } from "lucide-react";
import { z } from "zod";
import { canDisableAutoAnswer, canEnableSupervisor, parsePresence, settlePresence, passwordChangeError, DND_ON_CODE, DND_OFF_CODE, formatDuration, type Presence } from "@/lib/softphone";
import { keyTone, incomingAlert } from "@/lib/sounds";
import { isNative, nInvoke, nListen, animateWindowWidth, winAction } from "@/lib/native-sip";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Softphone SIP — Issabel" },
      { name: "description", content: "Softphone SIP compacto para ramais Issabel, chamadas em espera e monitoramento de operadores." },
      { property: "og:title", content: "Softphone SIP — Issabel" },
      { property: "og:description", content: "Softphone SIP compacto para ramais Issabel, chamadas em espera e monitoramento de operadores." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Softphone,
});

type Cfg = { user: string; domain: string; login: string; password: string; ws: string };
const cfgSchema = z.object({
  user: z.string().trim().max(64),
  domain: z.string().trim().min(1, "Informe o servidor SIP").max(255).regex(/^[a-z0-9.-]+(?::\d{1,5})?$/i, "Servidor SIP inválido"),
  login: z.string().trim().min(1, "Informe o login").max(64).regex(/^[a-z0-9_.-]+$/i, "Login inválido"),
  password: z.string().max(128),
  ws: z.string().trim().max(255),
});
function wsUrl(c: Cfg) { return c.ws || `wss://${c.domain}:8089/ws`; }
const EMPTY: Cfg = { user: "", domain: "", login: "", password: "", ws: "" };
const KEYS: [string, string][] = [
  ["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"],
  ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", "+"], ["#", ""],
];
type Contact = { id: string; name: string; ext: string; blf: boolean };
const PRES: Record<Presence, { label: string; dot: string }> = {
  idle: { label: "Livre", dot: "bg-success" },
  ringing: { label: "Tocando", dot: "bg-warning animate-pulse" },
  busy: { label: "Em ligação", dot: "bg-primary" },
  dnd: { label: "Não perturbe", dot: "bg-destructive" },
  offline: { label: "Desconectado", dot: "bg-muted-foreground" },
  unknown: { label: "Sem status", dot: "bg-muted" },
};
type RegState = "off" | "connecting" | "registered" | "failed";
type CallStatus = "ringing" | "calling" | "active" | "held";
type UiCall = { id: string; peer: string; state: CallStatus };
const CALL_LABEL: Record<CallStatus, string> = { ringing: "Chamada recebida", calling: "Chamando…", active: "Em chamada", held: "Em espera" };

function Softphone() {
  const [cfg, setCfg] = useState<Cfg>(EMPTY);
  const [showCfg, setShowCfg] = useState(false);
  const [cfgErr, setCfgErr] = useState("");
  const [reg, setReg] = useState<RegState>("off");
  const [number, setNumber] = useState("");
  const [calls, setCalls] = useState<UiCall[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialing, setDialing] = useState(false);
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
  const [native, setNative] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [dndSince, setDndSince] = useState<number | null>(null);
  const [offDuty, setOffDuty] = useState<number | null>(null);
  const [presSince, setPresSince] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => Date.now());
  const [pw, setPw] = useState({ current: "", next: "", confirmation: "" });
  const [pwErr, setPwErr] = useState("");

  const subsRef = useRef<Record<string, any>>({});
  const uaRef = useRef<any>(null);
  const sessionsRef = useRef<Record<string, any>>({});
  const callsRef = useRef<UiCall[]>([]);
  const cfgRef = useRef<Cfg>(EMPTY);
  const presRef = useRef<Record<string, Presence>>({});
  const selectedIdRef = useRef<string | null>(null);
  const presSinceRef = useRef<Record<string, number>>({});
  const audioRef = useRef<HTMLAudioElement>(null);
  const autoRef = useRef(autoAnswer);
  const dndRef = useRef(dnd);
  autoRef.current = autoAnswer;
  dndRef.current = dnd;
  cfgRef.current = cfg;
  selectedIdRef.current = selectedId;

  const selected = calls.find((c) => c.id === selectedId) || null;
  const callState = selected?.state || "idle";

  function storeCalls(next: UiCall[]) { callsRef.current = next; setCalls(next); }
  function upsertCall(id: string, peer: string | undefined, state: CallStatus) {
    const cur = callsRef.current;
    const found = cur.find((c) => c.id === id);
    const next = found
      ? cur.map((c) => c.id === id ? { ...c, peer: peer || c.peer, state } : c)
      : [...cur, { id, peer: peer || "Desconhecido", state }];
    storeCalls(next);
  }
  function removeCall(id: string) {
    const next = callsRef.current.filter((c) => c.id !== id);
    storeCalls(next);
    delete sessionsRef.current[id];
    setSelectedId((cur) => cur === id ? (next.find((c) => c.state === "held") || next[0])?.id || null : cur);
    setMuted(false);
  }
  function updPres(ext: string, incoming: Presence) {
    if (!ext) return;
    const previous = presRef.current[ext] || "unknown";
    const since = presSinceRef.current[ext] || 0;
    const st = settlePresence(previous, incoming, Date.now() - since);
    if (previous !== st) {
      const at = Date.now();
      presSinceRef.current = { ...presSinceRef.current, [ext]: at };
      setPresSince(presSinceRef.current);
    }
    presRef.current = { ...presRef.current, [ext]: st };
    setPres(presRef.current);
  }

  function presenceFromBody(ext: string, body: string) {
    const own = ext === cfgRef.current.login || (!!cfgRef.current.user && ext === cfgRef.current.user);
    const inCall = own && callsRef.current.some((c) => c.state === "calling" || c.state === "active");
    return parsePresence(body, inCall ? "busy" : presRef.current[ext] || "unknown");
  }

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!isNative()) return;
    setNative(true);
    const offs: Promise<() => void>[] = [
      nListen<{ state: RegState; reason?: string }>("sip-reg", (p) => { setReg(p.state); if (p.reason) setLog(p.reason); }),
      nListen<{ id: string; state: string; peer?: string }>("sip-call", (p) => {
        const id = p.id || "native";
        if (p.state === "incoming") {
          if (dndRef.current) { nInvoke("sip_hangup", { callId: id }); return; }
          upsertCall(id, p.peer, "ringing"); setSelectedId(id); incomingAlert(volRef.current);
          if (autoRef.current) setTimeout(() => nInvoke("sip_answer", { callId: id }).catch(() => {}), 600);
        } else if (p.state === "calling" || p.state === "ringing") upsertCall(id, p.peer, p.state === "ringing" ? "calling" : "calling");
        else if (p.state === "active") upsertCall(id, p.peer, "active");
        else if (p.state === "held") upsertCall(id, p.peer, "held");
        else if (p.state === "ended") removeCall(id);
      }),
      nListen<{ ext: string; body?: string; state?: Presence }>("sip-presence", (p) => {
        if (p.state) updPres(p.ext, p.state);
        else if (p.body) updPres(p.ext, presenceFromBody(p.ext, p.body));
      }),
    ];
    return () => { offs.forEach((o) => o.then((f) => f())); };
    // Eventos nativos usam refs para não recriar as inscrições a cada NOTIFY.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setPanelOpen(localStorage.getItem("panelOpen") !== "0");
    const off = Number(localStorage.getItem("offDuty")) || null;
    setOffDuty(off);
    const saved = localStorage.getItem("sipcfg");
    if (saved) {
      try {
        const parsed = cfgSchema.safeParse(JSON.parse(saved));
        if (parsed.success) { setCfg(parsed.data); if (!off) connect(parsed.data); }
        else setShowCfg(true);
      } catch { setShowCfg(true); }
    } else setShowCfg(true);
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
        sub.on("notify", (_f: boolean, _req: any, body?: string) => updPres(c.ext, presenceFromBody(c.ext, body || "")));
        sub.on("terminated", () => { delete subs[c.ext]; updPres(c.ext, "offline"); });
        sub.subscribe();
        subs[c.ext] = sub;
      } catch { updPres(c.ext, "unknown"); }
    }
  }, [supervisor, reg, contacts, cfg.domain]);

  const volRef = useRef(volume); volRef.current = volume;
  useEffect(() => { if (audioRef.current) audioRef.current.volume = volume / 100; }, [volume]);
  useEffect(() => { if (native) nInvoke("sip_audio", { speaker: volume, mic: micVol, muted }); }, [native, volume, micVol, muted]);
  useEffect(() => { if (gainRef.current) gainRef.current.gain.value = micVol / 100; }, [micVol]);

  const showPanel = supervisor && panelOpen;
  useEffect(() => { if (native) animateWindowWidth(showPanel ? 740 : 290); }, [native, showPanel]);
  function togglePanel() { const n = !panelOpen; setPanelOpen(n); localStorage.setItem("panelOpen", n ? "1" : "0"); }

  async function connect(c: Cfg) {
    uaRef.current?.stop();
    setLog("");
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
        sockets: [socket], uri: `sip:${c.user || c.login}@${c.domain}`, authorization_user: c.login,
        password: c.password, display_name: c.user || c.login, register: true,
      });
      ua.on("registered", () => setReg("registered"));
      ua.on("unregistered", () => setReg("off"));
      ua.on("registrationFailed", (e: any) => { setReg("failed"); setLog(e.cause || "Falha no registro"); });
      ua.on("disconnected", () => setReg((r) => (r === "registered" ? "failed" : r)));
      ua.on("newRTCSession", (e: any) => {
        const s = e.session;
        if (s.direction === "incoming") {
          if (dndRef.current || callsRef.current.length >= 4) { s.terminate({ status_code: 486 }); return; }
          const id = crypto.randomUUID();
          const active = callsRef.current.find((c) => c.id === selectedIdRef.current && c.state === "active");
          if (active) sessionsRef.current[active.id]?.hold();
          upsertCall(id, s.remote_identity?.uri?.user || "Desconhecido", "ringing"); setSelectedId(id); incomingAlert(volRef.current);
          bind(s, id);
          if (autoRef.current) setTimeout(() => answer(id), 600);
        }
      });
      ua.start();
      uaRef.current = ua;
    } catch (err: any) { setReg("failed"); setLog(String(err?.message || err)); }
  }

  function bind(s: any, id: string) {
    sessionsRef.current[id] = s;
    s.on("peerconnection", (e: any) => attach(e.peerconnection));
    if (s.connection) attach(s.connection);
    s.on("confirmed", () => upsertCall(id, undefined, "active"));
    s.on("hold", () => upsertCall(id, undefined, "held"));
    s.on("unhold", () => upsertCall(id, undefined, "active"));
    s.on("ended", () => removeCall(id)); s.on("failed", () => removeCall(id));
  }
  function attach(pc: RTCPeerConnection) {
    pc.addEventListener("track", (ev) => { if (audioRef.current) { audioRef.current.srcObject = ev.streams[0] ?? null; audioRef.current.play().catch(() => {}); } });
  }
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
  async function answer(id = selectedId) {
    if (!id) return;
    if (native) { nInvoke("sip_answer", { callId: id }).catch((e) => setLog(String(e))); return; }
    const s = sessionsRef.current[id]; if (!s) return;
    try { s.answer({ mediaStream: await micStream() }); } catch { s.answer({ mediaConstraints: { audio: true, video: false } }); }
  }
  async function call(target = number) {
    target = target.trim();
    if (!target || target.length > 32 || callsRef.current.length >= 4 || reg !== "registered") return;
    if (native) {
      try { const id = await nInvoke<string>("sip_call", { target }); setSelectedId(id); setNumber(""); setDialing(false); }
      catch (e) { setLog(String(e)); }
      return;
    }
    if (!uaRef.current) return;
    const id = crypto.randomUUID();
    const active = callsRef.current.find((c) => c.id === selectedId && c.state === "active");
    if (active) sessionsRef.current[active.id]?.hold();
    upsertCall(id, target, "calling"); setSelectedId(id);
    const ms = await micStream().catch(() => undefined);
    const s = uaRef.current.call(`sip:${target}@${cfg.domain}`, ms ? { mediaStream: ms } : { mediaConstraints: { audio: true, video: false } });
    bind(s, id); setNumber(""); setDialing(false);
  }
  function holdCall(id = selectedId) {
    if (!id) return;
    if (native) { nInvoke("sip_hold", { callId: id }).catch((e) => setLog(String(e))); return; }
    sessionsRef.current[id]?.hold();
  }
  function newLine() {
    if (callsRef.current.length >= 4) return;
    const active = callsRef.current.find((c) => c.state === "active");
    if (active) holdCall(active.id);
    setNumber(""); setDialing(true);
  }
  function resumeCall(id: string) {
    setDialing(false); setSelectedId(id);
    if (callsRef.current.find((c) => c.id === id)?.state !== "held" && id === selectedId) return;
    if (native) { nInvoke("sip_resume", { callId: id }).catch((e) => setLog(String(e))); return; }
    const active = callsRef.current.find((c) => c.id === selectedId && c.state === "active" && c.id !== id);
    if (active) sessionsRef.current[active.id]?.hold();
    sessionsRef.current[id]?.unhold();
    upsertCall(id, undefined, "active");
  }
  function hangup(id = selectedId) {
    if (!id) return;
    if (native) { nInvoke("sip_hangup", { callId: id }); return; }
    sessionsRef.current[id]?.terminate();
  }
  function toggleMute() {
    if (native) { setMuted(!muted); return; }
    const s = selectedId ? sessionsRef.current[selectedId] : null; if (!s) return;
    muted ? s.unmute() : s.mute(); setMuted(!muted);
  }
  function press(k: string) {
    keyTone(k, volume);
    if (callState === "active" && !dialing) { if (native) nInvoke("sip_dtmf", { digit: k }); else if (selectedId) sessionsRef.current[selectedId]?.sendDTMF(k); }
    else setNumber((n) => (n + k).slice(0, 32));
  }
  function applyDnd(next: boolean) {
    setDnd(next); localStorage.setItem("dnd", next ? "1" : "0");
    const since = next ? Date.now() : null;
    setDndSince(since);
    if (since) localStorage.setItem("dndSince", String(since)); else localStorage.removeItem("dndSince");
    for (const ext of new Set([cfg.user, cfg.login].filter(Boolean))) updPres(ext, next ? "dnd" : "idle");
  }
  function toggleDnd() {
    if (callsRef.current.length > 0 || reg !== "registered") return;
    const next = !dnd;
    if (native) {
      nInvoke("sip_service", { code: next ? DND_ON_CODE : DND_OFF_CODE }).then(() => applyDnd(next)).catch((e) => setLog(String(e)));
    } else if (uaRef.current) {
      const s = uaRef.current.call(`sip:${next ? DND_ON_CODE : DND_OFF_CODE}@${cfg.domain}`, { mediaConstraints: { audio: true, video: false } });
      s.on("confirmed", () => { applyDnd(next); setTimeout(() => s.terminate(), 1500); });
      s.on("failed", () => setLog("O Issabel não confirmou o código de DND"));
    }
  }
  function endShift() {
    if (callsRef.current.length > 0) return;
    if (native) nInvoke("sip_unregister").catch(() => {}); else { uaRef.current?.stop(); uaRef.current = null; }
    setReg("off");
    const offline = Object.fromEntries(contacts.map((c) => [c.ext, "offline" as Presence]));
    if (cfg.login) offline[cfg.login] = "offline";
    presRef.current = offline;
    setPres(offline);
    const t = Date.now(); setOffDuty(t); localStorage.setItem("offDuty", String(t));
  }
  function startShift() {
    setOffDuty(null); localStorage.removeItem("offDuty");
    presRef.current = Object.fromEntries(contacts.map((c) => [c.ext, "unknown" as Presence]));
    setPres(presRef.current);
    connect(cfg);
  }
  function toggleAuto() { if (autoAnswer) { setPin(""); setPinErr(false); setPinOpen(true); } else setAutoAnswer(true); }
  function submitPin() { if (canDisableAutoAnswer(pin)) { setAutoAnswer(false); setPinOpen(false); } else setPinErr(true); }
  function saveContacts(list: Contact[]) { setContacts(list); localStorage.setItem("contacts", JSON.stringify(list)); }
  function submitSup() {
    if (supPin !== null && canEnableSupervisor(supPin)) { setSupervisor(true); localStorage.setItem("supervisor", "1"); setSupPin(null); }
    else setSupErr(true);
  }
  function disableSup() { setSupervisor(false); localStorage.setItem("supervisor", "0"); }
  function save() {
    const checked = cfgSchema.safeParse(cfg);
    if (!checked.success) { setCfgErr(checked.error.issues[0]?.message || "Revise os dados"); return; }
    const passwordError = passwordChangeError(cfg.password, pw.current, pw.next, pw.confirmation);
    if (passwordError) { setPwErr(passwordError); return; }
    const next = { ...checked.data, password: pw.next || cfg.password };
    setCfg(next); localStorage.setItem("sipcfg", JSON.stringify(next));
    setPw({ current: "", next: "", confirmation: "" }); setPwErr(""); setCfgErr(""); setShowCfg(false);
    if (!offDuty) connect(next);
  }

  const statusTxt = { off: "Desconectado", connecting: "Conectando…", registered: "Registrado", failed: "Falha" }[reg];
  const counts = { idle: 0, ringing: 0, busy: 0, dnd: 0, offline: 0, unknown: 0 } as Record<Presence, number>;
  contacts.filter((c) => c.blf).forEach((c) => { counts[pres[c.ext] || "unknown"]++; });
  const dot = { off: "bg-muted-foreground", connecting: "bg-warning", registered: "bg-success", failed: "bg-destructive" }[reg];

  return (
    <div className={`flex flex-col bg-background ${native ? "h-screen overflow-hidden" : "min-h-screen"}`}>
      {native && <TitleBar title={`Softphone${cfg.login ? ` · ${cfg.user || cfg.login}` : ""}`} />}
      <main className={`flex flex-1 justify-center overflow-y-auto ${native ? "items-start p-1.5" : "items-center p-4"}`}>
        <audio ref={audioRef} autoPlay />
        <div className={supervisor ? `flex w-full flex-col gap-3 transition-[max-width] duration-300 lg:flex-row lg:items-start ${showPanel ? "max-w-[730px]" : "max-w-[280px]"}` : "contents"}>
          <div className="relative w-full max-w-[280px] shrink-0 overflow-hidden rounded-3xl border border-border/50 bg-card bg-[radial-gradient(120%_60%_at_50%_0%,color-mix(in_oklch,var(--primary)_10%,transparent),transparent)] p-3 shadow-[var(--shadow-phone)]"> 
            <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
              <div className="min-w-0">
                <p className="truncate font-display text-base font-semibold text-foreground">{cfg.user || cfg.login || "Sem conta"}</p>
                <p className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground">
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dnd ? "bg-destructive" : dot}`} />
                  <span className="truncate">{dnd ? "Não perturbe" : statusTxt}{cfg.domain && ` · ${cfg.domain}`}</span>
                </p>
              </div>
              <div className="flex shrink-0 items-center">
                {supervisor && (
                  <button aria-label={panelOpen ? "Recolher operadores" : "Mostrar operadores"} title={panelOpen ? "Recolher operadores" : "Mostrar operadores"} onClick={togglePanel} className="relative rounded-full p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground">
                    {panelOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
                    {!panelOpen && counts.dnd > 0 && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-destructive" />}
                  </button>
                )}
                <button aria-label="Configurações" onClick={() => setShowCfg(true)} className="rounded-full p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground"><Settings size={17} /></button>
              </div>
            </header>

            {dnd && (
              <div role="alert" className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-destructive/60 bg-destructive/15 px-2.5 py-1.5 text-destructive">
                <span className="text-[11px] font-semibold">Em DND · <span className="font-display tabular-nums">{dndSince ? formatDuration(now - dndSince) : "--:--"}</span></span>
                <button onClick={toggleDnd} disabled={calls.length > 0} className="rounded-md bg-destructive px-2 py-1 text-[10px] font-medium text-destructive-foreground disabled:opacity-40">Sair do DND</button>
              </div>
            )}
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Toggle on={dnd} onClick={toggleDnd} disabled={calls.length > 0 || reg !== "registered"} icon={<Moon size={14} />} label="DND" tone="destructive" />
              <Toggle on={autoAnswer} onClick={toggleAuto} icon={<Zap size={14} />} label="Atend. auto" tone="primary" />
            </div>

            {calls.length > 0 && (
              <div className="mt-3 flex gap-1.5 rounded-2xl bg-background/60 p-1" aria-label="Linhas">
                {calls.map((c, n) => (
                  <button key={c.id} onClick={() => resumeCall(c.id)} className={`flex min-w-0 flex-1 flex-col rounded-xl px-2 py-1.5 text-left transition ${c.id === selectedId && !dialing ? "bg-card text-foreground shadow-md ring-1 ring-primary/40" : "text-muted-foreground hover:bg-card/60"}`} title={c.state === "held" ? `Retomar ${c.peer}` : c.peer}>
                    <span className="flex items-center gap-1 text-[9px] uppercase tracking-wider">
                      {c.state === "held" ? <Pause size={9} className="text-warning" /> : <span className={`h-1.5 w-1.5 rounded-full ${c.state === "active" ? "bg-success" : "bg-warning animate-pulse"}`} />}
                      Linha {n + 1}
                    </span>
                    <span className="truncate font-display text-xs">{c.peer}</span>
                  </button>
                ))}
                {calls.length < 4 && (
                  <button onClick={newLine} aria-label="Nova linha" title="Nova linha (a atual entra em espera)" className={`flex shrink-0 items-center gap-1 rounded-xl px-2.5 text-[11px] font-medium transition ${dialing ? "bg-primary text-primary-foreground" : "text-primary hover:bg-primary/10"}`}><Plus size={13} />{dialing ? `Linha ${calls.length + 1}` : "Nova"}</button>
                )}
              </div>
            )}

            <div className="mt-2 flex min-h-[44px] flex-col items-center justify-center">
              {selected && !dialing && <div className="mb-1 text-center"><p className="max-w-[270px] truncate font-display text-xl text-foreground">{selected.peer}</p><p className={`text-[11px] ${callState === "held" ? "text-warning" : "text-primary"}`}>{CALL_LABEL[callState as CallStatus]}</p></div>}
              <input value={number} maxLength={32} onChange={(e) => setNumber(e.target.value.replace(/[^0-9*#+]/g, ""))} onKeyDown={(e) => e.key === "Enter" && call()}
                placeholder={dialing ? "Número do apto / ramal" : selected ? "" : "Digite o número"} aria-label={dialing ? "Número da nova linha" : "Número"} readOnly={!!selected && !dialing}
                className={`w-full bg-transparent text-center font-display tracking-wider text-foreground outline-none placeholder:text-xs placeholder:text-muted-foreground ${selected && !dialing ? "h-6 text-base" : "h-8 text-xl"}`} />
              {selected && !dialing && (callState === "active" || callState === "held") && (
                <div className="mt-1 flex gap-2">
                  {callState === "active"
                    ? <button onClick={() => holdCall()} className="flex items-center gap-1 rounded-full bg-warning/15 px-3 py-1 text-[11px] font-medium text-warning hover:bg-warning/25"><Pause size={12} />Espera</button>
                    : <button onClick={() => resumeCall(selected.id)} className="flex items-center gap-1 rounded-full bg-success/15 px-3 py-1 text-[11px] font-medium text-success hover:bg-success/25"><Play size={12} />Retomar</button>}
                  {calls.length < 4 && <button onClick={newLine} className="flex items-center gap-1 rounded-full bg-primary/15 px-3 py-1 text-[11px] font-medium text-primary hover:bg-primary/25"><Plus size={12} />Nova linha</button>}
                </div>
              )}
            </div>

            <div className="mt-2 grid grid-cols-3 gap-x-2 gap-y-1.5 px-2">
              {KEYS.map(([k, sub]) => (
                <button key={k} onClick={() => press(k)} className="mx-auto flex h-11 w-11 flex-col items-center justify-center rounded-full bg-secondary/70 text-foreground ring-1 ring-border/40 transition active:scale-90 active:bg-primary/20 hover:bg-accent">
                  <span className="font-display text-lg leading-none">{k}</span><span className="mt-0.5 text-[8px] leading-none tracking-widest text-muted-foreground">{sub}</span>
                </button>
              ))}
            </div>

            <div className="mt-2 flex min-h-[44px] items-center justify-center gap-3">
              <button aria-label="Mudo" onClick={toggleMute} disabled={callState !== "active"} className="rounded-full p-2.5 text-muted-foreground disabled:opacity-30 hover:bg-secondary">{muted ? <MicOff size={19} /> : <Mic size={19} />}</button>
              {callState === "ringing" ? (
                <div className="flex gap-3">
                  <button aria-label="Atender" onClick={() => answer()} className="flex h-10 w-10 items-center justify-center rounded-full bg-success text-success-foreground"><Phone size={17} /></button>
                  <button aria-label="Recusar" onClick={() => hangup()} className="flex h-10 w-10 items-center justify-center rounded-full bg-destructive text-destructive-foreground"><PhoneOff size={17} /></button>
                </div>
              ) : (
                <>
                  {selected && <button aria-label="Desligar" onClick={() => hangup()} className="flex h-10 w-10 items-center justify-center rounded-full bg-destructive text-destructive-foreground transition active:scale-95"><PhoneOff size={17} /></button>}
                  <button aria-label={selected ? "Nova ligação" : "Ligar"} title={selected ? "Nova ligação: a atual entra em espera" : "Ligar"} onClick={() => call()} disabled={reg !== "registered" || !number || calls.length >= 4} className="flex h-10 w-10 items-center justify-center rounded-full bg-success text-success-foreground shadow-lg transition active:scale-95 disabled:opacity-40"><Phone size={17} /></button>
                </>
              )}
              <button aria-label="Apagar" onClick={() => setNumber((n) => n.slice(0, -1))} className="rounded-full p-2.5 text-muted-foreground hover:bg-secondary"><Delete size={19} /></button>
            </div>

            <div className="mt-2 flex items-center gap-2 text-muted-foreground">
              <Volume2 size={15} aria-label="Alto-falante" /><input type="range" min={0} max={100} value={volume} onChange={(e) => setVolume(+e.target.value)} className="w-full accent-[var(--primary)]" aria-label="Volume" /><span className="w-7 text-right text-[10px]">{volume}</span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-muted-foreground">
              <Mic size={15} /><input type="range" min={0} max={200} value={micVol} onChange={(e) => setMicVol(+e.target.value)} className="w-full accent-[var(--primary)]" aria-label="Volume do microfone" /><span className="w-7 text-right text-[10px]">{micVol}</span>
            </div>
            {log && <p className="mt-2 text-center text-[11px] text-destructive">{log}</p>}
            <button onClick={endShift} disabled={calls.length > 0} className="mt-2 flex w-full items-center justify-center gap-2 rounded-full border border-border/60 py-1.5 text-xs text-muted-foreground transition hover:border-destructive/60 hover:text-destructive disabled:opacity-40"><LogOut size={13} /> Encerrar plantão</button>
            {offDuty && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-card/95 p-5 text-center backdrop-blur">
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-secondary text-muted-foreground"><Power size={25} /></span>
                <div><p className="font-display text-lg font-semibold text-foreground">Plantão encerrado</p><p className="mt-1 text-xs text-muted-foreground">às {new Date(offDuty).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · ramal inativo</p></div>
                <button onClick={startShift} className="flex items-center gap-2 rounded-xl bg-success px-5 py-2.5 text-sm font-medium text-success-foreground shadow-lg transition active:scale-95"><Phone size={16} /> Iniciar plantão</button>
              </div>
            )}
          </div>
          {supervisor && (
            <div className={`flex min-w-0 transition-all duration-300 ease-out ${showPanel ? "flex-1 opacity-100" : "pointer-events-none max-h-0 opacity-0 lg:max-h-none lg:max-w-0 lg:-translate-x-4"} overflow-hidden`}>
              <OpsPanel contacts={contacts} pres={pres} presSince={presSince} now={now} filter={filter} setFilter={setFilter} counts={counts}
                onCall={(ext) => { if (reg === "registered" && calls.length < 4) call(ext); }} onAdd={() => setNewC({ id: crypto.randomUUID(), name: "", ext: "", blf: true })}
                onRemove={(id) => saveContacts(contacts.filter((c) => c.id !== id))} registered={reg === "registered"} />
            </div>
          )}
        </div>

        {showCfg && (
          <Modal title="Conta SIP" onClose={() => setShowCfg(false)}>
            {([["domain", "Servidor SIP / Domínio", "192.168.200.11"], ["user", "Usuário", "2102"], ["login", "Login", "2102"]] as [keyof Cfg, string, string][]).map(([k, l, ph]) => (
              <label key={k} className="block text-xs text-muted-foreground">{l}<input maxLength={k === "domain" ? 255 : 64} type="text" value={cfg[k]} placeholder={ph} onChange={(e) => { setCfg({ ...cfg, [k]: e.target.value }); setCfgErr(""); }} className="mt-1 w-full rounded-xl border border-input bg-secondary px-3 py-2 text-sm text-foreground outline-none focus:border-primary" /></label>
            ))}
            {native ? <p className="text-xs text-muted-foreground">Conexão direta UDP 5060 (igual ao MicroSIP).</p> : <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Avançado</summary><label className="mt-2 block">WebSocket (vazio = automático)<input maxLength={255} value={cfg.ws} placeholder={cfg.domain ? wsUrl({ ...cfg, ws: "" }) : "wss://IP:8089/ws"} onChange={(e) => setCfg({ ...cfg, ws: e.target.value })} className="mt-1 w-full rounded-xl border border-input bg-secondary px-3 py-2 text-sm text-foreground outline-none focus:border-primary" /></label></details>}
            <details className="rounded-xl border border-border px-3 py-2 text-xs text-muted-foreground">
              <summary className="cursor-pointer">Alterar senha do ramal</summary>
              <p className="mt-2 text-[11px]">Atualize também a senha no Issabel. Aqui ela muda apenas no acesso deste app.</p>
              {([["current", "Senha atual"], ["next", "Nova senha"], ["confirmation", "Repita a nova senha"]] as const).map(([k, label]) => (
                <label key={k} className="mt-2 block">{label}<input type="password" maxLength={128} value={pw[k]} onChange={(e) => { setPw({ ...pw, [k]: e.target.value }); setPwErr(""); }} className="mt-1 w-full rounded-lg border border-input bg-secondary px-3 py-2 text-sm text-foreground outline-none focus:border-primary" /></label>
              ))}
              {pwErr && <p className="mt-2 text-destructive">{pwErr}</p>}
            </details>
            <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Gestão</summary><div className="mt-2 flex items-center justify-between rounded-xl border border-border px-3 py-2"><span className="flex items-center gap-2"><ShieldCheck size={14} />Modo supervisor</span>{supervisor ? <button onClick={disableSup} className="rounded-lg bg-primary/15 px-2 py-1 text-primary">Ativo · desativar</button> : <button onClick={() => { setSupPin(""); setSupErr(false); }} className="rounded-lg bg-secondary px-2 py-1 text-foreground">Ativar</button>}</div></details>
            {cfgErr && <p className="text-xs text-destructive">{cfgErr}</p>}
            <button onClick={save} className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground">{offDuty ? "Salvar" : "Salvar e registrar"}</button>
          </Modal>
        )}

        {supPin !== null && <Modal title="PIN do supervisor" onClose={() => setSupPin(null)}><input autoFocus type="password" inputMode="numeric" maxLength={4} value={supPin} onChange={(e) => { setSupPin(e.target.value.replace(/\D/g, "")); setSupErr(false); }} onKeyDown={(e) => e.key === "Enter" && submitSup()} className="w-full rounded-xl border border-input bg-secondary px-3 py-3 text-center text-2xl tracking-[0.5em] text-foreground outline-none focus:border-primary" />{supErr && <p className="text-center text-xs text-destructive">PIN incorreto</p>}<button onClick={submitSup} className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground">Ativar</button></Modal>}
        {newC && <Modal title="Novo contato" onClose={() => setNewC(null)}>{(["name", "ext"] as const).map((k) => (<label key={k} className="block text-xs text-muted-foreground">{k === "name" ? "Nome" : "Número / Ramal"}<input maxLength={k === "name" ? 60 : 32} value={newC[k]} placeholder={k === "name" ? "Maria" : "2103"} onChange={(e) => setNewC({ ...newC, [k]: k === "ext" ? e.target.value.replace(/[^0-9*#+]/g, "") : e.target.value })} className="mt-1 w-full rounded-xl border border-input bg-secondary px-3 py-2 text-sm text-foreground outline-none focus:border-primary" /></label>))}<label className="flex items-center gap-2 text-sm text-foreground"><input type="checkbox" checked={newC.blf} onChange={(e) => setNewC({ ...newC, blf: e.target.checked })} className="accent-[var(--primary)]" />Inscrição de presença</label><button disabled={!newC.ext} onClick={() => { saveContacts([...contacts, { ...newC, name: newC.name.trim() || newC.ext }]); setNewC(null); }} className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground disabled:opacity-40">Adicionar</button></Modal>}
        {pinOpen && <Modal title="PIN para desativar" onClose={() => setPinOpen(false)}><input autoFocus type="password" inputMode="numeric" maxLength={4} value={pin} onChange={(e) => { setPin(e.target.value.replace(/\D/g, "")); setPinErr(false); }} onKeyDown={(e) => e.key === "Enter" && submitPin()} className="w-full rounded-xl border border-input bg-secondary px-3 py-3 text-center text-2xl tracking-[0.5em] text-foreground outline-none focus:border-primary" />{pinErr && <p className="text-center text-xs text-destructive">PIN incorreto</p>}<button onClick={submitPin} className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground">Confirmar</button></Modal>}
      </main>
    </div>
  );
}

function Toggle({ on, onClick, disabled, icon, label, tone }: { on: boolean; onClick: () => void; disabled?: boolean; icon: React.ReactNode; label: string; tone: "primary" | "destructive" }) {
  const active = tone === "primary" ? "bg-primary/15 text-primary border-primary/40" : "bg-destructive/15 text-destructive border-destructive/40";
  return <button onClick={onClick} disabled={disabled} className={`flex items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs transition disabled:opacity-40 ${on ? active : "border-border text-muted-foreground hover:bg-secondary"}`}>{icon}{label}<span className="text-[9px] font-semibold">{on ? "ON" : "OFF"}</span></button>;
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"><div className="max-h-[90vh] w-full max-w-sm space-y-3 overflow-y-auto rounded-2xl border border-border bg-card p-5"><div className="flex items-center justify-between"><h2 className="font-display text-lg font-semibold text-foreground">{title}</h2><button aria-label="Fechar" onClick={onClose} className="text-muted-foreground hover:text-foreground"><X size={18} /></button></div>{children}</div></div>;
}

function initials(n: string) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?"; }
function OpsPanel({ contacts, pres, presSince, now, filter, setFilter, counts, onCall, onAdd, onRemove, registered }: {
  contacts: Contact[]; pres: Record<string, Presence>; filter: "all" | "alert"; setFilter: (f: "all" | "alert") => void;
  presSince: Record<string, number>; now: number; counts: Record<Presence, number>; onCall: (ext: string) => void; onAdd: () => void; onRemove: (id: string) => void; registered: boolean;
}) {
  const order: Presence[] = ["dnd", "ringing", "busy", "idle", "unknown", "offline"];
  const p = (c: Contact): Presence => c.blf ? pres[c.ext] || "unknown" : "unknown";
  const list = contacts.filter((c) => filter === "all" || ["dnd", "busy", "ringing"].includes(p(c))).sort((a, b) => order.indexOf(p(a)) - order.indexOf(p(b)));
  const dndList = list.filter((c) => p(c) === "dnd");
  const rest = list.filter((c) => p(c) !== "dnd");
  const ticker: [Presence, number, string][] = [["idle", counts.idle, "Livre"], ["busy", counts.busy + counts.ringing, "Ocupado"], ["dnd", counts.dnd, "DND"], ["offline", counts.offline, "Offline"]];
  const card = (c: Contact) => {
    const st = p(c);
    const tone = st === "idle" ? "text-success" : st === "dnd" ? "text-destructive" : st === "busy" ? "text-primary" : st === "ringing" ? "text-warning" : "text-muted-foreground";
    return (
      <li key={c.id} className={`group relative rounded-xl border bg-secondary/40 px-2.5 py-2 transition hover:bg-secondary ${st === "dnd" ? (presSince[c.ext] && now - presSince[c.ext]! > 15 * 60_000 ? "border-destructive animate-pulse" : "border-destructive/70") : "border-border"}`}>
        <button onClick={() => onCall(c.ext)} className="flex w-full items-center gap-2 pr-5 text-left">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent font-display text-[10px] text-foreground">{initials(c.name)}</span>
          <span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium text-foreground">{c.name} <span className="text-muted-foreground">({c.ext})</span></span><span className={`mt-0.5 flex items-center gap-1 text-[10px] ${tone}`}><span className={`h-1.5 w-1.5 shrink-0 rounded-full ${PRES[st].dot}`} />{st === "dnd" ? `DND${presSince[c.ext] ? ` há ${formatDuration(now - presSince[c.ext]!)}` : ""}` : c.blf ? PRES[st].label : "Sem presença"}</span></span>
        </button>
        <button aria-label={`Remover ${c.name}`} onClick={() => onRemove(c.id)} className="absolute right-1.5 top-1.5 rounded-full p-1 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"><Trash2 size={12} /></button>
      </li>
    );
  };
  return (
    <section className="flex max-h-[620px] w-full flex-1 flex-col rounded-3xl border border-border bg-card p-4 shadow-[var(--shadow-phone)] lg:min-h-[580px]">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h2 className="min-w-0 truncate font-display text-sm font-semibold text-foreground">Monitoramento <span className="rounded border border-success/40 bg-success/10 px-1.5 py-0.5 text-[9px] font-normal text-success">Ativo</span></h2>
        <div className="flex shrink-0 gap-1 text-[10px]">
          {(["all", "alert"] as const).map((f) => <button key={f} onClick={() => setFilter(f)} className={`rounded-md px-1.5 py-1 ${filter === f ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-secondary"}`}>{f === "all" ? "Todos" : "Alertas"}</button>)}
          <button onClick={onAdd} aria-label="Adicionar contato" className="flex items-center gap-1 rounded-md px-1.5 py-1 text-primary hover:bg-primary/10"><Plus size={12} />Contato</button>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-secondary/40 px-2.5 py-1.5 text-[10px]">
        {ticker.map(([k, n, l]) => <span key={k} className={`flex items-center gap-1 ${k === "idle" ? "text-success" : k === "offline" ? "text-muted-foreground" : k === "busy" ? "text-primary" : "text-destructive"}`}><span className={`h-1.5 w-1.5 rounded-full ${PRES[k].dot}`} />{l}: {n}</span>)}
      </div>
      {!registered && <p className="mt-2 text-[11px] text-muted-foreground">Registre o ramal para atualizar os status.</p>}
      <div className="mt-3 flex-1 overflow-y-auto pr-1">
        {list.length === 0 && <p className="py-12 text-center text-xs text-muted-foreground">Nenhum contato. Clique em “Contato” para adicionar.</p>}
        {dndList.length > 0 && <ul className="mb-2 grid gap-2 rounded-xl border border-destructive/50 bg-destructive/5 p-1.5 sm:grid-cols-2">{dndList.map(card)}</ul>}
        <ul className="grid gap-2 sm:grid-cols-2">{rest.map(card)}</ul>
      </div>
    </section>
  );
}

function TitleBar({ title }: { title: string }) {
  const btn = "flex h-8 w-10 items-center justify-center text-muted-foreground transition hover:bg-secondary hover:text-foreground";
  return <div data-tauri-drag-region onDoubleClick={() => winAction("maximize")} className="sticky top-0 z-40 flex h-8 shrink-0 select-none items-center justify-between border-b border-border bg-card"><span data-tauri-drag-region className="flex items-center gap-2 pl-3 text-[11px] font-medium text-muted-foreground"><img src="/favicon.png" alt="" className="h-3.5 w-3.5 rounded" data-tauri-drag-region />{title}</span><div className="flex"><button aria-label="Minimizar" onClick={() => winAction("minimize")} className={btn}><Minus size={14} /></button><button aria-label="Maximizar" onClick={() => winAction("maximize")} className={btn}><Square size={11} /></button><button aria-label="Fechar" onClick={() => winAction("close")} className={`${btn} hover:bg-destructive hover:text-destructive-foreground`}><X size={15} /></button></div></div>;
}
