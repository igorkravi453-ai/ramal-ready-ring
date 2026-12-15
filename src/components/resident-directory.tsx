import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Phone, Pencil, Trash2 } from "lucide-react";
import { Modal } from "@/components/softphone-ui";
import { supabase } from "@/integrations/supabase/client";
import { residentInputError, residentLabel, type ResidentContact } from "@/lib/resident-contacts";

const empty = { peer: "", name: "", condo: "", apartment: "" };
const field = "w-full rounded-lg border border-input bg-secondary px-2 py-1.5 text-xs text-foreground";
export function ResidentDirectory({ onClose, onDial, canDial, onAuthorized }: {
  onClose: () => void; onDial: (peer: string) => void; canDial: boolean; onAuthorized: (pin: string) => void;
}) {
  const scope = useId();
  const client = useQueryClient();
  const [pin, setPin] = useState("");
  const [credential, setCredential] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [draft, setDraft] = useState(empty);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const key = ["resident-directory", scope];
  const listing = useQuery({
    queryKey: [...key, search, offset, !!credential], enabled: !!credential, retry: false, gcTime: 0,
    queryFn: async () => {
      const result = await supabase.rpc("list_resident_contacts", { p_pin: credential, p_search: search, p_offset: offset });
      if (result.error) throw new Error("Não foi possível consultar a agenda. Verifique o PIN e a conexão.");
      return result.data;
    },
  });
  const authorize = useMutation({ mutationFn: async () => {
    const result = await supabase.rpc("verify_team_pin", { p_pin: pin });
    if (result.error || result.data !== true) throw new Error("PIN incorreto ou conexão indisponível.");
    return pin;
  }, onSuccess: (value) => { setCredential(value); setPin(""); setError(""); onAuthorized(value); }, onError: (e) => setError(e.message) });
  const save = useMutation({ mutationFn: async () => {
    const validation = residentInputError(draft);
    if (validation) throw new Error(validation);
    const result = await supabase.rpc("save_resident_contact", { p_pin: credential, p_peer: draft.peer, p_name: draft.name, p_condo: draft.condo, p_apartment: draft.apartment });
    if (result.error) throw new Error("Não foi possível salvar. Verifique o PIN e a conexão.");
  }, onSuccess: () => { setEditing(false); setDraft(empty); setError(""); void client.invalidateQueries({ queryKey: key }); void client.invalidateQueries({ queryKey: ["resident-identity"] }); }, onError: (e) => setError(e.message) });
  const remove = useMutation({ mutationFn: async (contact: ResidentContact) => {
    const result = await supabase.rpc("delete_resident_contact", { p_pin: credential, p_peer: contact.peer });
    if (result.error) throw new Error("Não foi possível excluir o contato.");
  }, onSuccess: () => { void client.invalidateQueries({ queryKey: key }); void client.invalidateQueries({ queryKey: ["resident-identity"] }); }, onError: (e) => setError(e.message) });
  return <Modal title="Agenda de moradores" onClose={onClose}>
    {!credential ? <form onSubmit={(e) => { e.preventDefault(); authorize.mutate(); }} className="space-y-2">
      <p className="text-xs text-muted-foreground">Agenda da supervisão e SAC. Cadastro e edição protegidos pelo PIN central.</p>
      <label className="block text-xs">PIN da supervisão<input autoFocus aria-label="PIN da supervisão" type="password" inputMode="numeric" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} className={field} /></label>
      <button disabled={authorize.isPending || !pin} className="w-full rounded-lg bg-primary py-2 text-xs text-primary-foreground disabled:opacity-40">{authorize.isPending ? "Verificando…" : "Abrir agenda"}</button>
    </form> : <>
      <div className="flex gap-1"><input aria-label="Buscar moradores" value={search} maxLength={80} onChange={(e) => { setSearch(e.target.value); setOffset(0); }} placeholder="Nome, condomínio, apto ou ramal" className={field} /><button onClick={() => { setDraft(empty); setEditing(true); setError(""); }} className="shrink-0 rounded-lg bg-primary px-2 text-xs text-primary-foreground">Novo contato</button></div>
      {editing && <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-1.5 rounded-lg border border-border p-2">
        {(["peer", "name", "condo", "apartment"] as const).map((key) => <label key={key} className="block text-[10px]">{{ peer: "Ramal do morador", name: "Nome do morador", condo: "Condomínio", apartment: "Apartamento" }[key]}<input className={field} value={draft[key]} maxLength={key === "peer" ? 32 : key === "apartment" ? 24 : 80} onChange={(e) => setDraft({ ...draft, [key]: key === "peer" ? e.target.value.replace(/\D/g, "") : e.target.value })} /></label>)}
        <div className="flex gap-2"><button disabled={save.isPending} className="rounded bg-primary px-3 py-1 text-xs text-primary-foreground">Salvar contato</button><button type="button" onClick={() => setEditing(false)} className="text-xs text-muted-foreground">Cancelar</button></div>
      </form>}
      {listing.isPending ? <p className="text-xs text-muted-foreground">Carregando agenda…</p> : listing.error ? <p role="alert" className="text-xs text-destructive">{listing.error.message}</p> : <>
        <ul aria-label="Contatos de moradores" className="compact-history max-h-[40vh] divide-y divide-border overflow-y-auto">{listing.data?.map((contact) => <li key={contact.peer} className="flex items-center gap-1 py-1.5">
          <div className="min-w-0 flex-1"><p className="break-words text-xs font-medium">{residentLabel(contact)}</p><p className="text-[10px] text-muted-foreground">{contact.peer}</p></div>
          <button aria-label={`Ligar para ${contact.name}`} disabled={!canDial} onClick={() => onDial(contact.peer)} className="shrink-0 rounded p-1 text-success disabled:opacity-40"><Phone size={13} /></button>
          <button aria-label={`Editar ${contact.name}`} onClick={() => { setDraft(contact); setEditing(true); setError(""); }} className="shrink-0 rounded p-1 text-primary"><Pencil size={13} /></button>
          <button aria-label={`Excluir ${contact.name}`} disabled={remove.isPending} onClick={() => { if (window.confirm(`Excluir ${contact.name} (${contact.peer})?`)) remove.mutate(contact); }} className="shrink-0 rounded p-1 text-destructive"><Trash2 size={13} /></button>
        </li>)}</ul>
        {listing.data?.length === 0 && <p className="py-3 text-center text-xs text-muted-foreground">Nenhum contato encontrado.</p>}
        <div className="flex justify-between text-xs"><button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>Anterior</button><span>Página {Math.floor(offset / 20) + 1}</span><button disabled={(listing.data?.length ?? 0) < 20} onClick={() => setOffset(offset + (listing.data?.length ?? 0))}>Próxima</button></div>
      </>}
    </>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </Modal>;
}