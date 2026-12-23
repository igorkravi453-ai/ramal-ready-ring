import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const NOTICE_MAX_MESSAGE = 240;
export const NOTICE_MAX_CONDO_ID = 16;

export type TeamNotice = {
  id: string;
  condoId: string;
  message: string;
  authorName: string;
  active: boolean;
  createdAt: number;
  expiresAt: number | null;
};

export function parseTeamNotice(row: unknown): TeamNotice | null {
  if (!row || typeof row !== "object") return null;
  const o = row as Record<string, unknown>;
  const id = typeof o["id"] === "string" ? o["id"].trim() : "";
  const message = typeof o["message"] === "string" ? o["message"].trim() : "";
  if (!id || !message) return null;
  const createdRaw = typeof o["created_at"] === "string" ? Date.parse(o["created_at"]) : NaN;
  const expiresRaw = typeof o["expires_at"] === "string" ? Date.parse(o["expires_at"]) : NaN;
  return {
    id,
    condoId: typeof o["condo_id"] === "string" ? o["condo_id"].trim().slice(0, NOTICE_MAX_CONDO_ID) : "",
    message: message.slice(0, NOTICE_MAX_MESSAGE),
    authorName: typeof o["author_name"] === "string" ? o["author_name"].trim() : "Gerência",
    active: o["active"] !== false,
    createdAt: Number.isFinite(createdRaw) ? createdRaw : Date.now(),
    expiresAt: Number.isFinite(expiresRaw) ? expiresRaw : null,
  };
}

export function isNoticeVisible(notice: TeamNotice, now: number): boolean {
  if (!notice.active) return false;
  if (notice.expiresAt !== null && notice.expiresAt <= now) return false;
  return true;
}

/** Atualiza a trava mestra de mensagens entre operadores para todas as estações. */
export async function setOperatorMessagingEnabled(enabled: boolean): Promise<boolean> {
  const { error } = await supabase
    .from("team_settings")
    .upsert({ id: 1, operator_messaging_enabled: enabled }, { onConflict: "id" });
  return !error;
}

/** Assina em tempo real a configuração central (trava de mensagens entre operadores). */
export function useTeamSettings(enabled = true) {
  const [messagingEnabled, setMessagingEnabled] = useState(true);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = async () => {
      try {
        const { data, error } = await supabase
          .from("team_settings")
          .select("operator_messaging_enabled")
          .eq("id", 1)
          .maybeSingle();
        if (!active || error || !data) return;
        setMessagingEnabled(data.operator_messaging_enabled !== false);
      } catch {
        // Erro temporário de rede; mantém estado atual.
      }
    };
    void load();

    const ch = supabase
      .channel(`team-settings-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "team_settings" }, (payload) => {
        const row = payload.new as Record<string, unknown> | undefined;
        if (active && row && typeof row["operator_messaging_enabled"] === "boolean") {
          setMessagingEnabled(row["operator_messaging_enabled"]);
        }
      })
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(ch);
    };
  }, [enabled]);

  return { messagingEnabled };
}

/** Publica um novo recado no mural da gerência (opcionalmente vinculado a um ID de condomínio). */
export async function publishTeamNotice(input: {
  condoId?: string;
  message: string;
  authorName: string;
  durationHours?: number | null;
}): Promise<TeamNotice | null> {
  const message = input.message.trim().slice(0, NOTICE_MAX_MESSAGE);
  if (!message) return null;
  const condoId = (input.condoId || "").replace(/[^0-9]/g, "").slice(0, NOTICE_MAX_CONDO_ID);
  const expiresAt = input.durationHours && input.durationHours > 0
    ? new Date(Date.now() + input.durationHours * 3600_000).toISOString()
    : null;
  const { data, error } = await supabase
    .from("team_notices")
    .insert({
      condo_id: condoId,
      message,
      author_name: (input.authorName || "Gerência").trim().slice(0, 64),
      active: true,
      expires_at: expiresAt,
    })
    .select()
    .single();
  if (error || !data) return null;
  return parseTeamNotice(data);
}

/** Remove (desativa) um recado do mural da gerência. */
export async function deactivateTeamNotice(id: string): Promise<boolean> {
  if (!id) return false;
  const { error } = await supabase.from("team_notices").update({ active: false }).eq("id", id);
  return !error;
}

/** Assina em tempo real os recados ativos do mural da gerência. */
export function useTeamNotices(enabled = true) {
  const [notices, setNotices] = useState<TeamNotice[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = async () => {
      try {
        const { data, error } = await supabase
          .from("team_notices")
          .select("*")
          .eq("active", true)
          .order("created_at", { ascending: false })
          .limit(30);
        if (!active || error || !data) return;
        const now = Date.now();
        const parsed = data.map(parseTeamNotice).filter((n): n is TeamNotice => !!n && isNoticeVisible(n, now));
        setNotices(parsed);
      } catch {
        // Erro temporário; ressincroniza no próximo evento.
      }
    };
    void load();

    const ch = supabase
      .channel(`team-notices-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "team_notices" }, (payload) => {
        const parsed = parseTeamNotice(payload.new);
        if (!parsed || !active || !isNoticeVisible(parsed, Date.now())) return;
        setNotices((cur) => [parsed, ...cur.filter((n) => n.id !== parsed.id)].slice(0, 30));
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "team_notices" }, (payload) => {
        const parsed = parseTeamNotice(payload.new);
        if (!parsed || !active) return;
        if (!isNoticeVisible(parsed, Date.now())) {
          setNotices((cur) => cur.filter((n) => n.id !== parsed.id));
        } else {
          setNotices((cur) => [parsed, ...cur.filter((n) => n.id !== parsed.id)].slice(0, 30));
        }
      })
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(ch);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const nextExpiry = Math.min(...notices.flatMap((n) => n.expiresAt !== null ? [n.expiresAt] : []));
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(() => setNotices((cur) => cur.filter((n) => isNoticeVisible(n, Date.now()))), Math.min(2147483647, Math.max(0, nextExpiry - Date.now())));
    return () => window.clearTimeout(timer);
  }, [notices, enabled]);

  return notices;
}