import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { CLOUD_HEARTBEAT_MS, cloudFromRealtime, cloudFromRpc, type CloudPresence, type Presence } from "@/lib/softphone";

export type PublishPayload = {
  ext: string;
  name: string;
  state: Presence;
  reason: string;
  aa: boolean;
  activeCalls: number;
  callsAnswered: number;
};

export async function publishOperatorPresence(p: PublishPayload): Promise<boolean> {
  const ext = p.ext.trim().slice(0, 32);
  if (!ext) return false;
  const { error } = await supabase.from("operator_presence").upsert(
    {
      ext,
      operator_name: (p.name || ext).trim().slice(0, 64),
      state: p.state,
      dnd_reason: p.state === "dnd" ? p.reason.trim().slice(0, 40) : "",
      aa_enabled: p.aa,
      active_calls: p.state === "busy" || p.state === "dnd" ? Math.min(10, Math.max(0, p.activeCalls)) : 0,
      calls_answered: p.state === "offline" ? 0 : Math.min(10000, Math.max(0, Math.round(p.callsAnswered))),
    },
    { onConflict: "ext" },
  );
  return !error;
}

/** Publica mudanças imediatamente e envia heartbeat leve a cada 20 s enquanto em plantão. */
export function useCloudPresencePublisher(payload: PublishPayload | null, offDuty: boolean) {
  const [cloudOk, setCloudOk] = useState<boolean | null>(null);
  const latestRef = useRef<PublishPayload | null>(null);
  latestRef.current = payload;

  useEffect(() => {
    if (!payload?.ext) {
      setCloudOk(null);
      return;
    }
    let cancelled = false;
    const send = () => {
      const current = latestRef.current;
      if (!current?.ext) return;
      publishOperatorPresence(current)
        .then((ok) => { if (!cancelled) setCloudOk(ok); })
        .catch(() => { if (!cancelled) setCloudOk(false); });
    };
    send();
    if (offDuty) return () => { cancelled = true; };
    const timer = setInterval(send, CLOUD_HEARTBEAT_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [payload?.ext, payload?.name, payload?.state, payload?.reason, payload?.aa, payload?.activeCalls, payload?.callsAnswered, offDuty]);

  return cloudOk;
}

/** Assina a tabela operator_presence em tempo real para o painel de auditoria do supervisor. */
export function useCloudPresenceMonitor(enabled: boolean) {
  const [items, setItems] = useState<Record<string, CloudPresence>>({});
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setLive(false);
      return;
    }
    let active = true;
    let subscribedOnce = false;

    const syncAll = async () => {
      try {
        const { data, error } = await supabase.rpc("list_operator_presence_v2");
        if (!active || error) return;
        setItems(cloudFromRpc(data, Date.now()));
      } catch {
        // Erro temporário de rede; o canal Realtime ressincroniza ao reconectar.
      }
    };

    void syncAll();

    const channelName = `operator-presence-${Math.random().toString(36).slice(2)}`;
    const channel = supabase
      .channel(channelName)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "operator_presence" }, (payload) => {
        const parsed = cloudFromRealtime(payload.new, Date.now());
        if (parsed && active) setItems((cur) => ({ ...cur, [parsed.ext]: parsed }));
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "operator_presence" }, (payload) => {
        const parsed = cloudFromRealtime(payload.new, Date.now());
        if (parsed && active) setItems((cur) => ({ ...cur, [parsed.ext]: parsed }));
      })
      .subscribe((status) => {
        if (!active) return;
        const isUp = status === "SUBSCRIBED";
        setLive(isUp);
        if (isUp && subscribedOnce) syncAll();
        if (isUp) subscribedOnce = true;
      });

    return () => {
      active = false;
      setLive(false);
      supabase.removeChannel(channel);
    };
  }, [enabled]);

  return { items, live };
}