import { supabase } from "@/integrations/supabase/client";
export type NoticeRequest = { id: string; operator_ext: string; operator_name: string; condo_id: string; message: string; status: string; created_at: string };
export async function submitNoticeRequest(token: string, condo: string, message: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("submit_notice_request", { p_token: token, p_condo: condo, p_message: message });
  return !error && data === true;
}
export async function listNoticeRequests(pin = "", token?: string): Promise<NoticeRequest[]> {
  const { data, error } = await supabase.rpc("list_notice_requests", { p_pin: pin, ...(token ? { p_token: token } : {}) });
  if (error) throw new Error("Não foi possível consultar as solicitações.");
  return data || [];
}
export async function reviewNoticeRequest(id: string, pin: string, approve: boolean, hours: number): Promise<boolean> {
  const { data, error } = await supabase.rpc("review_notice_request", { p_id: id, p_pin: pin, p_approve: approve, p_hours: hours });
  return !error && data === true;
}
