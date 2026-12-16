import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const FEEDBACK_MAX_MESSAGE = 1000;
export type FeedbackKind = "improvement" | "problem";
export type SoftphoneFeedback = {
  id: string;
  ext: string;
  operatorName: string;
  kind: FeedbackKind;
  message: string;
  appVersion: string;
  status: "new" | "read";
  createdAt: number;
};

export function feedbackInputError(ext: string, message: string): string {
  if (!ext.trim()) return "Inicie o plantão com um ramal para enviar o feedback.";
  const clean = message.trim();
  if (!clean) return "Escreva sua sugestão ou o problema encontrado.";
  if (clean.length > FEEDBACK_MAX_MESSAGE) return `Use até ${FEEDBACK_MAX_MESSAGE} caracteres.`;
  return "";
}

export function parseSoftphoneFeedback(row: unknown): SoftphoneFeedback | null {
  if (!row || typeof row !== "object") return null;
  const value = row as Record<string, unknown>;
  const id = typeof value["id"] === "string" ? value["id"] : "";
  const ext = typeof value["ext"] === "string" ? value["ext"] : "";
  const kind = value["kind"];
  const status = value["status"];
  const message = typeof value["message"] === "string" ? value["message"].trim() : "";
  if (!id || !ext || (kind !== "improvement" && kind !== "problem") || (status !== "new" && status !== "read") || !message) return null;
  const createdAt = typeof value["created_at"] === "string" ? Date.parse(value["created_at"]) : Date.now();
  return {
    id,
    ext,
    operatorName: typeof value["operator_name"] === "string" ? value["operator_name"] : ext,
    kind,
    message: message.slice(0, FEEDBACK_MAX_MESSAGE),
    appVersion: typeof value["app_version"] === "string" ? value["app_version"] : "",
    status,
    createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
  };
}

export async function submitSoftphoneFeedback(input: {
  ext: string;
  operatorName: string;
  kind: FeedbackKind;
  message: string;
  appVersion: string;
}): Promise<boolean> {
  if (feedbackInputError(input.ext, input.message)) return false;
  const { data, error } = await supabase.rpc("submit_softphone_feedback", {
    p_ext: input.ext.trim(),
    p_operator_name: input.operatorName.trim().slice(0, 64),
    p_kind: input.kind,
    p_message: input.message.trim(),
    p_app_version: input.appVersion.slice(0, 32),
  });
  return !error && typeof data === "string";
}

export function useUnreadSoftphoneFeedback(enabled: boolean) {
  const [unread, setUnread] = useState(0);
  const refresh = useCallback(async () => {
    try {
      const { data, error } = await supabase.rpc("unread_softphone_feedback_count");
      if (!error && typeof data === "number") setUnread(Math.max(0, data));
    } catch {
      // Mantém o último aviso durante uma falha temporária de conexão.
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30_000);
    const channel = supabase
      .channel("softphone-feedback")
      .on("broadcast", { event: "new" }, () => void refresh())
      .subscribe();
    return () => {
      window.clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [enabled, refresh]);

  return { unread, refresh };
}

export async function listSoftphoneFeedback(pin: string): Promise<SoftphoneFeedback[]> {
  const { data, error } = await supabase.rpc("list_softphone_feedback", { p_pin: pin });
  if (error) throw new Error(error.message.includes("PIN") ? "PIN incorreto." : "Não foi possível abrir os feedbacks.");
  return Array.isArray(data) ? data.map(parseSoftphoneFeedback).filter((item): item is SoftphoneFeedback => !!item) : [];
}

export async function markSoftphoneFeedbackRead(pin: string, id: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("mark_softphone_feedback_read", { p_pin: pin, p_id: id });
  return !error && data === true;
}
