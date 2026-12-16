import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { historyNumber } from "@/lib/softphone";
import type { Tables } from "@/integrations/supabase/types";

export type ResidentContact = Tables<"resident_contacts">;
export function residentPeer(raw: string): string {
  const peer = historyNumber(raw);
  return /^\d{1,32}$/.test(peer) ? peer : "";
}
export function residentLabel(contact: ResidentContact): string {
  return [contact.name, contact.condo, contact.apartment ? `Apto ${contact.apartment}` : ""].filter(Boolean).join(" · ");
}
export function residentInputError(contact: Pick<ResidentContact, "peer" | "name" | "condo" | "apartment">): string {
  if (!/^\d{1,32}$/.test(contact.peer)) return "Informe um ramal de até 32 números.";
  if (!contact.name.trim() || contact.name.trim().length > 80) return "Informe um nome de até 80 caracteres.";
  if (contact.condo.length > 80 || contact.apartment.length > 24) return "Condomínio ou apartamento muito longo.";
  return "";
}

/** Consulta somente o número exato da chamada; nunca lista a agenda nem guarda moradores/PIN no aparelho. */
export function useResidentContact(raw: string): ResidentContact | null {
  const peer = residentPeer(raw);
  const [contact, setContact] = useState<ResidentContact | null>(null);
  useEffect(() => {
    let alive = true;
    setContact(null);
    if (peer) void (async () => {
      try {
        const result = await supabase.rpc("identify_resident_contact", { p_peer: peer });
        if (alive && !result.error) setContact(result.data?.[0] ?? null);
      } catch { /* Calls keep working when directory access is unavailable. */ }
    })();
    return () => { alive = false; };
  }, [peer]);
  return contact?.peer === peer ? contact : null;
}
