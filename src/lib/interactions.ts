import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const INTERACTION_KINDS = ["nudge", "message", "reaction", "clear_dnd"] as const;
export type InteractionKind = (typeof INTERACTION_KINDS)[number];
export const INTERACTION_MAX_PAYLOAD = 160;
export const INTERACTION_FRESH_MS = 5 * 60_000;

export const QUICK_MESSAGES = [
  "Fila com espera alta",
  "Favor retornar à posição",
  "Me chame ao encerrar",
] as const;

export const QUICK_REACTIONS = [
  { emoji: "👍", label: "OK" },
  { emoji: "⏰", label: "Tempo" },
  { emoji: "⚠️", label: "Atenção" },
] as const;

export type OperatorInteraction = {
  id: string;
  targetExt: string;
  senderExt: string;
  senderName: string;
  kind: InteractionKind;
  payload: string;
  createdAt: number;
  acknowledgedAt: number | null;
};

export function parseInteraction(row: unknown): OperatorInteraction | null {
  if (!row || typeof row !== "object") return null;
  const o = row as Record<string, unknown>;
  const id = typeof o["id"] === "string" ? o["id"].trim() : "";
  const targetExt = typeof o["target_ext"] === "string" ? o["target_ext"].trim() : "";
  const kind = o["kind"] as InteractionKind;
  if (!id || !targetExt || !INTERACTION_KINDS.includes(kind)) return null;
  const createdRaw = typeof o["created_at"] === "string" ? Date.parse(o["created_at"]) : NaN;
  const ackRaw = typeof o["acknowledged_at"] === "string" ? Date.parse(o["acknowledged_at"]) : NaN;
  return {
    id,
    targetExt,
    senderExt: typeof o["sender_ext"] === "string" ? o["sender_ext"].trim() : "",
    senderName: typeof o["sender_name"] === "string" ? o["sender_name"].trim() : "",
    kind,
    payload: typeof o["payload"] === "string" ? o["payload"].trim().slice(0, INTERACTION_MAX_PAYLOAD) : "",
    createdAt: Number.isFinite(createdRaw) ? createdRaw : Date.now(),
    acknowledgedAt: Number.isFinite(ackRaw) ? ackRaw : null,
  };
}

export function interactionSummary(it: Pick<OperatorInteraction, "kind" | "payload">): string {
  if (it.kind === "nudge") return "Cutucada";
  if (it.kind === "clear_dnd") return "Encerrar DND";
  if (it.kind === "reaction") return it.payload || "👍";
  return it.payload ? `"${it.payload}"` : "Mensagem";
}

export type SendInteractionInput = {
  targetExt: string;
  senderExt: string;
  senderName: string;
  kind: InteractionKind;
  payload?: string;
};

export async function sendOperatorInteraction(input: SendInteractionInput): Promise<OperatorInteraction | null> {
  const targetExt = input.targetExt.trim().slice(0, 32);
  const payload = (input.payload || "").trim().slice(0, INTERACTION_MAX_PAYLOAD);
  if (!targetExt) return null;
  if (input.kind === "message" && !payload) return null;
  const { data, error } = await supabase
    .from("operator_interactions")
    .insert({
      target_ext: targetExt,
      sender_ext: input.senderExt.trim().slice(0, 32),
      sender_name: (input.senderName || input.senderExt || "Supervisão").trim().slice(0, 64),
      kind: input.kind,
      payload,
    })
    .select()
    .single();
  if (error || !data) return null;
  return parseInteraction(data);
}

export async function acknowledgeInteraction(id: string): Promise<boolean> {
  if (!id) return false;
  const { error } = await supabase
    .from("operator_interactions")
    .update({ acknowledged_at: new Date().toISOString() })
    .eq("id", id);
  return !error;
}

/** Operador: escuta interações destinadas ao próprio ramal em tempo real. */
export function useOperatorInteractions(targetExt: string, onReceive: (item: OperatorInteraction) => void) {
  const cbRef = useRef(onReceive);
  const seenRef = useRef<Set<string>>(new Set());
  cbRef.current = onReceive;

  useEffect(() => {
    const ext = targetExt.trim();
    if (!ext) return;
    let active = true;
    let subscribedOnce = false;

    const deliver = (row: unknown) => {
      const parsed = parseInteraction(row);
      if (!parsed || !active || parsed.acknowledgedAt !== null) return;
      if (seenRef.current.has(parsed.id)) return;
      seenRef.current.add(parsed.id);
      if (seenRef.current.size > 200) {
        const first = seenRef.current.values().next().value;
        if (first) seenRef.current.delete(first);
      }
      cbRef.current(parsed);
    };

    const syncPending = async () => {
      try {
        const sinceIso = new Date(Date.now() - INTERACTION_FRESH_MS).toISOString();
        const { data, error } = await supabase
          .from("operator_interactions")
          .select("*")
          .eq("target_ext", ext)
          .is("acknowledged_at", null)
          .gte("created_at", sinceIso)
          .order("created_at", { ascending: true })
          .limit(10);
        if (!active || error || !data) return;
        for (const row of data) deliver(row);
      } catch {
        // Erro temporário de rede; será ressincronizado na reconexão do canal.
      }
    };

    void syncPending();

    const channel = supabase
      .channel(`op-interactions-${ext}-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "operator_interactions", filter: `target_ext=eq.${ext}` },
        (payload) => deliver(payload.new),
      )
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          if (subscribedOnce) void syncPending();
          subscribedOnce = true;
        }
      });

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [targetExt]);
}

/** Supervisor: acompanha em tempo real a última interação enviada e a ciência de cada ramal. */
export function useSupervisorInteractions(enabled: boolean) {
  const [latestByExt, setLatestByExt] = useState<Record<string, OperatorInteraction>>({});

  useEffect(() => {
    if (!enabled) return;
    let active = true;

    const upsertLatest = (row: unknown) => {
      const parsed = parseInteraction(row);
      if (!parsed || !active) return;
      setLatestByExt((cur) => {
        const existing = cur[parsed.targetExt];
        if (existing && existing.createdAt > parsed.createdAt && existing.id !== parsed.id) return cur;
        return { ...cur, [parsed.targetExt]: parsed };
      });
    };

    const loadRecent = async () => {
      try {
        const sinceIso = new Date(Date.now() - 60 * 60_000).toISOString();
        const { data, error } = await supabase
          .from("operator_interactions")
          .select("*")
          .gte("created_at", sinceIso)
          .order("created_at", { ascending: false })
          .limit(60);
        if (!active || error || !data) return;
        const map: Record<string, OperatorInteraction> = {};
        for (const row of data) {
          const parsed = parseInteraction(row);
          if (parsed && !map[parsed.targetExt]) map[parsed.targetExt] = parsed;
        }
        setLatestByExt(map);
      } catch {
        // Ignora falha transitória.
      }
    };

    void loadRecent();

    const channel = supabase
      .channel(`sup-interactions-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "operator_interactions" }, (p) => upsertLatest(p.new))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "operator_interactions" }, (p) => upsertLatest(p.new))
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [enabled]);

  return latestByExt;
}