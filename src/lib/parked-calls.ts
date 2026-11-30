import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { PARK_TTL_MS } from "@/lib/softphone";

export type ParkedCall = {
  id: string;
  slot: string;
  peer: string;
  parkedByExt: string;
  parkedByName: string;
  active: boolean;
  createdAt: number;
  expiresAt: number;
};

export function parseParkedCall(row: unknown): ParkedCall | null {
  if (!row || typeof row !== "object") return null;
  const o = row as Record<string, unknown>;
  const id = typeof o["id"] === "string" ? o["id"].trim() : "";
  const slot = typeof o["slot"] === "string" ? o["slot"].trim() : "";
  if (!id || !slot) return null;
  const createdRaw = typeof o["created_at"] === "string" ? Date.parse(o["created_at"]) : NaN;
  const createdAt = Number.isFinite(createdRaw) ? createdRaw : Date.now();
  const expiresRaw = typeof o["expires_at"] === "string" ? Date.parse(o["expires_at"]) : NaN;
  const expiresAt = Number.isFinite(expiresRaw) ? expiresRaw : createdAt + PARK_TTL_MS;
  return {
    id,
    slot: slot.slice(0, 10),
    peer: typeof o["peer"] === "string" ? o["peer"].trim().slice(0, 64) : "",
    parkedByExt: typeof o["parked_by_ext"] === "string" ? o["parked_by_ext"].trim().slice(0, 32) : "",
    parkedByName: typeof o["parked_by_name"] === "string" ? o["parked_by_name"].trim().slice(0, 64) : "",
    active: o["active"] !== false,
    createdAt,
    expiresAt,
  };
}

export function isParkedCallActive(item: ParkedCall, now: number): boolean {
  return item.active && item.expiresAt > now;
}

/** Registra uma chamada estacionada na central para aparecer em tempo real para toda a equipe. */
export async function publishParkedCall(input: {
  slot: string;
  peer: string;
  parkedByExt: string;
  parkedByName: string;
}): Promise<ParkedCall | null> {
  const slot = input.slot.replace(/[^0-9]/g, "").slice(0, 10);
  if (slot.length < 2) return null;
  const expiresAt = new Date(Date.now() + PARK_TTL_MS).toISOString();
  const { data, error } = await supabase
    .from("parked_calls")
    .insert({
      slot,
      peer: input.peer.trim().slice(0, 64),
      parked_by_ext: input.parkedByExt.trim().slice(0, 32),
      parked_by_name: (input.parkedByName || input.parkedByExt || "Operador").trim().slice(0, 64),
      active: true,
      expires_at: expiresAt,
    })
    .select()
    .single();
  if (error || !data) return null;
  return parseParkedCall(data);
}

/** Marca a vaga estacionada como resgatada/encerrada para limpar o aviso nas demais estações. */
export async function claimParkedCall(id: string, pickedUpBy: string): Promise<boolean> {
  if (!id) return false;
  const { error } = await supabase
    .from("parked_calls")
    .update({
      active: false,
      picked_up_by: pickedUpBy.trim().slice(0, 64) || null,
      picked_up_at: new Date().toISOString(),
    })
    .eq("id", id);
  return !error;
}

/** Assina em tempo real as ligações estacionadas nas vagas (71, 72, 73...) da equipe. */
export function useParkedCalls(enabled = true) {
  const [parked, setParked] = useState<ParkedCall[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = async () => {
      try {
        const { data, error } = await supabase
          .from("parked_calls")
          .select("*")
          .eq("active", true)
          .order("created_at", { ascending: false })
          .limit(12);
        if (!active || error || !data) return;
        const now = Date.now();
        setParked(data.map(parseParkedCall).filter((p): p is ParkedCall => !!p && isParkedCallActive(p, now)));
      } catch {
        // Erro temporário de rede; ressincroniza no próximo evento.
      }
    };
    void load();

    const ch = supabase
      .channel(`parked-calls-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "parked_calls" }, (payload) => {
        const parsed = parseParkedCall(payload.new);
        if (!parsed || !active || !isParkedCallActive(parsed, Date.now())) return;
        setParked((cur) => [parsed, ...cur.filter((p) => p.id !== parsed.id && p.slot !== parsed.slot)].slice(0, 12));
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "parked_calls" }, (payload) => {
        const parsed = parseParkedCall(payload.new);
        if (!parsed || !active) return;
        if (!isParkedCallActive(parsed, Date.now())) {
          setParked((cur) => cur.filter((p) => p.id !== parsed.id));
        } else {
          setParked((cur) => [parsed, ...cur.filter((p) => p.id !== parsed.id)].slice(0, 12));
        }
      })
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(ch);
    };
  }, [enabled]);

  return parked;
}