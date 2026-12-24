import { operatorNameError, qualifiesAnsweredCall } from "@/lib/operator-identity";
import { OperatorWindowView, openOperatorWindow, closeOperatorWindow, type OperatorPanelState } from "@/components/operator-window";
import { isQueueServiceTarget, requiresQueuePause, transitionQueueDnd } from "@/lib/queue-dnd";
import { sendWebService } from "@/lib/service-call";
import { withShiftDeadline, createShiftTransfer, claimShiftTransfer, recoverShiftCount, saveShiftCount } from "@/lib/shift-recovery";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { AudioLevelControl } from "@/components/audio-level-control";
import { EmergencyRelease } from "@/components/emergency-release";
import { ResidentDirectory } from "@/components/resident-directory";
import { FeedbackButton } from "@/components/feedback-ui";
import { residentLabel, useResidentContact } from "@/lib/resident-contacts";
import { AttachedDrawer, AttachedDrawerView } from "@/components/attached-drawer";
import { audioLevelFromBytes, smoothAudioLevel, type AudioLevels } from "@/lib/audio-level";
import { makeCallResult, shouldRecordEndedCallResult, shouldSendDialerDtmf, type CallResult } from "@/lib/call-result";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Phone, PhoneOff, PhoneForwarded, LifeBuoy, Delete, Settings, Volume2, Mic, MicOff, Moon, Zap, ShieldCheck, PanelRightClose, PanelRightOpen, LogOut, Power, Plus, Pause, Play, Siren, Bell, Pin, History as HistoryIcon, ArrowDownLeft, ArrowUpRight, Search, X, KeyRound, ExternalLink, PictureInPicture2, Users, AlertTriangle } from "lucide-react";
import { z } from "zod";
import { APP_VERSION, stationDisplayName, parsePresence, settlePresence, DND_REASONS, EMERGENCY_CODE, SPY_LISTEN_CODE, classifyRingKind, formatSipFailure, formatDuration, addHistory, connectHistory, finishHistory, historyNumber, filterHistory, isTrackablePeer, freshCloud, resolveStationPresence, resolveStationSince, cloudLivenessKey, mergeContactsWithCloud, classifyDialKey, isEditableElement, isPhysicalDndReason, isIntervalDndReason, intervalStatus, formatDndReasonStatus, findAwayOperators, buildShiftRanking, sanitizeDialPaste, matchCondoNotice, HISTORY_LIMIT, PIN_MAX_ATTEMPTS, isPinLocked, pinLockRemainingMs, recordPinFailure, resetPinGuard, type HistoryEntry, type PinGuardState, type Presence, type SipFailureInfo } from "@/lib/softphone";
import { publishOperatorPresence, useCloudPresenceMonitor, useCloudPresencePublisher } from "@/lib/cloud-presence";
import { verifyCentralPin, reportAaDisabled, reportSosCall, recordLastContact, useLastContact } from "@/lib/cloud-extras";
import { acknowledgeInteraction, useOperatorInteractions, type OperatorInteraction } from "@/lib/interactions";
import { useTeamNotices, useTeamSettings } from "@/lib/team-board";
import { keyTone, incomingAlert, startTraditionalRing, busyAlert, nudgeAlert, messageAlert, reactionAlert } from "@/lib/sounds";
import { guardMainClose, winAction, isNative, nInvoke, nListen, nEmit, setOnTop, flashWindow, openMonitor, closeMonitor, openCallWindow, closeCallWindow } from "@/lib/native-sip";
import { Modal, TitleBar, OpsPanel, ContactModal, MonitorView, presenceCounts, DEFAULT_SEMAFORO, type Contact, type Semaforo, type MonitorState } from "@/components/softphone-ui";
import { CallResultCard, CallWindowView, LastContactStrip, WebFloatingCall, CALL_LABEL, type CallStatus, type CallWindowAction, type CallWindowState, type UiCall } from "@/components/call-window";
import { CentralPinModal } from "@/components/pin-modal";
import { OperatorAlertBanner } from "@/components/interaction-ui";
import { MuralDrawerPanel, MuralTab, OperatorPanelModal, RankingDrawerPanel, RankingTab } from "@/components/operator-panel";
import { TransferModal } from "@/components/transfer-popover";

type Search = { view?: "monitor" | "call" | "drawer" | "operator"; owner?: "main" | "call" };
export const Route = createFileRoute("/")({
  validateSearch: (s: Record<string, unknown>): Search => (s["view"] === "operator" ? { view: "operator" } : s["view"] === "monitor" ? { view: "monitor" } : s["view"] === "call" ? { view: "call" } : s["view"] === "drawer" ? { view: "drawer", owner: s["owner"] === "call" ? "call" : "main" } : {}),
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
  component: Page,
});

function Page() {
  const { view, owner } = Route.useSearch();
  if (view === "operator") return <OperatorWindowView />;
  if (view === "monitor") return <MonitorView />;
  if (view === "call") return <CallWindowView />;
  if (view === "drawer") return <AttachedDrawerView owner={owner || "main"} />;
  return <Softphone />;
}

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
type RegState = "off" | "connecting" | "registered" | "failed";
const input = "mt-1 w-full rounded-lg border border-input bg-secondary px-3 py-1.5 text-sm text-foreground outline-none focus:border-primary";

function Softphone() {
  const [cfg, setCfg] = useState<Cfg>(EMPTY);
  const [savedCfg, setSavedCfg] = useState<Cfg>(EMPTY);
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
  const [audioLevels, setAudioLevels] = useState<AudioLevels>({ speaker: 0, mic: 0 });
  const gainRef = useRef<GainNode | null>(null);
  const [dnd, setDnd] = useState(false);
  const [autoAnswer, setAutoAnswer] = useState(true);
  const [pin, setPin] = useState("");
  const [pinErrMsg, setPinErrMsg] = useState("");
  const [pinBusy, setPinBusy] = useState(false);
  const [pinGuard, setPinGuard] = useState<PinGuardState>(resetPinGuard);
  const [log, setLog] = useState("");
  const [supervisor, setSupervisor] = useState(false);
  // Keep the verified PIN only in this app session, never in browser storage.
  const [supervisorPin, setSupervisorPin] = useState("");
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [stationOrder, setStationOrder] = useState<string[]>([]);
  const [stationAliases, setStationAliases] = useState<Record<string, string>>({});
  const [pres, setPres] = useState<Record<string, Presence>>({});
  const [newC, setNewC] = useState(false);
  const [pinFor, setPinFor] = useState<null | "aa" | "cfg">(null);
  const [showCentralPin, setShowCentralPin] = useState(false);
  const [onTop, setOnTopState] = useState(false);
  const [singleCallMode, setSingleCallMode] = useState(true);
  const manualPopupOpened = useRef(false);
  const [manualPopupId, setManualPopupId] = useState<string | null>(null);
  const stopRingRef = useRef<() => void>(() => {});
  const [operatorName, setOperatorName] = useState("");
  const [shiftName, setShiftName] = useState("");
  const [shiftErr, setShiftErr] = useState("");
  const [shiftEndedManually, setShiftEndedManually] = useState(false);
  const [endingShift, setEndingShift] = useState(false);
  const [alertVol, setAlertVol] = useState(100);
  const [semaforo, setSemaforo] = useState<Semaforo>(DEFAULT_SEMAFORO);
  const [dndReason, setDndReason] = useState("");
  const queuePending = useRef(false);
  const [askReason, setAskReason] = useState(false);
  const [native, setNative] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [dndSince, setDndSince] = useState<number | null>(null);
  const [offDuty, setOffDuty] = useState<number | null>(null);
  const [presSince, setPresSince] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => Date.now());
  const [dndBusy, setDndBusy] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showDirectory, setShowDirectory] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [alerts, setAlerts] = useState<OperatorInteraction[]>([]);
  const [reaction, setReaction] = useState<OperatorInteraction | null>(null);
  const [callsAnswered, setCallsAnswered] = useState(0);
  const [startingShift, setStartingShift] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [transferCode, setTransferCode] = useState("");
  const [importCode, setImportCode] = useState("");
  const [closeError, setCloseError] = useState("");
  const [operatorFloating, setOperatorFloating] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [closing, setClosing] = useState(false);
  const recoveryToken = useRef<string | null>(null);
  const allowClose = useRef(false);
  const recoveryEnding = useRef(false);
  const closeCancel = useRef<HTMLButtonElement>(null);
  const [showOpPanel, setShowOpPanel] = useState(false);
  const [showTransfer, setShowTransfer] = useState(false);
  const [sosSent, setSosSent] = useState(false);
  const [spyDtmfFlash, setSpyDtmfFlash] = useState(false);
  const [callResult, setCallResult] = useState<CallResult | null>(null);
  const [callFailure, setCallFailure] = useState<{ peer: string; label: string } | null>(null);
  const [confirmAwayReason, setConfirmAwayReason] = useState<string | null>(null);
  const [dismissedNoticeKey, setDismissedNoticeKey] = useState("");
  const [rankHover, setRankHover] = useState(false);
  const [rankPin, setRankPin] = useState(false);
  const [muralHover, setMuralHover] = useState(false);
  const [muralPin, setMuralPin] = useState(false);
  const rankLeaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const muralLeaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const countedCalls = useRef(new Set<string>());
  const countTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const dialInputRef = useRef<HTMLInputElement>(null);
  const lastPasteAtRef = useRef(0);
  const failTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const subsRef = useRef<Record<string, any>>({});
  const uaRef = useRef<any>(null);
  const sessionsRef = useRef<Record<string, any>>({});
  const callsRef = useRef<UiCall[]>([]);
  const cfgRef = useRef<Cfg>(EMPTY);
  const presRef = useRef<Record<string, Presence>>({});
  const selectedIdRef = useRef<string | null>(null);
  const presSinceRef = useRef<Record<string, number>>({});
  const historyRef = useRef<HistoryEntry[]>([]);
  const dndBusyRef = useRef(false);
  const shiftDndClearingRef = useRef(false);
  const dndRejectedIdsRef = useRef<Set<string>>(new Set());
  const audioRef = useRef<HTMLAudioElement>(null);
  const autoRef = useRef(autoAnswer);
  const dndRef = useRef(dnd);
  const regRef = useRef<RegState>(reg);
  const numberRef = useRef(number);
  const volumeRef = useRef(volume);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ownExtRef = useRef("");
  const opNameRef = useRef("");
  const lastAlertedNoticeKeyRef = useRef("");
  autoRef.current = autoAnswer;
  dndRef.current = dnd;
  regRef.current = reg;
  numberRef.current = number;
  volumeRef.current = volume;
  cfgRef.current = cfg;
  selectedIdRef.current = selectedId;

  const selected = calls.find((c) => c.id === selectedId) || null;
  const resident = useResidentContact(selected?.peer || "");
  const callState = selected?.state || "idle";

  function storeCalls(next: UiCall[]) { callsRef.current = next; setCalls(next); }
  function storeHistory(next: HistoryEntry[]) {
    historyRef.current = next;
    setHistory(next);
    localStorage.setItem("callHistory", JSON.stringify(next));
  }
  function upsertCall(id: string, peer: string | undefined, state: CallStatus) {
    const cur = callsRef.current;
    const found = cur.find((c) => c.id === id);
    if (!found && (state === "ringing" || state === "calling")) {
      // Uma chamada nova sempre tem prioridade sobre o resultado da anterior.
      setCallResult(null);
      setCallFailure(null);
      storeHistory(addHistory(historyRef.current, {
        id: crypto.randomUUID(), callId: id, peer: peer || "Desconhecido",
        direction: state === "ringing" ? "incoming" : "outgoing", startedAt: Date.now(), connectedAt: null, endedAt: null,
      }));
    }
    if (found && found.state !== "active" && state === "active") {
      const entry = historyRef.current.find((h) => h.callId === id);
      storeHistory(connectHistory(historyRef.current, id, Date.now()));
      if (entry?.connectedAt === null && entry.direction === "incoming" && isTrackablePeer(entry.peer)) {
        countTimers.current.set(id, setTimeout(() => {
          countTimers.current.delete(id);
          if (callsRef.current.some((c) => c.id === id)) countAnswered(id, Date.now());
        }, 5000));
      }
      void flashWindow(false);
    }
    const next = found
      ? cur.map((c) => c.id === id ? { ...c, peer: peer || c.peer, state } : c)
      : [...cur, { id, peer: peer || "Desconhecido", state, startedAt: Date.now() }];
    storeCalls(next);
  }
  function countAnswered(id: string, at: number) {
    const entry = historyRef.current.find((h) => h.callId === id);
    if (!entry || countedCalls.current.has(id) || !isTrackablePeer(entry.peer) || !qualifiesAnsweredCall(entry.direction, entry.connectedAt, at)) return;
    countedCalls.current.add(id);
    setCallsAnswered((n) => { localStorage.setItem("callsAnswered", String(n + 1)); return n + 1; });
  }
  useEffect(() => () => { countTimers.current.forEach(clearTimeout); }, []);
  function notifyCallFailure(peer: string, fail: SipFailureInfo) {
    setCallFailure({ peer, label: fail.label });
    busyAlert(alertRef.current);
    if (failTimerRef.current) clearTimeout(failTimerRef.current);
    failTimerRef.current = setTimeout(() => setCallFailure(null), 5500);
  }
  function removeCall(id: string, rawFail?: { code?: number | string | null; phrase?: string | null }) {
    const endedAt = Date.now();
    const entry = historyRef.current.find((h) => h.callId === id);
    const existing = callsRef.current.find((c) => c.id === id);
    const fail = rawFail ? formatSipFailure(rawFail.code, rawFail.phrase) : null;
    if (!existing) return;
    countAnswered(id, endedAt);
    clearTimeout(countTimers.current.get(id));
    countTimers.current.delete(id);
    storeHistory(finishHistory(historyRef.current, id, endedAt, fail));
    const peerForResult = entry?.peer || existing.peer;
    const connectedForResult = entry ? entry.connectedAt !== null : existing.state === "active" || existing.state === "held";
    setCallResult(makeCallResult(peerForResult, connectedForResult, fail?.label));
    if (fail && peerForResult) notifyCallFailure(peerForResult, fail);
    if (entry && ownExtRef.current && !fail) {
      const durSec = entry.connectedAt !== null ? Math.max(0, Math.round((endedAt - entry.connectedAt) / 1000)) : 0;
      void recordLastContact({
        peer: entry.peer,
        operatorExt: ownExtRef.current,
        operatorName: opNameRef.current || ownExtRef.current,
        direction: entry.direction,
        durationSec: durSec,
      });
    }
    const next = callsRef.current.filter((c) => c.id !== id);
    storeCalls(next);
    delete sessionsRef.current[id];
    setSelectedId((cur) => cur === id ? (next.find((c) => c.state === "held") || next[0])?.id || null : cur);
    setMuted(false);
    if (!next.some((c) => c.state === "ringing")) void flashWindow(false);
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
      nListen<{ state: RegState; reason?: string }>("sip-reg", (p) => {
        setReg(p.state);
        if (p.reason) setLog(p.reason);
        if (p.state === "registered") void clearAutomaticShiftDnd();
      }),
      nListen<{ id: string; state: string; peer?: string; reason?: number | string; reasonPhrase?: string }>("sip-call", (p) => {
        const id = p.id || "native";
        if (p.state === "incoming") {
          if (dndRef.current) { dndRejectedIdsRef.current.add(id); nInvoke("sip_hangup", { callId: id }); return; }
          upsertCall(id, p.peer, "ringing"); setSelectedId(id);
          if (autoRef.current) incomingAlert(alertRef.current, classifyRingKind(p.peer || ""));
          else setManualPopupId(id);
          void flashWindow(true);
          if (autoRef.current) setTimeout(() => nInvoke("sip_answer", { callId: id }).catch(() => {}), 600);
        } else if (p.state === "calling" || p.state === "ringing") upsertCall(id, p.peer, p.state === "ringing" ? "calling" : "calling");
        else if (p.state === "active") upsertCall(id, p.peer, "active");
        else if (p.state === "held") upsertCall(id, p.peer, "held");
        else if (p.state === "ended") {
          const dndRejected = dndRejectedIdsRef.current.delete(id);
          const wasTracked = callsRef.current.some((c) => c.id === id);
          const rawFail = p.reason !== undefined || p.reasonPhrase !== undefined ? { code: p.reason ?? null, phrase: p.reasonPhrase ?? null } : undefined;
          if (!shouldRecordEndedCallResult({ wasTracked, dndRejected, reason: p.reason ?? null })) return;
          if (!wasTracked && p.peer) {
            const fail = rawFail ? formatSipFailure(rawFail.code, rawFail.phrase) : null;
            setCallResult(makeCallResult(p.peer, false, fail?.label));
            if (fail) notifyCallFailure(p.peer, fail);
          } else {
            removeCall(id, rawFail);
          }
        }
      }),
      nListen<{ ok: boolean; reason?: string }>("sip-transfer", (p) => {
        if (!p.ok && p.reason) setLog(p.reason);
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
    recoveryToken.current = localStorage.getItem("shiftRecoveryToken");
    const savedOff = Number(localStorage.getItem("offDuty")) || null;
    const sessionActive = sessionStorage.getItem("shiftActive") === "1";
    let initialOff: number | null = savedOff;
    let endedManually = !!savedOff;
    const saved = localStorage.getItem("sipcfg");
    let initialName = localStorage.getItem("operatorName") || "";
    if (saved) {
      try {
        const parsed = cfgSchema.safeParse(JSON.parse(saved));
        if (parsed.success) {
          setCfg(parsed.data); setSavedCfg(parsed.data);
          if (!savedOff && (!sessionActive || operatorNameError(initialName) !== null)) {
            initialOff = Date.now();
            endedManually = false;
          } else if (!savedOff) {
            connect(parsed.data);
          }
        } else setShowCfg(true);
      } catch { setShowCfg(true); }
    } else setShowCfg(true);
    setOffDuty(initialOff);
    setShiftEndedManually(endedManually);
    setOperatorName(initialName);
    setShiftName("");
    setDnd(localStorage.getItem("dnd") === "1");
    setDndSince(Number(localStorage.getItem("dndSince")) || null);
    setSupervisor(localStorage.getItem("supervisor") === "1");
    queuePending.current = localStorage.getItem("queuePausePending") === "1";
    setDndReason(localStorage.getItem("dndReason") || "");
    setSingleCallMode(localStorage.getItem("singleCallMode") !== "0");
    const savedAnswered = Number(localStorage.getItem("callsAnswered"));
    if (!initialOff && Number.isFinite(savedAnswered) && savedAnswered > 0) setCallsAnswered(Math.floor(savedAnswered));
    const top = localStorage.getItem("onTop") === "1"; setOnTopState(top); setOnTop(top);
    const av = Number(localStorage.getItem("alertVol")); if (localStorage.getItem("alertVol") !== null && av >= 0 && av <= 100) setAlertVol(av);
    try { setSemaforo({ ...DEFAULT_SEMAFORO, ...JSON.parse(localStorage.getItem("semaforo") || "{}") }); } catch {}
    try { setContacts(JSON.parse(localStorage.getItem("contacts") || "[]")); } catch {}
    try { setStationOrder(JSON.parse(localStorage.getItem("stationOrder") || "[]")); } catch {}
    try { setStationAliases(JSON.parse(localStorage.getItem("stationAliases") || "{}")); } catch {}
    try {
      const g = JSON.parse(localStorage.getItem("pinGuard") || "null");
      if (g && typeof g.attempts === "number" && typeof g.lockedUntil === "number") setPinGuard(g);
    } catch {}
    try {
      const savedHistory = JSON.parse(localStorage.getItem("callHistory") || "[]");
      if (Array.isArray(savedHistory)) { historyRef.current = savedHistory.slice(0, HISTORY_LIMIT); setHistory(historyRef.current); }
    } catch {}
    return () => { uaRef.current?.stop(); if (isNative()) nInvoke("sip_unregister"); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const alertRef = useRef(alertVol); alertRef.current = alertVol;
  useEffect(() => { if (audioRef.current) audioRef.current.volume = volume / 100; }, [volume]);
  useEffect(() => { if (native) nInvoke("sip_audio", { speaker: volume, mic: micVol, muted }); }, [native, volume, micVol, muted]);
  useEffect(() => { if (gainRef.current) gainRef.current.gain.value = micVol / 100; }, [micVol]);

  // Desktop: lê os níveis RMS calculados nos blocos reais de RTP, sem capturar outro microfone.
  useEffect(() => {
    if (!native) return;
    let disposed = false;
    const sample = async () => {
      try {
        const next = await nInvoke<AudioLevels>("sip_audio_levels");
        if (!disposed) setAudioLevels((prev) => ({
          speaker: smoothAudioLevel(prev.speaker, next.speaker),
          mic: smoothAudioLevel(prev.mic, next.mic),
        }));
      } catch { if (!disposed) setAudioLevels({ speaker: 0, mic: 0 }); }
    };
    void sample();
    const timer = window.setInterval(() => { void sample(); }, 100);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [native]);

  // Navegador: analisa as trilhas já usadas pelo WebRTC; não abre uma segunda captura de microfone.
  useEffect(() => {
    if (native || selected?.state !== "active") {
      setAudioLevels({ speaker: 0, mic: 0 });
      return;
    }
    let ctx: AudioContext;
    try { ctx = new AudioContext(); } catch { setAudioLevels({ speaker: 0, mic: 0 }); return; }
    void ctx.resume().catch(() => {});
    const sources: MediaStreamAudioSourceNode[] = [];
    const makeMeter = (stream: MediaStream | null) => {
      if (!stream || stream.getAudioTracks().length === 0) return null;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.25;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
      sources.push(source);
      return { analyser, data: new Uint8Array(analyser.fftSize) };
    };
    const remote = audioRef.current?.srcObject;
    const speakerMeter = makeMeter(remote instanceof MediaStream ? remote : null);
    const senderTrack = sessionsRef.current[selected.id]?.connection?.getSenders?.()
      .find((sender: RTCRtpSender) => sender.track?.kind === "audio")?.track as MediaStreamTrack | undefined;
    const micMeter = makeMeter(senderTrack ? new MediaStream([senderTrack]) : null);
    const sample = () => {
      if (speakerMeter) speakerMeter.analyser.getByteTimeDomainData(speakerMeter.data);
      if (micMeter) micMeter.analyser.getByteTimeDomainData(micMeter.data);
      setAudioLevels((prev) => ({
        speaker: smoothAudioLevel(prev.speaker, speakerMeter ? audioLevelFromBytes(speakerMeter.data) : 0),
        mic: smoothAudioLevel(prev.mic, micMeter ? audioLevelFromBytes(micMeter.data) : 0),
      }));
    };
    sample();
    const timer = window.setInterval(sample, 50);
    return () => {
      window.clearInterval(timer);
      sources.forEach((source) => source.disconnect());
      speakerMeter?.analyser.disconnect();
      micMeter?.analyser.disconnect();
      void ctx.close().catch(() => {});
    };
  }, [native, selected?.id, selected?.state]);

  const ownExt = (savedCfg.login || savedCfg.user).trim();
  const operatorDisplayName = (operatorName || savedCfg.user || savedCfg.login || "").trim();
  ownExtRef.current = ownExt;
  opNameRef.current = operatorDisplayName;
  const activeCallCount = calls.filter((c) => c.state === "active" || c.state === "calling" || c.state === "held").length;
  const ownPresence: Presence = offDuty ? "offline" : dnd ? "dnd"
    : activeCallCount > 0 ? "busy"
    : calls.some((c) => c.state === "ringing") ? "ringing"
    : reg === "registered" ? "idle" : "offline";
  const cloudOk = useCloudPresencePublisher(
    ownExt ? { ext: ownExt, name: operatorDisplayName || ownExt, state: ownPresence, reason: dnd ? dndReason : "", aa: autoAnswer, activeCalls: activeCallCount, callsAnswered: offDuty ? 0 : callsAnswered } : null,
    !!offDuty,
  );
  const cloudMonitor = useCloudPresenceMonitor(!offDuty || supervisor);
  const teamNotices = useTeamNotices(!offDuty || supervisor);
  const { messagingEnabled } = useTeamSettings(!offDuty || supervisor);
  const lastContactPeer = selected?.peer || (number.length >= 3 ? number : "");
  const lastContact = useLastContact(lastContactPeer, selected ? 2 : 3);
  const activeCondoNotice = selected ? matchCondoNotice(selected.peer, teamNotices) : null;
  const condoNoticeKey = selected && activeCondoNotice ? `${selected.id}:${activeCondoNotice.id}` : "";
  useEffect(() => {
    if (!condoNoticeKey || condoNoticeKey === lastAlertedNoticeKeyRef.current) return;
    lastAlertedNoticeKeyRef.current = condoNoticeKey;
    nudgeAlert(alertRef.current);
    void flashWindow(true);
  }, [condoNoticeKey]);
  useEffect(() => {
    const onFocus = () => { void flashWindow(false); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  function handleIncomingInteraction(item: OperatorInteraction) {
    if (item.kind === "reaction") {
      reactionAlert(alertRef.current);
      setReaction(item);
      if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
      reactionTimerRef.current = setTimeout(() => setReaction(null), 8_000);
      void acknowledgeInteraction(item.id);
      return;
    }
    if (item.kind === "clear_dnd") {
      messageAlert(alertRef.current);
      void acknowledgeInteraction(item.id);
      if (dndRef.current) {
        if (regRef.current === "registered") void setDndState(false);
        else setLog("Saída remota do DND aguardando conexão com o Issabel.");
      }
      setAlerts((cur) => [item, ...cur.filter((a) => a.id !== item.id)].slice(0, 5));
      return;
    }
    if (item.kind === "nudge") {
      nudgeAlert(alertRef.current);
      void flashWindow(true);
      try { window.focus(); } catch {}
    } else {
      messageAlert(alertRef.current);
    }
    setAlerts((cur) => [item, ...cur.filter((a) => a.id !== item.id)].slice(0, 5));
  }
  function handleAckAlert(item: OperatorInteraction) {
    setAlerts((cur) => cur.filter((a) => a.id !== item.id));
    if (item.acknowledgedAt === null && item.kind !== "clear_dnd") void acknowledgeInteraction(item.id);
  }
  useOperatorInteractions(ownExt, handleIncomingInteraction);
  useEffect(() => () => {
    if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    if (failTimerRef.current) clearTimeout(failTimerRef.current);
  }, []);

  useEffect(() => {
    if (!native) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void guardMainClose(() => setConfirmClose(true), () => allowClose.current).then((off) => {
      if (disposed) off(); else unlisten = off;
    }).catch(() => setLog("A proteção de fechamento não iniciou. Evite fechar o Softphone durante chamadas."));
    return () => { disposed = true; unlisten?.(); };
  }, [native]);

  useEffect(() => {
    if (native || offDuty !== null) return;
    const onLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault(); event.returnValue = "";
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [native, offDuty]);

  useEffect(() => {
    if (offDuty !== null || !ownExt || !operatorDisplayName) return;
    if (!recoveryToken.current) {
      recoveryToken.current = crypto.randomUUID();
      localStorage.setItem("shiftRecoveryToken", recoveryToken.current);
    }
    const saveCount = () => {
      if (recoveryEnding.current || !recoveryToken.current) return;
      void saveShiftCount(recoveryToken.current, ownExt, operatorDisplayName, callsAnswered)
        .catch((error: unknown) => setLog(String(error)));
    };
    saveCount();
    const timer = window.setInterval(saveCount, 20_000);
    return () => window.clearInterval(timer);
  }, [offDuty, ownExt, operatorDisplayName, callsAnswered]);

  async function confirmMainClose() {
    if (closing || callsRef.current.length > 0 || endingShift || startingShift || dndBusyRef.current) return;
    setClosing(true);
    setCloseError("");
    try {
      if (recoveryToken.current && offDuty === null) {
        await saveShiftCount(recoveryToken.current, ownExt, operatorDisplayName, callsAnswered);
      }
      if (callsRef.current.length > 0) throw new Error("Uma chamada chegou. Termine o atendimento antes de fechar.");
      if (offDuty === null && regRef.current === "registered") {
        const manualDnd = dndRef.current;
        dndRef.current = true;
        await nInvoke("sip_set_dnd", { enabled: true });
        applyDnd(true, manualDnd ? dndReason : "Atendimento");
        if (!manualDnd) localStorage.setItem("shiftDnd", "1");
        await sendDndTransition(true, "", true);
        if (callsRef.current.length > 0) throw new Error("Uma chamada chegou. Termine o atendimento antes de fechar.");
        const stopped = await nInvoke<boolean>("sip_unregister");
        if (!stopped) throw new Error("O Issabel não confirmou a desconexão. Tente fechar novamente.");
        setReg("off"); regRef.current = "off";
        await withShiftDeadline(publishOperatorPresence({ ext: ownExt, name: operatorDisplayName, state: "offline", reason: "", aa: autoRef.current, activeCalls: 0, callsAnswered: 0 }));
      }
      allowClose.current = true;
      await winAction("close");
    } catch (error) {
      allowClose.current = false;
      setLog(String(error));
      setCloseError(String(error));
    } finally { setClosing(false); }
  }

  const showPanel = supervisor && panelOpen && !native;
  function togglePanel() {
    if (native) { openMonitor(onTop); return; }
    const n = !panelOpen; setPanelOpen(n); localStorage.setItem("panelOpen", n ? "1" : "0");
  }
  // Nuvem tem autoridade absoluta sobre plantão/offline; BLF atua apenas em ramais sem Softphone.
  const mergedContacts = mergeContactsWithCloud(contacts, cloudMonitor.items, now);
  useEffect(() => {
    // Ramais descobertos pela nuvem também precisam de inscrição BLF para o fallback do Issabel.
    const wanted = supervisor && reg === "registered"
      ? mergeContactsWithCloud(contacts, cloudMonitor.items, Date.now()).filter((c) => c.blf && c.ext)
      : [];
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
  }, [supervisor, reg, contacts, cloudMonitor.items, cfg.domain]);
  const mergedPres: Record<string, Presence> = {};
  const mergedSince: Record<string, number> = { ...presSince };
  const mergedReasons: Record<string, string> = {};
  const mergedAa: Record<string, boolean> = {};
  const mergedActiveCalls: Record<string, number> = {};
  const mergedCallsAnswered: Record<string, number> = {};
  for (const c of mergedContacts) mergedPres[c.ext] = resolveStationPresence(cloudMonitor.items[c.ext], pres[c.ext], now);
  for (const item of Object.values(cloudMonitor.items)) {
    const online = freshCloud(item, now);
    mergedPres[item.ext] = resolveStationPresence(item, pres[item.ext], now);
    // O cronômetro segue a mesma fonte do status: nuvem só com plantão ativo, senão o horário real do Issabel.
    const since = resolveStationSince(item, pres[item.ext], presSince[item.ext], now);
    if (since == null) delete mergedSince[item.ext]; else mergedSince[item.ext] = since;
    if (online && item.state === "dnd" && item.reason) mergedReasons[item.ext] = item.reason;
    if (online) mergedAa[item.ext] = item.aa;
    if (online && item.activeCalls > 0) mergedActiveCalls[item.ext] = item.activeCalls;
    if (online && item.callsAnswered > 0) mergedCallsAnswered[item.ext] = item.callsAnswered;
  }
  for (const ext of new Set([cfg.user, cfg.login].filter(Boolean))) {
    if (!offDuty) mergedAa[ext] = autoAnswer;
    if (!offDuty && dnd && dndReason) mergedReasons[ext] = dndReason;
    if (!offDuty && callsAnswered > 0) mergedCallsAnswered[ext] = callsAnswered;
  }
  // Janela de monitoramento (desktop): recebe o estado por evento e devolve discagens/contatos.
  const senderName = operatorDisplayName || "Supervisão";
  const spyActive = calls.some((c) => c.state === "active" && historyNumber(c.peer) === SPY_LISTEN_CODE);
  const monRef = useRef<MonitorState>({ contacts: mergedContacts, pres: mergedPres, presSince: mergedSince, dndReasons: mergedReasons, aa: mergedAa, activeCalls: mergedActiveCalls, callsAnswered: mergedCallsAnswered, stationOrder, stationAliases, cloudLive: false, senderExt: ownExt, senderName, registered: false, spyActive: false, semaforo, onTop });
  monRef.current = { authorizedPin: supervisor ? supervisorPin : "", contacts: mergedContacts, pres: mergedPres, presSince: mergedSince, dndReasons: mergedReasons, aa: mergedAa, activeCalls: mergedActiveCalls, callsAnswered: mergedCallsAnswered, stationOrder, stationAliases, cloudLive: cloudMonitor.live, senderExt: ownExt, senderName, registered: reg === "registered", spyActive, semaforo, onTop };
  const dialRef = useRef<(ext: string) => void>(() => {});
  dialRef.current = (ext) => { if (reg === "registered" && calls.length < 4) call(ext); };
  // Republica também quando um heartbeat expira sem novo evento, para o cartão não ficar preso no último estado.
  const cloudLiveness = cloudLivenessKey(cloudMonitor.items, now);
  useEffect(() => { if (native && supervisor) nEmit("monitor-state", monRef.current); }, [native, supervisor, supervisorPin, contacts, stationOrder, stationAliases, pres, presSince, reg, spyActive, semaforo, onTop, cloudMonitor.items, cloudMonitor.live, cloudLiveness, dnd, dndReason, autoAnswer, offDuty, operatorDisplayName, callsAnswered]);

  // Janela flutuante independente de chamadas (quando Modo chamada única está desmarcado).
  const operatorPanelState: OperatorPanelState = { ownExt, ownName: operatorDisplayName || ownExt, cloudItems: cloudMonitor.items, aliases: stationAliases, messagingEnabled, lastContact, activePeer: lastContactPeer, now, canCall: reg === "registered" && calls.length < 4, shiftToken: recoveryToken.current };
  const operatorPanelRef = useRef(operatorPanelState); operatorPanelRef.current = operatorPanelState;
  useEffect(() => {
    if (native && operatorFloating) void nEmit("operator-state", operatorPanelState);
  }, [native, operatorFloating, cloudMonitor.items, stationAliases, messagingEnabled, lastContact, lastContactPeer, now, reg, calls.length, operatorDisplayName]);
  useEffect(() => {
    if (!native) return;
    const offs = [nListen("operator-ready", () => { void nEmit("operator-state", operatorPanelRef.current); }), nListen<{ type: "dial" | "dock"; ext?: string }>("operator-action", (a) => {
      if (a.type === "dock") { setOperatorFloating(false); setShowOpPanel(true); void closeOperatorWindow(); }
      else if (a.ext) dialRef.current(a.ext);
    })];
    return () => { offs.forEach((o) => { void o.then((off) => off()); }); };
  }, [native]);
  const onlineColleagues = buildShiftRanking(cloudMonitor.items, now, stationAliases)
    .filter((c) => c.ext !== ownExt)
    .map((c) => ({ ext: c.ext, name: c.name }));
  const callWinState: CallWindowState = {
    resident,
    result: callResult,
    calls, selectedId, muted, registered: reg === "registered", ownExt, lastContact,
    condoNotice: activeCondoNotice
      ? { id: activeCondoNotice.id, condoId: activeCondoNotice.condoId, message: activeCondoNotice.message, authorName: activeCondoNotice.authorName, createdAt: activeCondoNotice.createdAt }
      : null,
    condoNoticeKey,
    condoNoticeDismissed: !!condoNoticeKey && dismissedNoticeKey === condoNoticeKey,
    notices: teamNotices,
    colleagues: onlineColleagues,
    onTop: true,
  };
  const callWinRef = useRef<CallWindowState>(callWinState);
  callWinRef.current = callWinState;
  const callActionRef = useRef<(a: CallWindowAction) => void>(() => {});
  callActionRef.current = (a) => {
    if (a.type === "answer") void answer(a.id);
    else if (a.type === "hangup") hangup(a.id);
    else if (a.type === "hold") holdCall(a.id);
    else if (a.type === "resume") resumeCall(a.id);
    else if (a.type === "mute") toggleMute();
    else if (a.type === "dtmf") sendCallDigit(a.digit, a.id);
    else if (a.type === "dial") void call(a.target);
    else if (a.type === "dismissResult") { setCallResult(null); setCallFailure(null); }
    else if (a.type === "transfer") void transferCall(a.id, a.target, a.replaceId);
    else if (a.type === "sos") void triggerSos(a.peer);
    else if (a.type === "dismissNotice") setDismissedNoticeKey(a.key);
  };
  const floatingEnabled = !singleCallMode || manualPopupId !== null;
  const ringingIds = calls.filter((c) => c.state === "ringing").map((c) => c.id).join("|");
  useEffect(() => {
    if (!autoAnswer && !dnd && ringingIds) {
      stopRingRef.current = startTraditionalRing(alertVol);
      return () => { stopRingRef.current(); stopRingRef.current = () => {}; };
    }
    return undefined;
  }, [autoAnswer, dnd, ringingIds, alertVol]);
  useEffect(() => {
    if (manualPopupId) manualPopupOpened.current = true;
    if (manualPopupId && !calls.some((c) => c.id === manualPopupId)) setManualPopupId(null);
    if (!callResult && calls.length === 0) manualPopupOpened.current = false;
  }, [manualPopupId, calls, callResult]);
  useEffect(() => {
    if (!native) return;
    if ((floatingEnabled || manualPopupOpened.current) && (calls.length > 0 || ((!singleCallMode || manualPopupOpened.current) && callResult !== null))) {
      void openCallWindow(true);
    }
    else void closeCallWindow();
  }, [native, floatingEnabled, singleCallMode, calls.length, callResult]);
  useEffect(() => {
    if (native && reg === "registered") void nInvoke("sip_set_dnd", { enabled: dnd }).catch(() => {});
  }, [native, reg, dnd]);
  useEffect(() => {
    if (native && (floatingEnabled || manualPopupOpened.current) && (calls.length > 0 || callResult !== null)) void nEmit("call-state", callWinRef.current);
  }, [native, floatingEnabled, calls, callResult, selectedId, muted, reg, lastContact, resident, activeCondoNotice, dismissedNoticeKey, teamNotices, cloudMonitor.items]);
  useEffect(() => {
    if (!isNative()) return;
    const offs = [
      nListen("monitor-ready", () => nEmit("monitor-state", monRef.current)),
      nListen<string>("monitor-dial", (ext) => dialRef.current(ext)),
      nListen<string>("monitor-dtmf", (digit) => { sendDigitRef.current(digit); }),
      nListen<Contact[]>("monitor-contacts", (l) => saveContacts(l)),
      nListen<string[]>("monitor-order", (ord) => saveStationOrder(ord)),
      nListen<{ ext: string; alias: string }>("monitor-rename", ({ ext, alias }) => saveStationAlias(ext, alias)),
      nListen("call-ready", () => nEmit("call-state", callWinRef.current)),
      nListen<CallWindowAction>("call-action", (a) => callActionRef.current(a)),
    ];
    return () => { offs.forEach((o) => o.then((f) => f())); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function stopWebRegistration(ua: any): Promise<boolean> {
    if (regRef.current !== "registered") { ua.stop(); return true; }
    const confirmed = await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => { if (!settled) { settled = true; window.clearTimeout(timer); resolve(ok); } };
      const timer = window.setTimeout(() => finish(false), 2500);
      ua.once("unregistered", () => finish(true));
      try { ua.unregister({ all: true }); } catch { finish(false); }
    });
    ua.stop();
    return confirmed;
  }

  async function sendService(code: string) {
    if (isNative()) await nInvoke("sip_service", { code });
    else if (uaRef.current) await sendWebService(uaRef.current, cfgRef.current.domain, code, () => volume);
    else throw new Error("Ramal desconectado");
  }
  async function clearAutomaticShiftDnd() {
    if (shiftDndClearingRef.current || dndBusyRef.current) return;
    const automatic = localStorage.getItem("shiftDnd") === "1";
    if (!automatic && dndRef.current) return; // Preserva DND manual ao recuperar o plantão.
    localStorage.setItem("shiftDnd", "1");
    shiftDndClearingRef.current = true;
    dndBusyRef.current = true; setDndBusy(true);
    dndRef.current = true;
    if (isNative()) await nInvoke("sip_set_dnd", { enabled: true }).catch(() => {});
    try {
      await sendDndTransition(false);
      localStorage.removeItem("shiftDnd");
      applyDnd(false);
    } catch (error) {
      applyDnd(true, "Atendimento");
      setLog(String(error));
    } finally {
      shiftDndClearingRef.current = false;
      dndBusyRef.current = false; setDndBusy(false);
    }
  }

  async function connect(c: Cfg) {
    uaRef.current?.stop();
    setLog("");
    if (!c.domain || !c.login) return;
    if (isNative()) {
      setReg("connecting");
      try {
        await nInvoke("sip_register", { server: c.domain, user: c.user, login: c.login, password: c.password });
        await nInvoke("sip_set_dnd", { enabled: dndRef.current }).catch(() => {});
      }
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
      ua.on("registered", () => { setReg("registered"); void clearAutomaticShiftDnd(); });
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
          const incomingPeer = s.remote_identity?.uri?.user || "Desconhecido";
          upsertCall(id, incomingPeer, "ringing"); setSelectedId(id);
          if (autoRef.current) incomingAlert(alertRef.current, classifyRingKind(incomingPeer));
          else setManualPopupId(id);
          void flashWindow(true);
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
    s.on("ended", () => removeCall(id));
    s.on("failed", (e: any) => {
      const code = e?.message?.status_code ?? null;
      const phrase = e?.message?.reason_phrase || e?.cause || null;
      removeCall(id, { code, phrase });
    });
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
    stopRingRef.current();
    if (native) { nInvoke("sip_answer", { callId: id }).catch((e) => setLog(String(e))); return; }
    const s = sessionsRef.current[id]; if (!s) return;
    try { s.answer({ mediaStream: await micStream() }); } catch { s.answer({ mediaConstraints: { audio: true, video: false } }); }
  }
  async function call(target = number) {
    target = target.trim();
    if (isQueueServiceTarget(target)) { setNumber(""); setLog("Use os controles de pausa do Softphone."); return; }
    if (!target || target.length > 32 || callsRef.current.length >= 4 || reg !== "registered") return;
    setCallFailure(null);
    setCallResult(null);
    if (native) {
      try { const id = await nInvoke<string>("sip_call", { target }); setSelectedId(id); setNumber(""); setDialing(false); }
      catch (e) { setLog(String(e)); setCallResult(makeCallResult(target, false, "Não foi possível iniciar a chamada")); }
      return;
    }
    if (!uaRef.current) return;
    const id = crypto.randomUUID();
    const active = callsRef.current.find((c) => c.state === "active");
    if (active) sessionsRef.current[active.id]?.hold();
    upsertCall(id, target, "calling"); setSelectedId(id);
    const ms = await micStream().catch(() => undefined);
    try {
      const s = uaRef.current.call(`sip:${target}@${cfg.domain}`, ms ? { mediaStream: ms } : { mediaConstraints: { audio: true, video: false } });
      bind(s, id); setNumber(""); setDialing(false);
    } catch (error) {
      setLog(String(error));
      removeCall(id, { phrase: "Não foi possível iniciar a chamada" });
    }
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
    stopRingRef.current();
    if (native) { nInvoke("sip_hangup", { callId: id }); return; }
    sessionsRef.current[id]?.terminate();
  }
  async function transferCall(callId: string, target: string, replaceCallId?: string) {
    const cleanTarget = target.trim();
    if (isQueueServiceTarget(cleanTarget)) { setLog("Use os controles de pausa do Softphone."); return; }
    if (!callId || !cleanTarget || reg !== "registered") return;
    setLog("");
    if (native) {
      try {
        await nInvoke("sip_transfer", { callId, target: cleanTarget, replaceCallId: replaceCallId ?? null });
      } catch (e) {
        setLog(String(e));
      }
      return;
    }
    const s = sessionsRef.current[callId];
    if (!s || typeof s.refer !== "function") {
      setLog("Transferência indisponível nesta sessão.");
      return;
    }
    try {
      const repSession = replaceCallId ? sessionsRef.current[replaceCallId] : undefined;
      s.refer(`sip:${cleanTarget}@${cfg.domain}`, repSession ? { replaces: repSession } : undefined);
    } catch (e) {
      setLog(String(e));
    }
  }
  async function triggerSos(peer: string) {
    if (!ownExtRef.current) return;
    setSosSent(true);
    const ok = await reportSosCall(ownExtRef.current, opNameRef.current || ownExtRef.current, peer);
    if (!ok) setLog("Falha ao enviar pedido de apoio. Verifique a conexão.");
    window.setTimeout(() => setSosSent(false), 5000);
  }
  function toggleMute() {
    if (native) { setMuted(!muted); return; }
    const s = selectedId ? sessionsRef.current[selectedId] : null; if (!s) return;
    muted ? s.unmute() : s.mute(); setMuted(!muted);
  }
  function sendCallDigit(digit: string, callId?: string): boolean {
    if (!/^[0-9*#]$/.test(digit)) return false;
    const active = (callId ? callsRef.current.find((c) => c.id === callId && c.state === "active") : undefined)
      ?? callsRef.current.find((c) => c.id === selectedIdRef.current && c.state === "active")
      ?? callsRef.current.find((c) => c.state === "active" && historyNumber(c.peer) === SPY_LISTEN_CODE)
      ?? callsRef.current.find((c) => c.state === "active");
    if (!active) return false;
    if (native) void nInvoke("sip_dtmf", { digit, callId: active.id }).catch((e) => setLog(String(e)));
    else sessionsRef.current[active.id]?.sendDTMF(digit);
    return true;
  }
  const sendDigitRef = useRef(sendCallDigit);
  sendDigitRef.current = sendCallDigit;
  function press(k: string) {
    keyTone(k, volume);
    if (!shouldSendDialerDtmf(singleCallMode, dialing, spyActive, k) || !sendCallDigit(k)) setNumber((n) => (n + k).slice(0, 32));
  }

  const modalOpen = confirmEnd || confirmClose || showCfg || showHistory || showDirectory || showCentralPin || showOpPanel || showTransfer || newC || pinFor !== null || askReason;
  const callFnRef = useRef(call);
  callFnRef.current = call;
  useEffect(() => {
    if (modalOpen || offDuty !== null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableElement(e.target)) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "v") {
        dialInputRef.current?.focus();
        const before = lastPasteAtRef.current;
        window.setTimeout(() => {
          if (lastPasteAtRef.current !== before) return;
          if (!navigator.clipboard?.readText) return;
          void navigator.clipboard.readText().then((txt) => {
            const clean = sanitizeDialPaste(txt);
            if (clean) setNumber(clean);
          }).catch(() => {});
        }, 50);
        return;
      }
      const cmd = classifyDialKey(e.key, { ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey });
      if (!cmd) return;
      if (cmd.action === "digit") {
        e.preventDefault();
        if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
        keyTone(cmd.value, volumeRef.current);
        if (!shouldSendDialerDtmf(singleCallMode, dialing, spyActive, cmd.value) || !sendDigitRef.current(cmd.value)) setNumber((n) => (n + cmd.value).slice(0, 32));
      } else if (cmd.action === "backspace") {
        if (!numberRef.current) return;
        e.preventDefault();
        setNumber((n) => n.slice(0, -1));
      } else if (cmd.action === "clear") {
        if (!numberRef.current) return;
        e.preventDefault();
        setNumber("");
      } else if (cmd.action === "call") {
        if (!numberRef.current.trim()) return;
        e.preventDefault();
        void callFnRef.current(numberRef.current);
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      if (isEditableElement(e.target)) return;
      const raw = e.clipboardData?.getData("text/plain") || e.clipboardData?.getData("text") || "";
      const clean = sanitizeDialPaste(raw);
      if (!clean) return;
      e.preventDefault();
      lastPasteAtRef.current = Date.now();
      setNumber(clean);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
    };
  }, [modalOpen, offDuty, singleCallMode, dialing, spyActive]);
  function applyDnd(next: boolean, reason = "") {
    dndRef.current = next;
    setDnd(next); localStorage.setItem("dnd", next ? "1" : "0");
    if (isNative()) void nInvoke("sip_set_dnd", { enabled: next }).catch(() => {});
    setDndReason(reason); if (reason) localStorage.setItem("dndReason", reason); else localStorage.removeItem("dndReason");
    const since = next ? Date.now() : null;
    setDndSince(since);
    if (since) localStorage.setItem("dndSince", String(since)); else localStorage.removeItem("dndSince");
    for (const ext of new Set([cfg.user, cfg.login].filter(Boolean))) {
      const at = Date.now();
      presSinceRef.current = { ...presSinceRef.current, [ext]: at };
      presRef.current = { ...presRef.current, [ext]: next ? "dnd" : "idle" };
      setPresSince(presSinceRef.current);
      setPres(presRef.current);
    }
  }
  function toggleDnd() {
    if (dndBusyRef.current || reg !== "registered") return;
    if (!dnd) { setConfirmAwayReason(null); setAskReason(true); return; }
    setDndState(false);
  }
  async function sendDndTransition(next: boolean, reason = "", forceQueue = false) {
    const required = next ? forceQueue || requiresQueuePause(reason) : queuePending.current;
    // Guarda inclusive uma tentativa parcial; somente retorno confirmado limpa.
    if (next && required) {
      queuePending.current = true;
      localStorage.setItem("queuePausePending", "1");
    }
    await transitionQueueDnd(next, sendService, required);
    if (!next) {
      queuePending.current = false;
      localStorage.removeItem("queuePausePending");
    }
  }
  async function setDndState(next: boolean, reason = "") {
    if (dndBusyRef.current || regRef.current !== "registered") return;
    dndBusyRef.current = true; setDndBusy(true);
    setAskReason(false); setConfirmAwayReason(null); setLog("");
    // Bloqueio local antes da rede: uma falha parcial nunca deixa o ramal verde.
    if (next) { dndRef.current = true; applyDnd(true, reason); }
    try {
      await sendDndTransition(next, next ? reason : dndReason);
      applyDnd(next, reason);
      if (!next) localStorage.removeItem("shiftDnd");
    } catch (error) { setLog(String(error)); }
    finally { dndBusyRef.current = false; setDndBusy(false); }
  }
  async function endShift(transfer = false) {
    setConfirmEnd(false);
    if (callsRef.current.length > 0 || endingShift || dndBusyRef.current) return;
    setEndingShift(true);
    recoveryEnding.current = true;
    if (recoveryToken.current) {
      try {
        if (transfer) {
          await saveShiftCount(recoveryToken.current, ownExt, operatorDisplayName, callsAnswered);
          setTransferCode(await createShiftTransfer(recoveryToken.current));
        }
        await saveShiftCount(recoveryToken.current, ownExt, operatorDisplayName, callsAnswered, true);
      }
      catch (error) { setLog(String(error)); recoveryEnding.current = false; setEndingShift(false); return; }
      recoveryToken.current = null;
      localStorage.removeItem("shiftRecoveryToken");
    }
    setLog("");
    setShiftErr("");
    const hadDnd = dndRef.current;
    // A estação para de aceitar convites antes de aguardar qualquer resposta da rede.
    dndRef.current = true;
    let dndConfirmed = hadDnd;
    let unregisterConfirmed = true;
    if (isNative()) {
      await nInvoke("sip_set_dnd", { enabled: true }).catch(() => {});
      if (regRef.current === "registered") {
        try {
          await sendDndTransition(true, "", true);
          dndConfirmed = true;
        } catch { dndConfirmed = false; }
      }
      try { unregisterConfirmed = await nInvoke<boolean>("sip_unregister"); }
      catch { unregisterConfirmed = false; }
    } else {
      const ua = uaRef.current;
      if (ua) {
        if (regRef.current === "registered") {
          try { await sendDndTransition(true, "", true); dndConfirmed = true; }
          catch { dndConfirmed = false; }
        }
        unregisterConfirmed = await stopWebRegistration(ua);
        uaRef.current = null;
      }
    }
    dndRef.current = hadDnd;
    if (!hadDnd) {
      localStorage.setItem("shiftDnd", "1");
    }
    setReg("off");
    regRef.current = "off";
    const offline = Object.fromEntries(contacts.map((c) => [c.ext, "offline" as Presence]));
    if (cfg.login) offline[cfg.login] = "offline";
    presRef.current = offline;
    setPres(offline);
    sessionStorage.removeItem("shiftActive");
    setShiftEndedManually(true);
    const t = Date.now(); setOffDuty(t); localStorage.setItem("offDuty", String(t));
    setShiftName("");
    setShiftErr(!dndConfirmed || !unregisterConfirmed
      ? "Plantão encerrado no aplicativo, mas o Issabel não confirmou toda a saída. Verifique o ramal antes de deixar a estação."
      : "");
    setCallsAnswered(0);
    localStorage.setItem("callsAnswered", "0");
    if (ownExt) {
      void publishOperatorPresence({ ext: ownExt, name: operatorDisplayName || ownExt, state: "offline", reason: "", aa: autoRef.current, activeCalls: 0, callsAnswered: 0 });
    }
    setEndingShift(false);
  }
  async function startShift() {
    if (startingShift) return;
    const chosen = shiftName.trim();
    const nameError = operatorNameError(chosen);
    if (nameError) { setShiftErr(nameError); return; }
    setShiftErr("");
    setStartingShift(true);
    let recovered: number | null = null;
    const ext = (cfg.user || cfg.login).trim();
    let token = recoveryToken.current;
    try {
      if (importCode.trim()) {
        token = crypto.randomUUID();
        recovered = await claimShiftTransfer(importCode.trim(), chosen, ext, token);
      } else if (token) recovered = await recoverShiftCount(token, ext, chosen);
      else if (!localStorage.getItem("offDuty") && !localStorage.getItem("shiftRecoveryMigrated")
        && chosen.toLocaleLowerCase() === (localStorage.getItem("operatorName") || "").trim().toLocaleLowerCase()) {
        // Primeira atualização: importar o contador legado, sem prometer recuperar chamada ativa.
        const legacyCount = Number(localStorage.getItem("callsAnswered"));
        if (Number.isInteger(legacyCount) && legacyCount >= 0 && legacyCount <= 10000) recovered = legacyCount;
      }
      if (recovered === null) token = crypto.randomUUID();
      await saveShiftCount(token!, ext, chosen, recovered ?? 0);
      recoveryToken.current = token;
      localStorage.setItem("shiftRecoveryToken", token!);
      recoveryEnding.current = false;
      localStorage.setItem("shiftRecoveryMigrated", "1");
    } catch (error) { setShiftErr(String(error)); setStartingShift(false); return; }
    setStartingShift(false);
    setImportCode(""); setTransferCode("");
    setOperatorName(chosen); localStorage.setItem("operatorName", chosen);
    sessionStorage.setItem("shiftActive", "1");
    setCallsAnswered(recovered ?? 0);
    localStorage.setItem("callsAnswered", String(recovered ?? 0));
    setOffDuty(null); localStorage.removeItem("offDuty");
    setShiftEndedManually(false);
    presRef.current = Object.fromEntries(contacts.map((c) => [c.ext, "unknown" as Presence]));
    setPres(presRef.current);
    connect(cfg);
  }
  function toggleAuto() { if (autoAnswer) { setPin(""); setPinErrMsg(""); setPinFor("aa"); } else setAutoAnswer(true); }
  function openCfg() { setPin(""); setPinErrMsg(""); setPinFor("cfg"); }
  function updatePinGuard(next: PinGuardState) { setPinGuard(next); localStorage.setItem("pinGuard", JSON.stringify(next)); }
  async function submitPin() {
    if (pinBusy) return;
    const ts = Date.now();
    if (isPinLocked(pinGuard, ts)) return;
    if (!pin.trim()) { setPinErrMsg("Informe o PIN"); return; }
    setPinBusy(true);
    setPinErrMsg("");
    const res = await verifyCentralPin(pin);
    setPinBusy(false);
    if (!res.ok) {
      const next = recordPinFailure(pinGuard, Date.now());
      updatePinGuard(next);
      const left = Math.max(0, PIN_MAX_ATTEMPTS - next.attempts);
      setPinErrMsg(left > 0 ? `PIN incorreto · ${left} tentativa(s) restante(s)` : "Bloqueado por 5 minutos após 3 erros");
      return;
    }
    updatePinGuard(resetPinGuard());
    if (pinFor === "aa") {
      setAutoAnswer(false);
      if (ownExt) void reportAaDisabled(ownExt, operatorDisplayName || ownExt);
    } else { setSupervisorPin(res.offlineFallback ? "" : pin); setShowCfg(true); }
    setPinFor(null);
  }
  function saveContacts(list: Contact[]) { setContacts(list); localStorage.setItem("contacts", JSON.stringify(list)); }
  function saveStationOrder(next: string[]) { setStationOrder(next); localStorage.setItem("stationOrder", JSON.stringify(next)); }
  function saveStationAlias(ext: string, alias: string) {
    setStationAliases((cur) => {
      const next = { ...cur };
      if (alias) next[ext] = alias; else delete next[ext];
      localStorage.setItem("stationAliases", JSON.stringify(next));
      return next;
    });
  }
  function setSup(on: boolean) { setSupervisor(on); localStorage.setItem("supervisor", on ? "1" : "0"); if (!on) { setSupervisorPin(""); closeMonitor(); } }
  function changeOnTop(on: boolean) { setOnTopState(on); localStorage.setItem("onTop", on ? "1" : "0"); setOnTop(on); nEmit("monitor-state", { ...monRef.current, onTop: on }); }
  function changeSingleCallMode(on: boolean) { setSingleCallMode(on); localStorage.setItem("singleCallMode", on ? "1" : "0"); }
  function changeSemaforo(next: Semaforo) { setSemaforo(next); localStorage.setItem("semaforo", JSON.stringify(next)); }
  function save() {
    const checked = cfgSchema.safeParse(cfg);
    if (!checked.success) { setCfgErr(checked.error.issues[0]?.message || "Revise os dados"); return; }
    localStorage.setItem("alertVol", String(alertVol));
    const next = checked.data;
    setCfg(next); setSavedCfg(next); localStorage.setItem("sipcfg", JSON.stringify(next));
    setCfgErr(""); setShowCfg(false);
    if (!offDuty && operatorNameError(operatorName) === null) {
      sessionStorage.setItem("shiftActive", "1"); connect(next);
    } else if (!offDuty) { setOffDuty(Date.now()); setShiftEndedManually(false); }
  }

  const statusTxt = { off: "Desconectado", connecting: "Conectando…", registered: "Registrado", failed: "Falha" }[reg];
  const counts = presenceCounts(mergedContacts, mergedPres);
  const dot = { off: "bg-muted-foreground", connecting: "bg-warning", registered: "bg-success", failed: "bg-destructive" }[reg];

  const busyCall = calls.length > 0;
  const showInlineCall = busyCall && singleCallMode;
  const filteredHistory = filterHistory(history, historyQuery);
  const pinLockMs = pinLockRemainingMs(pinGuard, now);
  const awayOthers = findAwayOperators(cloudMonitor.items, now, ownExt);
  const ownPhysicalDnd = dnd && isPhysicalDndReason(dndReason);
  const ownIntervalDnd = dnd && isIntervalDndReason(dndReason);
  const ownIntervalExceeded = ownIntervalDnd && !!dndSince && intervalStatus(dndSince, now).exceeded;
  const isSelectedSpy = !!selected && historyNumber(selected.peer) === SPY_LISTEN_CODE;
  const hasCondoAlert = !!activeCondoNotice && dismissedNoticeKey !== condoNoticeKey;
  const muralAutoOpen = hasCondoAlert && singleCallMode;
  const rankingOpen = !offDuty && !muralAutoOpen && (rankHover || rankPin);
  const muralOpen = !offDuty && (muralAutoOpen || muralHover || muralPin);

  useEffect(() => {
    if (!offDuty) return;
    setRankHover(false);
    setRankPin(false);
    setMuralHover(false);
    setMuralPin(false);
  }, [offDuty]);
  useEffect(() => () => {
    if (rankLeaveRef.current) clearTimeout(rankLeaveRef.current);
    if (muralLeaveRef.current) clearTimeout(muralLeaveRef.current);

  }, [native]);


  const enterRank = () => { setMuralHover(false); setMuralPin(false); if (rankLeaveRef.current) clearTimeout(rankLeaveRef.current); setRankHover(true); };
  const leaveRank = () => { if (rankLeaveRef.current) clearTimeout(rankLeaveRef.current); rankLeaveRef.current = setTimeout(() => setRankHover(false), native ? 650 : 160); };
  const toggleRank = () => { setMuralHover(false); setMuralPin(false); if (rankPin) { setRankPin(false); setRankHover(false); } else setRankPin(true); };
  const closeRank = () => { setRankPin(false); setRankHover(false); };

  const enterMural = () => { setRankHover(false); setRankPin(false); if (muralLeaveRef.current) clearTimeout(muralLeaveRef.current); setMuralHover(true); };
  const leaveMural = () => { if (muralLeaveRef.current) clearTimeout(muralLeaveRef.current); muralLeaveRef.current = setTimeout(() => setMuralHover(false), native ? 650 : 160); };
  const dismissCondoNotice = () => {
    if (condoNoticeKey) setDismissedNoticeKey(condoNoticeKey);
    setMuralPin(false);
    setMuralHover(false);
  };
  const toggleMural = () => { setRankHover(false); setRankPin(false);
    if (muralOpen && muralAutoOpen) dismissCondoNotice();
    else if (muralPin) { setMuralPin(false); setMuralHover(false); }
    else setMuralPin(true);
  };
  const closeMural = () => {
    if (muralAutoOpen) dismissCondoNotice();
    else { setMuralPin(false); setMuralHover(false); }
  };

  const iconBtn = "flex h-8 min-w-0 flex-1 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-30";
  return (
    <div className={`flex flex-col bg-background ${native ? "h-screen overflow-hidden" : "min-h-screen"}`}>
      {native && <TitleBar title={`Softphone${operatorDisplayName ? ` · ${operatorDisplayName}` : ""}`} maximize={false} onClose={() => setConfirmClose(true)} />}
      <main className={`flex min-h-0 flex-1 justify-center ${native ? "overflow-hidden" : "items-center p-4"}`}>
        <audio ref={audioRef} autoPlay />
        <div className={`flex w-full ${native ? "h-full" : `gap-3 ${showPanel ? "max-w-[760px]" : "max-w-[290px]"}`}`}>
          <div className={`relative flex min-h-0 ${native ? "h-full w-full min-w-0" : "w-full max-w-[290px] shrink-0"}`}>
            <div className={`phone-shell relative flex min-h-0 w-full flex-col overflow-hidden bg-card bg-[radial-gradient(120%_50%_at_50%_0%,color-mix(in_oklch,var(--primary)_10%,transparent),transparent)] p-2.5 ${native ? "h-full" : "h-[min(600px,calc(100dvh-2rem))] rounded-3xl border border-border/50 shadow-[var(--shadow-phone)]"}`}>
            <header aria-label="Funções do telefone" className="flex shrink-0 items-center gap-1 rounded-xl border border-border/40 bg-secondary/30 px-1">
              <button
                aria-label={singleCallMode ? "Ativar janela flutuante" : "Ativar modo chamada única"}
                title={singleCallMode ? "Modo chamada única (clique para janela flutuante)" : "Janela flutuante ativa (clique para chamada única)"}
                onClick={() => changeSingleCallMode(!singleCallMode)}
                className={`${iconBtn} ${!singleCallMode ? "bg-primary/15 text-primary" : ""}`}
              >
                <PictureInPicture2 size={14} />
              </button>
              <button
                aria-label="Painel do operador"
                title="Painel do operador: último atendimento e recados"
                onClick={() => { setShowOpPanel(true); if (native && operatorFloating) void openOperatorWindow(); }}
                className={`relative ${iconBtn}`}
              >
                <Users size={14} />
              </button>
              <button aria-label="Histórico" title="Histórico e rediscagem" onClick={() => setShowHistory(true)} className={iconBtn}><HistoryIcon size={14} /></button>
              {supervisor && (
                <button aria-label="Monitoramento" title={native ? "Abrir janela de monitoramento" : panelOpen ? "Recolher operadores" : "Mostrar operadores"} onClick={togglePanel} className={`relative ${iconBtn}`}>
                  {showPanel ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
                  {!showPanel && counts.dnd > 0 && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-away" />}
                </button>
              )}
              <button aria-label="Encerrar plantão" title={endingShift ? "Encerrando e desregistrando…" : "Encerrar plantão"} onClick={() => setConfirmEnd(true)} disabled={busyCall || endingShift || dndBusy || startingShift} className={`${iconBtn} hover:text-destructive disabled:opacity-40`}><LogOut size={14} className={endingShift ? "animate-pulse" : ""} /></button>
              <button aria-label="Configurações" title="Configurações (PIN)" onClick={openCfg} className={iconBtn}><Settings size={14} /></button>
            </header>

            {awayOthers.length > 0 && (
              <div className="phone-room-bar mt-1 flex shrink-0 items-center gap-1 rounded-lg border border-away/60 bg-away/15 px-2 py-0.5 text-[10px] font-medium text-away">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-away" />
                <span className="truncate tabular-nums">
                  Fora da sala: <b>{stationDisplayName(stationAliases[awayOthers[0]!.ext] || "", awayOthers[0]!.name, awayOthers[0]!.ext)}</b> · {awayOthers[0]!.reason} ({formatDuration(now - awayOthers[0]!.since)})
                </span>
              </div>
            )}

            <OperatorAlertBanner alerts={alerts} reaction={reaction} onAck={handleAckAlert} onDismissReaction={() => setReaction(null)} />

            {dnd ? (
              <div className="mt-1.5 grid shrink-0 grid-cols-[1fr_auto] gap-1.5">
                <div role="alert" className={`flex min-w-0 items-center justify-between gap-1.5 rounded-lg border px-2 py-1 ${ownPhysicalDnd ? "border-away/70 bg-away/15 text-away" : ownIntervalDnd ? "border-interval/70 bg-interval/15 text-interval" : "border-desk/70 bg-desk/15 text-desk"} ${ownIntervalExceeded ? "animate-pulse" : ""}`}>
                  <span className="flex min-w-0 items-center gap-1 text-[10px] font-semibold"><span className="truncate">{dndReason ? formatDndReasonStatus(dndReason, dndSince, now) : "DND"}</span>{!ownIntervalDnd && <span className="shrink-0 font-display tabular-nums">· {dndSince ? formatDuration(now - dndSince) : "--:--"}</span>}</span>
                  <button onClick={toggleDnd} disabled={dndBusy} className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold disabled:opacity-40 ${ownPhysicalDnd ? "bg-away text-away-foreground" : ownIntervalDnd ? "bg-interval text-interval-foreground" : "bg-desk text-desk-foreground"}`}>{dndBusy ? "…" : "Sair"}</button>
                </div>
                <button onClick={toggleAuto} title="Atendimento automático" className={`flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold transition ${autoAnswer ? "border-primary/40 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:bg-secondary"}`}>
                  <Zap size={11} />AA {autoAnswer ? "ON" : "OFF"}
                </button>
              </div>
            ) : (
              <div className="mt-1.5 grid shrink-0 grid-cols-2 gap-1.5">
                <Toggle on={dnd} onClick={toggleDnd} disabled={dndBusy || reg !== "registered"} icon={<Moon size={13} />} label={dndBusy ? "Enviando…" : "DND"} tone="destructive" />
                <Toggle on={autoAnswer} onClick={toggleAuto} icon={<Zap size={13} />} label="Atend. auto" tone="primary" />
              </div>
            )}

            {busyCall && !singleCallMode && (
              <div className="mt-1.5 flex shrink-0 items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/10 px-2 py-1 text-[10px] text-primary">
                <span className="truncate font-medium">{calls.length} chamada(s) na janela flutuante</span>
                {native && <button onClick={() => void openCallWindow(true)} className="flex shrink-0 items-center gap-0.5 rounded bg-primary/20 px-1.5 py-0.5 font-semibold hover:bg-primary/30"><ExternalLink size={10} />Abrir</button>}
              </div>
            )}

            {showInlineCall && calls.length > 1 && (
              <div className="mt-1.5 flex shrink-0 gap-1 rounded-xl bg-background/60 p-1" aria-label="Linhas">
                {calls.map((c, n) => (
                  <button key={c.id} onClick={() => resumeCall(c.id)} className={`flex min-w-0 flex-1 flex-col rounded-lg px-1.5 py-1 text-left transition ${c.id === selectedId && !dialing ? "bg-card text-foreground shadow ring-1 ring-primary/40" : "text-muted-foreground hover:bg-card/60"}`} title={c.state === "held" ? `Retomar ${c.peer}` : c.peer}>
                    <span className="flex items-center gap-1 text-[8px] uppercase tracking-wider">
                      {c.state === "held" ? <Pause size={8} className="text-warning" /> : <span className={`h-1.5 w-1.5 rounded-full ${c.state === "active" ? "bg-success" : "bg-warning animate-pulse"}`} />}
                      Linha {n + 1}
                    </span>
                    <span className="truncate font-display text-[11px]">{c.peer}</span>
                  </button>
                ))}
                {calls.length < 4 && <button onClick={newLine} aria-label="Nova linha" title="Nova linha (a atual entra em espera)" className={`flex shrink-0 items-center rounded-lg px-2 text-[10px] font-medium transition ${dialing ? "bg-primary text-primary-foreground" : "text-primary hover:bg-primary/10"}`}><Plus size={12} /></button>}
              </div>
            )}

            <div className="mt-1 flex shrink-0 flex-col items-center justify-center">
              {showInlineCall && selected && (
                <div className="mb-0.5 flex w-full items-center gap-1.5 rounded-lg border border-border/70 bg-secondary/50 px-2 py-1">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-display text-xs leading-tight text-foreground">{selected.peer}</p>
                    {resident && <p className="truncate text-[10px] text-primary" title={residentLabel(resident)}>{residentLabel(resident)}</p>}
                    <p className={`text-[9px] leading-tight tabular-nums ${callState === "held" ? "text-warning" : "text-primary"}`}>{CALL_LABEL[callState as CallStatus]}{selected.startedAt ? ` · ${formatDuration(now - selected.startedAt)}` : ""}</p>
                  </div>
                  {(callState === "active" || callState === "held") && (callState === "active"
                    ? <button onClick={() => holdCall()} aria-label="Espera" className="flex shrink-0 items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[10px] font-medium text-warning hover:bg-warning/25"><Pause size={10} />Espera</button>
                    : <button onClick={() => resumeCall(selected.id)} aria-label="Retomar" className="flex shrink-0 items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-medium text-success hover:bg-success/25"><Play size={10} />Retomar</button>)}
                  {(callState === "active" || callState === "held") && (
                    <button onClick={() => setShowTransfer(true)} aria-label="Transferir" title="Transferir chamada (direta ou com consulta)" className="flex shrink-0 items-center rounded-full bg-primary/15 p-1 text-primary hover:bg-primary/25"><PhoneForwarded size={11} /></button>
                  )}
                  {(callState === "active" || callState === "held") && !isSelectedSpy && (
                    <button
                      onClick={() => void triggerSos(selected.peer)}
                      disabled={sosSent}
                      aria-label="Pedir apoio"
                      title={sosSent ? "Pedido de apoio enviado" : "Pedir apoio urgente à supervisão"}
                      className={`flex shrink-0 items-center rounded-full p-1 transition ${sosSent ? "bg-destructive text-destructive-foreground" : "bg-destructive/15 text-destructive hover:bg-destructive/25"}`}
                    >
                      <LifeBuoy size={11} />
                    </button>
                  )}
                  {calls.length === 1 && <button onClick={newLine} aria-label="Nova linha" title="Nova linha (a atual entra em espera)" className={`flex shrink-0 items-center rounded-full p-1 transition ${dialing ? "bg-primary text-primary-foreground" : "text-primary hover:bg-primary/15"}`}><Plus size={12} /></button>}
                </div>
              )}
              {showInlineCall && sosSent && (
                <p role="status" className="mb-0.5 w-full rounded-md border border-destructive/50 bg-destructive/15 px-2 py-0.5 text-center text-[9px] font-semibold text-destructive">
                  Pedido de apoio enviado à supervisão
                </p>
              )}
              {showInlineCall && selected && callState === "active" && isSelectedSpy && (
                <button
                  type="button"
                  aria-label="Alternar chamada em escuta"
                  title="Enviar * ao Issabel para ouvir a próxima chamada"
                  onClick={() => {
                    keyTone("*", volume);
                    sendCallDigit("*", selected.id);
                    setSpyDtmfFlash(true);
                    window.setTimeout(() => setSpyDtmfFlash(false), 650);
                  }}
                  className={`mb-0.5 w-full rounded-md border px-2 py-0.5 text-[10px] font-semibold transition ${spyDtmfFlash ? "border-primary bg-primary text-primary-foreground" : "border-primary/40 bg-primary/15 text-primary hover:bg-primary/25"}`}
                >
                  {spyDtmfFlash ? "Sinal * enviado…" : "* · Próxima chamada"}
                </button>
              )}
              {(
                <LastContactStrip info={lastContact} ownExt={ownExt} now={now} canCall={reg === "registered" && calls.length < 4} onCallColleague={(ext) => void call(ext)} />
              )}
              <input ref={dialInputRef} value={number} maxLength={32} onChange={(e) => setNumber(e.target.value.replace(/[^0-9*#+]/g, ""))} onPaste={(e) => { const raw = e.clipboardData.getData("text/plain") || e.clipboardData.getData("text"); const clean = sanitizeDialPaste(raw); if (clean) { e.preventDefault(); lastPasteAtRef.current = Date.now(); setNumber(clean); } }} onKeyDown={(e) => { if (e.key === "*" && spyActive) { e.preventDefault(); keyTone("*", volume); sendCallDigit("*"); return; } if (e.key === "Enter" && number.trim()) { e.preventDefault(); void call(); } }}
                placeholder={selected || dialing ? "Discar apto / ramal · Enter liga" : "Digite o número"} aria-label={selected || dialing ? "Número da nova linha" : "Número"}
                className="h-7 w-full bg-transparent text-center font-display text-base tracking-wider text-foreground outline-none placeholder:text-[11px] placeholder:text-muted-foreground" />
              {callResult && singleCallMode && (calls.length === 0 || calls.every((c) => c.state === "held")) && (
                <CallResultCard result={callResult} enabled={reg === "registered"} onDial={(peer) => void call(peer)} onDismiss={() => setCallResult(null)} />
              )}
              {callFailure && (
                <div role="alert" className="phone-fail-bar mt-0.5 flex w-full shrink-0 items-center justify-between gap-1.5 rounded-lg border border-destructive/60 bg-destructive/15 px-2 py-0.5 text-[10px] text-destructive">
                  <span className="min-w-0 truncate font-medium" title={`${callFailure.peer}: ${callFailure.label}`}>
                    <b>{callFailure.peer}:</b> {callFailure.label}
                  </span>
                  <button aria-label="Fechar motivo da falha" onClick={() => setCallFailure(null)} className="shrink-0 text-destructive/80 hover:text-destructive">
                    <X size={11} />
                  </button>
                </div>
              )}
            </div>

            <div className="phone-keypad mx-auto mt-1 grid min-h-[124px] w-full max-w-[260px] flex-1 place-items-center grid-cols-3 grid-rows-[repeat(4,minmax(0,1fr))] gap-1 px-2">
              {KEYS.map(([k, sub]) => (
                <button key={k} onMouseDown={(e) => e.preventDefault()} onClick={() => press(k)} className="flex aspect-square h-full min-h-0 max-h-11 flex-col items-center justify-center rounded-full bg-secondary/70 text-foreground ring-1 ring-border/40 transition active:scale-90 active:bg-primary/20 hover:bg-accent">
                  <span className="font-display text-base leading-none">{k}</span>{sub && <span className="mt-0.5 text-[7px] leading-none tracking-widest text-muted-foreground [@media(max-height:530px)]:hidden">{sub}</span>}
                </button>
              ))}
            </div>

            <div className="phone-actions mt-1 flex shrink-0 items-center justify-center gap-3">
              <button aria-label="Mudo" onClick={toggleMute} disabled={callState !== "active"} className="rounded-full p-1.5 text-muted-foreground disabled:opacity-30 hover:bg-secondary">{muted ? <MicOff size={17} /> : <Mic size={17} />}</button>
              {callState === "ringing" && singleCallMode ? (
                <>
                  <button aria-label="Atender" onClick={() => answer()} className="flex h-10 w-10 items-center justify-center rounded-full bg-success text-success-foreground"><Phone size={17} /></button>
                  <button aria-label="Recusar" onClick={() => hangup()} className="flex h-10 w-10 items-center justify-center rounded-full bg-destructive text-destructive-foreground"><PhoneOff size={17} /></button>
                </>
              ) : (
                <>
                  {selected && singleCallMode && <button aria-label="Desligar" onClick={() => hangup()} className="flex h-10 w-10 items-center justify-center rounded-full bg-destructive text-destructive-foreground transition active:scale-95"><PhoneOff size={17} /></button>}
                  <button aria-label={selected ? "Nova ligação" : "Ligar"} title={selected ? "Nova ligação: a atual entra em espera" : "Ligar"} onClick={() => call()} disabled={reg !== "registered" || !number || calls.length >= 4} className="flex h-10 w-10 items-center justify-center rounded-full bg-success text-success-foreground shadow-lg transition active:scale-95 disabled:opacity-40"><Phone size={17} /></button>
                </>
              )}
              <button aria-label="Apagar" onClick={() => setNumber((n) => n.slice(0, -1))} className="rounded-full p-1.5 text-muted-foreground hover:bg-secondary"><Delete size={17} /></button>
            </div>

            <div className="mt-1.5 grid shrink-0 grid-cols-2 gap-2">
              <AudioLevelControl icon={<Volume2 size={13} />} label="Alto-falante" value={volume} max={100} level={audioLevels.speaker} onChange={setVolume} ariaLabel="Volume" />
              <AudioLevelControl icon={<Mic size={13} />} label="Microfone" value={micVol} max={200} level={audioLevels.mic} onChange={setMicVol} ariaLabel="Volume do microfone" />
            </div>
            {log && <p className="mt-1 shrink-0 truncate text-center text-[10px] text-destructive" title={log}>{log}</p>}
            <EmergencyRelease disabled={reg !== "registered" || calls.length >= 4} onRelease={() => call(EMERGENCY_CODE)} />
            <footer aria-label="Identificação do ramal" className="relative mt-1 flex shrink-0 items-center justify-center gap-1.5 pr-5 text-[10px] text-muted-foreground">
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dnd ? (ownPhysicalDnd ? "bg-away" : ownIntervalDnd ? "bg-interval" : "bg-desk") : dot}`} />
              <span className="shrink-0">{dnd ? "Não perturbe" : statusTxt}</span>
              <span className="min-w-0 truncate" title={operatorDisplayName || "Sem conta"}>· {operatorDisplayName || "Sem conta"}</span>
              {ownExt && operatorDisplayName !== ownExt && <span className="shrink-0">({ownExt})</span>}
              <FeedbackButton ownExt={ownExt} ownName={operatorDisplayName} appVersion={APP_VERSION} />
            </footer>
            {!offDuty && (
              <>
                <RankingTab ownCount={callsAnswered} open={rankingOpen} onClick={toggleRank} onMouseEnter={enterRank} onMouseLeave={leaveRank} />
                <MuralTab count={teamNotices.length} hasCondoAlert={hasCondoAlert} open={muralOpen} onClick={toggleMural} onMouseEnter={enterMural} onMouseLeave={leaveMural} />
              </>
            )}
            {offDuty && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-card/95 p-5 text-center backdrop-blur">
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary text-muted-foreground"><Power size={22} /></span>
                <div>
                  <p className="font-display text-base font-semibold text-foreground">{shiftEndedManually ? "Plantão encerrado" : "Iniciar plantão"}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {shiftEndedManually
                      ? `às ${new Date(offDuty).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · ramal inativo`
                      : `${ownExt ? `Ramal ${ownExt} · ` : ""}identifique-se para começar`}
                  </p>
                </div>
                <label className="mx-auto w-full max-w-[250px] text-left text-[11px] text-muted-foreground">
                  Operador no plantão
                  <input
                    autoFocus
                    maxLength={40}
                    value={shiftName}
                    placeholder="Digite seu nome"
                    aria-label="Nome do operador"
                    onChange={(e) => { setShiftName(e.target.value); if (shiftErr) setShiftErr(""); }}
                    onKeyDown={(e) => { if (e.key === "Enter") startShift(); }}
                    className="mt-1 w-full rounded-xl border border-input bg-secondary px-3 py-2 text-center text-sm font-medium text-foreground outline-none focus:border-primary"
                  />
                </label>
                {shiftErr && <p className="text-[11px] text-destructive">{shiftErr}</p>}
                <input aria-label="Código de troca de estação (opcional)" value={importCode} maxLength={4} inputMode="numeric" onChange={(e) => setImportCode(e.target.value.replace(/\D/g, ""))} placeholder="Código de troca (opcional)" className="w-full max-w-[230px] rounded-lg border border-input bg-secondary px-3 py-1.5 text-sm" />
                <button onClick={() => void startShift()} disabled={startingShift} className="flex items-center gap-2 rounded-xl bg-success px-5 py-2.5 text-sm font-medium text-success-foreground shadow-lg transition active:scale-95"><Phone size={16} /> {startingShift ? "Consultando plantão…" : "Iniciar plantão"}</button>
              </div>
            )}
            </div>
            {!native && rankingOpen && (
              <aside
                onMouseEnter={enterRank}
                onMouseLeave={leaveRank}
                aria-label="Gaveta do ranking do plantão"
                className="absolute right-full top-1/2 z-30 flex max-h-[82%] w-[224px] -translate-y-1/2 flex-col pr-1.5"
              >
                <div className="flex min-h-0 flex-col rounded-2xl border border-warning/45 bg-card p-2.5 shadow-lg">
                  <RankingDrawerPanel cloudItems={cloudMonitor.items} aliases={stationAliases} ownExt={ownExt} ownCount={callsAnswered} now={now} onClose={closeRank} />
                </div>
              </aside>
            )}
            {!native && muralOpen && (
              <aside
                onMouseEnter={enterMural}
                onMouseLeave={leaveMural}
                aria-label="Gaveta do mural de avisos"
                className="absolute right-full top-1/2 z-30 flex max-h-[82%] w-[224px] -translate-y-1/2 flex-col pr-1.5"
              >
                <div className="flex min-h-0 flex-col rounded-2xl border border-warning/45 bg-card p-2.5 shadow-lg">
                  <MuralDrawerPanel activeCondoNotice={activeCondoNotice} condoDismissed={!hasCondoAlert} notices={teamNotices} now={now} onDismissCondo={dismissCondoNotice} onClose={closeMural} />
                </div>
              </aside>
            )}
          </div>
          {native && (muralOpen || rankingOpen) && (
            <AttachedDrawer
              data={muralOpen ? { kind: "mural", activeCondoNotice, condoDismissed: !hasCondoAlert, notices: teamNotices, now } : { kind: "ranking", cloudItems: cloudMonitor.items, aliases: stationAliases, ownExt, ownCount: callsAnswered, now }}
              onEnter={muralOpen ? enterMural : enterRank} onLeave={muralOpen ? leaveMural : leaveRank}
              onClose={muralOpen ? closeMural : closeRank} onDismiss={dismissCondoNotice}
            />
          )}
          {showPanel && (
            <OpsPanel authorizedPin={supervisorPin} contacts={mergedContacts} pres={mergedPres} presSince={mergedSince} dndReasons={mergedReasons} aa={mergedAa} activeCalls={mergedActiveCalls} callsAnswered={mergedCallsAnswered} stationOrder={stationOrder} stationAliases={stationAliases} cloudLive={cloudMonitor.live} senderExt={ownExt} senderName={senderName} now={now} semaforo={semaforo} registered={reg === "registered"} spyActive={spyActive}
              onCall={(ext) => dialRef.current(ext)} onSpyNext={() => { keyTone("*", volume); sendCallDigit("*"); }} onAdd={() => setNewC(true)} onRemove={(id) => saveContacts(contacts.filter((c) => c.id !== id))} onOrderChange={saveStationOrder} onRename={saveStationAlias} />
          )}
        </div>
        {!native && (floatingEnabled || manualPopupOpened.current) && (busyCall || ((!singleCallMode || manualPopupOpened.current) && callResult !== null)) && (
          <WebFloatingCall state={callWinState} now={now} onAction={(a) => callActionRef.current(a)} onDock={() => changeSingleCallMode(true)} />
        )}

        {showCfg && (
          <Modal title="Configurações" onClose={() => setShowCfg(false)}>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Conta SIP</p>
            {([["domain", "Servidor SIP / Domínio"], ["user", "Usuário"], ["login", "Login"]] as [keyof Cfg, string][]).map(([k, l]) => (
              <label key={k} className="block text-xs text-muted-foreground">{l}<input maxLength={k === "domain" ? 255 : 64} type="text" value={cfg[k]} onChange={(e) => { setCfg({ ...cfg, [k]: e.target.value }); setCfgErr(""); }} className={input} /></label>
            ))}
            <label className="block text-xs text-muted-foreground">Senha do ramal (a mesma do Issabel)<input type="password" maxLength={128} value={cfg.password} onChange={(e) => setCfg({ ...cfg, password: e.target.value })} className={input} /></label>
            {native ? <p className="text-[11px] text-muted-foreground">Conexão direta UDP 5060 (igual ao MicroSIP).</p> : <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Avançado</summary><label className="mt-2 block">WebSocket (vazio = automático)<input maxLength={255} value={cfg.ws} onChange={(e) => setCfg({ ...cfg, ws: e.target.value })} className={input} /></label></details>}

            <p className="pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Preferências</p>
            <label className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-xs text-foreground"><span className="flex items-center gap-2"><Pin size={13} />Sempre no topo</span><input type="checkbox" checked={onTop} onChange={(e) => changeOnTop(e.target.checked)} className="accent-[var(--primary)]" /></label>
            <label className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-xs text-foreground"><span>Modo chamada única</span><input type="checkbox" checked={singleCallMode} onChange={(e) => changeSingleCallMode(e.target.checked)} className="accent-[var(--primary)]" /></label>
            <div className="rounded-lg border border-border px-3 py-2 text-xs text-foreground">
              <span className="flex items-center gap-2"><Bell size={13} />Alerta sonoro de chamada <span className="ml-auto text-muted-foreground">{alertVol === 0 ? "mudo" : alertVol}</span></span>
              <div className="mt-1 flex items-center gap-1.5">
                <input type="range" min={0} max={100} value={alertVol} onChange={(e) => setAlertVol(+e.target.value)} className="w-full accent-[var(--primary)]" aria-label="Volume do alerta de chamada" />
                <button type="button" onClick={() => incomingAlert(alertVol, "external")} title="Testar toque de condomínio/externo" className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-[10px] hover:bg-accent">Cond.</button>
                <button type="button" onClick={() => incomingAlert(alertVol, "internal")} title="Testar toque interno (ramal)" className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 text-[10px] hover:bg-accent">Interno</button>
              </div>
            </div>

            <div className="rounded-lg border border-border px-3 py-2 text-xs text-foreground">
              <p className="font-medium text-foreground">Auditoria ao vivo (automática)</p>
              <p className="mt-0.5 text-[10px] text-muted-foreground">Envia apenas status, motivo do DND e AA pela nuvem (HTTPS). Sem configuração de IP; chamadas continuam direto no Issabel.</p>
              {(() => {
                const onlineStations = Object.values(cloudMonitor.items).filter((t) => freshCloud(t, now) && t.state !== "offline").length;
                const statusLabel = !ownExt ? "Informe o ramal para sincronizar" : cloudOk === true ? "Conectado ao vivo" : cloudOk === false ? "Sem resposta da nuvem" : "Conectando…";
                return (
                  <p className={`mt-1 text-[10px] ${cloudOk ? "text-success" : "text-warning"}`}>
                    Versão {APP_VERSION} · {statusLabel}{supervisor && cloudMonitor.live ? ` · ${onlineStations} estação(ões) online` : ""}
                  </p>
                );
              })()}
            </div>

            <details className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground" open={supervisor}>
              <summary className="cursor-pointer">Gestão</summary>
              <label className="mt-2 flex items-center justify-between text-foreground"><span className="flex items-center gap-2"><ShieldCheck size={13} />Modo supervisor</span><input type="checkbox" checked={supervisor} onChange={(e) => setSup(e.target.checked)} className="accent-[var(--primary)]" /></label>
              <p className="mt-2 text-foreground">Pausa de fila automática ativa pelos controles do Softphone.</p>
              <p className="mt-1 text-[10px]">Água, Alimentação, Banheiro, Descanso, Intervalo e fechamento usam pausa + DND. Atendimento mantém apenas DND e permite discar.</p>
              {supervisor && (
                <div className="mt-2 space-y-2 border-t border-border pt-2">
                  <button type="button" onClick={() => setShowCentralPin(true)} className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-primary/20">
                    <KeyRound size={13} /> Alterar PIN central da equipe
                  </button>
                  <label className="flex items-center justify-between text-foreground">Semáforo de atendimento<input type="checkbox" checked={semaforo.on} onChange={(e) => changeSemaforo({ ...semaforo, on: e.target.checked })} className="accent-[var(--primary)]" /></label>
                  {semaforo.on && (
                    <div className="grid grid-cols-2 gap-2">
                      <label><span className="text-success">Verde</span> até<input type="number" min={0} max={99} value={semaforo.green} onChange={(e) => changeSemaforo({ ...semaforo, green: Math.max(0, Math.min(99, +e.target.value || 0)) })} className={input} /></label>
                      <label><span className="text-warning">Amarelo</span> até<input type="number" min={0} max={99} value={semaforo.yellow} onChange={(e) => changeSemaforo({ ...semaforo, yellow: Math.max(0, Math.min(99, +e.target.value || 0)) })} className={input} /></label>
                      <p className="col-span-2 text-[10px]">Operadores em ligação entre os contatos do monitoramento. Acima do amarelo fica <span className="text-destructive">vermelho</span>.</p>
                    </div>
                  )}
                </div>
              )}
            </details>
            {cfgErr && <p className="text-xs text-destructive">{cfgErr}</p>}
            <button onClick={save} className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground">{offDuty ? "Salvar" : "Salvar e registrar"}</button>
          </Modal>
        )}

        {showHistory && (
          <Modal title="Últimas chamadas" onClose={() => { setShowHistory(false); setHistoryQuery(""); }}>
            <button onClick={() => { setShowHistory(false); setShowDirectory(true); }} className="rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs text-primary">Agenda de moradores · SAC / Supervisão</button>
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                value={historyQuery}
                maxLength={40}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="Buscar por ramal ou número…"
                aria-label="Buscar no histórico"
                className="w-full rounded-xl border border-input bg-secondary py-1.5 pl-8 pr-8 text-xs text-foreground outline-none focus:border-primary"
              />
              {historyQuery && (
                <button aria-label="Limpar busca" onClick={() => setHistoryQuery("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                  <X size={13} />
                </button>
              )}
            </div>
            {history.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">Nenhuma chamada registrada.</p> : (
              filteredHistory.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">Nenhuma chamada encontrada para "{historyQuery}".</p> : (
              <ul aria-label="Histórico de chamadas" className="compact-history max-h-[55vh] divide-y divide-border/50 overflow-y-auto">
                {filteredHistory.map((h) => {
                  const missed = h.connectedAt === null;
                  const target = historyNumber(h.peer);
                  return (
                    <li key={h.id} className="flex items-center gap-1.5 px-0.5 py-1 hover:bg-secondary/40">
                      <span title={h.direction === "incoming" ? (missed ? "Perdida" : "Recebida") : (missed ? "Não atendida" : "Efetuada")} className={`shrink-0 ${missed ? "text-destructive" : "text-primary"}`}>
                        {h.direction === "incoming" ? <ArrowDownLeft size={12} /> : <ArrowUpRight size={12} />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-[11px] font-medium leading-tight text-foreground">{h.peer}</p>
                        <p className="text-[9px] leading-tight text-muted-foreground">
                          {h.direction === "incoming" ? (missed ? "Perdida" : "Recebida") : (missed ? "Não atendida" : "Efetuada")}
                          {" · "}{new Date(h.startedAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                          {h.connectedAt !== null && h.endedAt !== null && ` · ${formatDuration(h.endedAt - h.connectedAt)}`}
                        </p>
                        {h.failReason && (
                          <p className="mt-0.5 truncate text-[10px] font-medium text-destructive" title={h.failReason}>
                            {h.failReason}
                          </p>
                        )}
                      </div>
                      <button aria-label={`Ligar para ${h.peer}`} title={`Ligar para ${target}`} disabled={!target || reg !== "registered" || calls.length >= 4} onClick={() => { setShowHistory(false); call(target); }} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-success hover:bg-success/15 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40"><Phone size={13} /></button>
                    </li>
                  );
                })}
              </ul>
              )
            )}
          </Modal>
        )}
        <Dialog open={confirmClose} onOpenChange={(open) => { if (!closing) setConfirmClose(open); }}>
          <DialogContent className="max-w-sm" onOpenAutoFocus={(event) => { event.preventDefault(); closeCancel.current?.focus(); }}>
            <DialogTitle>Fechar o Softphone?</DialogTitle>
            <DialogDescription>{busyCall ? "Há chamada em andamento. Termine o atendimento antes de fechar." : "O ramal será desconectado. Seus atendimentos poderão ser recuperados ao entrar com o mesmo nome nesta estação em até 1 hora. Encerrar plantão zera o próximo turno."}</DialogDescription>
            <div className="flex flex-wrap justify-end gap-2">
              {closeError && <p role="alert" className="text-xs text-destructive">{closeError}</p>}
              <Button ref={closeCancel} variant="outline" disabled={closing} onClick={() => { setCloseError(""); setConfirmClose(false); }}>Continuar no Softphone</Button>
              <Button variant="destructive" disabled={busyCall || closing || startingShift || endingShift || dndBusy} onClick={() => void confirmMainClose()}>{closing ? "Salvando…" : "Salvar e fechar"}</Button>
            </div>
          </DialogContent>
        </Dialog>
        <Dialog open={confirmEnd} onOpenChange={setConfirmEnd}>
          <DialogContent className="max-w-sm">
            <DialogTitle>Tem certeza que deseja encerrar o plantão?</DialogTitle>
            <DialogDescription>Encerrar inicia o próximo plantão com zero atendimentos. Para levar seu total a outra estação, escolha Trocar de estação.</DialogDescription>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmEnd(false)}>Cancelar</Button>
              <Button variant="outline" onClick={() => void endShift(true)}>Trocar de estação</Button>
              <Button variant="destructive" onClick={() => void endShift()}>Confirmar encerramento</Button>
            </div>
          </DialogContent>
        </Dialog>
        {transferCode && <Dialog open onOpenChange={(open) => { if (!open) setTransferCode(""); }}>
          <DialogContent className="max-w-sm"><DialogTitle>Código de troca de estação</DialogTitle><DialogDescription>Informe o mesmo nome e este código na nova estação. Uso único, válido por 1 hora.</DialogDescription><p className="text-center font-display text-3xl font-bold tracking-widest">{transferCode}</p><Button onClick={() => setTransferCode("")}>Entendi</Button></DialogContent>
        </Dialog>}
        {newC && <ContactModal onClose={() => setNewC(false)} onAdd={(c) => { saveContacts([...contacts, c]); setNewC(false); }} />}
        {showCentralPin && <CentralPinModal onClose={() => setShowCentralPin(false)} />}
        {showOpPanel && !(native && operatorFloating) && (
          <OperatorPanelModal
            floating={operatorFloating}
            onFloat={() => { setOperatorFloating(true); if (native) void openOperatorWindow(); }}
            onDock={() => { setOperatorFloating(false); if (native) void closeOperatorWindow(); }}
            shiftToken={recoveryToken.current}
            ownExt={ownExt}
            ownName={operatorDisplayName || ownExt}
            cloudItems={cloudMonitor.items}
            aliases={stationAliases}
            messagingEnabled={messagingEnabled}
            lastContact={lastContact}
            activePeer={lastContactPeer}
            now={now}
            canCall={reg === "registered" && calls.length < 4}
            onCall={(ext) => void call(ext)}
            onClose={() => setShowOpPanel(false)}
          />
        )}
        {showTransfer && selected && (
          <TransferModal
            calls={calls}
            selectedId={selected.id}
            colleagues={onlineColleagues}
            onTransfer={(id, t, replaceId) => void transferCall(id, t, replaceId)}
            onClose={() => setShowTransfer(false)}
          />
        )}
        {showDirectory && <ResidentDirectory onClose={() => setShowDirectory(false)} onAuthorized={() => {}} canDial={reg === "registered" && calls.length < 4} onDial={(peer) => { setShowDirectory(false); void call(peer); }} />}

        {pinFor && (
          <Modal title={pinFor === "aa" ? "PIN para desativar AA" : "PIN das configurações"} onClose={() => setPinFor(null)}>
            <input
              autoFocus
              disabled={pinLockMs > 0 || pinBusy}
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={pin}
              onChange={(e) => { setPin(e.target.value.replace(/\D/g, "")); setPinErrMsg(""); }}
              onKeyDown={(e) => e.key === "Enter" && void submitPin()}
              aria-label="PIN"
              className="w-full rounded-xl border border-input bg-secondary px-3 py-3 text-center text-2xl tracking-[0.5em] text-foreground outline-none focus:border-primary disabled:opacity-40"
            />
            {pinLockMs > 0 ? (
              <p className="text-center text-xs text-destructive tabular-nums">Bloqueado por {formatDuration(pinLockMs)} após {PIN_MAX_ATTEMPTS} tentativas incorretas.</p>
            ) : pinErrMsg ? (
              <p className="text-center text-xs text-destructive">{pinErrMsg}</p>
            ) : null}
            <button disabled={pinLockMs > 0 || pinBusy} onClick={() => void submitPin()} className="w-full rounded-xl bg-primary py-2.5 font-medium text-primary-foreground disabled:opacity-40">{pinBusy ? "Verificando…" : "Confirmar"}</button>
          </Modal>
        )}
        {askReason && (
          <Modal title="Motivo do DND" onClose={() => { setAskReason(false); setConfirmAwayReason(null); }}>
            {awayOthers.length > 0 && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-away/70 bg-away/15 p-2.5 text-xs text-away">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                <p className="leading-snug">
                  <b>Atenção:</b> {stationDisplayName(stationAliases[awayOthers[0]!.ext] || "", awayOthers[0]!.name, awayOthers[0]!.ext)} já está fora da sala ({awayOthers[0]!.reason} há {formatDuration(now - awayOthers[0]!.since)}). A regra permite apenas 1 operador fora por vez.
                </p>
              </div>
            )}
            {confirmAwayReason ? (
              <div className="space-y-2.5 rounded-xl border border-away/60 bg-away/10 p-3 text-xs text-foreground">
                <p>Confirmar saída para <b>{confirmAwayReason}</b> mesmo com outro colega fora da sala?</p>
                <div className="grid grid-cols-2 gap-2">
                  <button onClick={() => setConfirmAwayReason(null)} className="rounded-lg border border-border bg-secondary py-2 font-medium text-foreground">Voltar</button>
                  <button onClick={() => void setDndState(true, confirmAwayReason)} className="rounded-lg bg-away py-2 font-semibold text-away-foreground">Confirmar saída</button>
                </div>
              </div>
            ) : (
            <div className="grid grid-cols-2 gap-2">
              {DND_REASONS.map((r) => {
                const physical = isPhysicalDndReason(r);
                const interval = isIntervalDndReason(r);
                return (
                  <button
                    key={r}
                    onClick={() => {
                      if (physical && awayOthers.length > 0) setConfirmAwayReason(r);
                      else void setDndState(true, r);
                    }}
                    className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2.5 text-xs font-medium transition ${
                      physical
                        ? "border-away/50 bg-away/15 text-away hover:bg-away/25"
                        : interval
                          ? "border-interval/60 bg-interval/15 text-interval hover:bg-interval/25"
                          : "border-desk/50 bg-desk/15 text-desk hover:bg-desk/25"
                    }`}
                  >
                    <span>{r}</span>
                    <span className="mt-0.5 text-[9px] opacity-80">{physical ? "Fora da sala" : interval ? "No posto · 1 hora" : "No posto"}</span>
                  </button>
                );
              })}
            </div>
            )}
          </Modal>
        )}
      </main>
    </div>
  );

}

function Toggle({ on, onClick, disabled, icon, label, tone }: { on: boolean; onClick: () => void; disabled?: boolean; icon: React.ReactNode; label: string; tone: "primary" | "destructive" }) {
  const active = tone === "primary" ? "bg-primary/15 text-primary border-primary/40" : "bg-destructive/15 text-destructive border-destructive/40";
  return <button onClick={onClick} disabled={disabled} className={`flex items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs transition disabled:opacity-40 ${on ? active : "border-border text-muted-foreground hover:bg-secondary"}`}>{icon}{label}<span className="text-[9px] font-semibold">{on ? "ON" : "OFF"}</span></button>;
}

