import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { DEFAULT_PIN, historyNumber, isTrackablePeer } from "@/lib/softphone";
import { nudgeAlert, sosAlert } from "@/lib/sounds";

const CACHED_PIN_HASH_KEY = "teamPinHash";

async function sha256Hex(value: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return value;
}

/** Verifica o PIN centralizado no servidor; usa hash em cache local apenas se a rede falhar. */
export async function verifyCentralPin(pin: string): Promise<{ ok: boolean; offlineFallback?: boolean }> {
  if (!pin) return { ok: false };
  try {
    const { data, error } = await supabase.rpc("verify_team_pin", { p_pin: pin });
    if (!error && typeof data === "boolean") {
      if (data) {
        const hash = await sha256Hex(pin).catch(() => "");
        if (hash) localStorage.setItem(CACHED_PIN_HASH_KEY, hash);
      }
      return { ok: data };
    }
  } catch {
    // Falha transitória de rede; cai para validação pelo hash salvo localmente.
  }
  const cached = localStorage.getItem(CACHED_PIN_HASH_KEY);
  if (cached) {
    const hash = await sha256Hex(pin).catch(() => "");
    return { ok: hash.length > 0 && hash === cached, offlineFallback: true };
  }
  const legacy = localStorage.getItem("appPin") || DEFAULT_PIN;
  return { ok: pin === legacy, offlineFallback: true };
}

/** Altera o PIN centralizado para todas as estações (ação exclusiva da supervisão). */
export async function changeCentralPin(currentPin: string, newPin: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("change_team_pin", { p_current_pin: currentPin, p_new_pin: newPin });
    if (error) return { ok: false, error: "Não foi possível conectar ao servidor." };
    if (data !== true) return { ok: false, error: "O PIN atual está incorreto." };
    const hash = await sha256Hex(newPin).catch(() => "");
    if (hash) localStorage.setItem(CACHED_PIN_HASH_KEY, hash);
    return { ok: true };
  } catch {
    return { ok: false, error: "Falha de conexão ao atualizar o PIN." };
  }
}

export type SupervisorAlert = {
  id: string;
  ext: string;
  operatorName: string;
  kind: "aa_disabled" | "sos_call";
  details: string;
  createdAt: number;
};

export function parseSupervisorAlert(row: unknown): SupervisorAlert | null {
  if (!row || typeof row !== "object") return null;
  const o = row as Record<string, unknown>;
  const id = typeof o["id"] === "string" ? o["id"].trim() : "";
  const ext = typeof o["ext"] === "string" ? o["ext"].trim() : "";
  const kind = o["kind"];
  if (!id || !ext || (kind !== "aa_disabled" && kind !== "sos_call")) return null;
  const createdRaw = typeof o["created_at"] === "string" ? Date.parse(o["created_at"]) : NaN;
  return {
    id,
    ext,
    operatorName: typeof o["operator_name"] === "string" ? o["operator_name"].trim() : ext,
    kind,
    details: typeof o["details"] === "string" ? o["details"].trim() : "",
    createdAt: Number.isFinite(createdRaw) ? createdRaw : Date.now(),
  };
}

/** Registra alerta imediato para a supervisão quando um ramal desativa o Atendimento Automático. */
export async function reportAaDisabled(ext: string, operatorName: string): Promise<boolean> {
  const cleanExt = ext.trim().slice(0, 32);
  if (!cleanExt) return false;
  const { error } = await supabase.from("supervisor_alerts").insert({
    ext: cleanExt,
    operator_name: (operatorName || cleanExt).trim().slice(0, 64),
    kind: "aa_disabled",
    details: "Atendimento automático desativado",
  });
  return !error;
}

/** Registra pedido de apoio urgente (SOS) durante uma ligação ativa para todos os supervisores. */
export async function reportSosCall(ext: string, operatorName: string, peer = ""): Promise<boolean> {
  const cleanExt = ext.trim().slice(0, 32);
  if (!cleanExt) return false;
  const cleanPeer = peer.trim().slice(0, 64);
  const { error } = await supabase.from("supervisor_alerts").insert({
    ext: cleanExt,
    operator_name: (operatorName || cleanExt).trim().slice(0, 64),
    kind: "sos_call",
    details: (cleanPeer ? `Apoio na chamada ${cleanPeer}` : "Pedido de apoio na ligação").slice(0, 160),
  });
  return !error;
}

/** Supervisor: recebe alertas em tempo real (SOS de ligação e AA desativado). */
export function useSupervisorAlerts(enabled: boolean) {
  const [alerts, setAlerts] = useState<SupervisorAlert[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const seen = new Set<string>();

    const push = (row: unknown, playSound: boolean) => {
      const parsed = parseSupervisorAlert(row);
      if (!parsed || !active || seen.has(parsed.id)) return;
      seen.add(parsed.id);
      if (playSound) {
        if (parsed.kind === "sos_call") sosAlert(95);
        else nudgeAlert(85);
      }
      setAlerts((cur) => {
        const next = [parsed, ...cur.filter((a) => a.id !== parsed.id)];
        next.sort((a, b) => Number(b.kind === "sos_call") - Number(a.kind === "sos_call") || b.createdAt - a.createdAt);
        return next.slice(0, 8);
      });
    };

    const loadRecent = async () => {
      try {
        const sinceIso = new Date(Date.now() - 30 * 60_000).toISOString();
        const { data, error } = await supabase
          .from("supervisor_alerts")
          .select("*")
          .gte("created_at", sinceIso)
          .order("created_at", { ascending: false })
          .limit(5);
        if (!active || error || !data) return;
        for (const row of [...data].reverse()) push(row, false);
      } catch {
        // Ignora erro transitório.
      }
    };

    void loadRecent();

    const channel = supabase
      .channel(`sup-alerts-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "supervisor_alerts" }, (p) => push(p.new, true))
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [enabled]);

  const dismiss = (id: string) => setAlerts((cur) => cur.filter((a) => a.id !== id));
  return { alerts, dismiss };
}

export type LastContact = {
  peer: string;
  operatorExt: string;
  operatorName: string;
  direction: "incoming" | "outgoing";
  durationSec: number;
  endedAtMs: number;
};

/** Grava somente o último operador que falou com determinado destino (1 linha por destino, sem peso). */
export async function recordLastContact(input: {
  peer: string;
  operatorExt: string;
  operatorName: string;
  direction: "incoming" | "outgoing";
  durationSec: number;
}): Promise<boolean> {
  if (!isTrackablePeer(input.peer)) return false;
  const peer = historyNumber(input.peer);
  const operatorExt = input.operatorExt.trim().slice(0, 32);
  if (!peer || !operatorExt) return false;
  const { error } = await supabase.from("last_contacts").upsert(
    {
      peer,
      operator_ext: operatorExt,
      operator_name: (input.operatorName || operatorExt).trim().slice(0, 64),
      direction: input.direction,
      duration_sec: Math.min(86400, Math.max(0, Math.round(input.durationSec))),
    },
    { onConflict: "peer" },
  );
  return !error;
}

/** Consulta por chave primária (microsegundos) quem atendeu por último um número/apartamento. */
export async function fetchLastContact(peer: string): Promise<LastContact | null> {
  if (!isTrackablePeer(peer)) return null;
  const normalized = historyNumber(peer);
  if (!normalized) return null;
  try {
    const { data, error } = await supabase.rpc("get_last_contact", { p_peer: normalized });
    if (error || !Array.isArray(data) || data.length === 0) return null;
    const row = data[0];
    if (!row) return null;
    const ageMs = typeof row.age_ms === "number" && Number.isFinite(row.age_ms) ? Math.max(0, row.age_ms) : 0;
    return {
      peer: row.peer,
      operatorExt: row.operator_ext,
      operatorName: row.operator_name || row.operator_ext,
      direction: row.direction === "incoming" ? "incoming" : "outgoing",
      durationSec: Math.max(0, row.duration_sec || 0),
      endedAtMs: Date.now() - ageMs,
    };
  } catch {
    return null;
  }
}

/** Hook sob demanda: busca o último atendimento apenas quando entra uma chamada ou o operador digita 3+ dígitos. */
export function useLastContact(peer: string, minDigits = 2): LastContact | null {
  const [info, setInfo] = useState<LastContact | null>(null);
  const normalized = isTrackablePeer(peer) ? historyNumber(peer) : "";

  useEffect(() => {
    if (!normalized || normalized.length < minDigits) {
      setInfo(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      fetchLastContact(normalized).then((res) => { if (!cancelled) setInfo(res); });
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [normalized, minDigits]);

  return info?.peer === normalized ? info : null;
}