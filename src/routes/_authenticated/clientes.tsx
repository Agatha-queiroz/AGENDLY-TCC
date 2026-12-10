import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calendar, Pencil, Phone, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { formatDateBR, formatTimeShort, getStatusMeta, todayISO } from "@/lib/agendly";
import { clientDeletionErrorMessage } from "@/lib/client-errors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export const Route = createFileRoute("/_authenticated/clientes")({
  head: () => ({
    meta: [
      { title: "Clientes — Agendly" },
      { name: "description", content: "Cadastro, busca e histórico de clientes." },
      { property: "og:title", content: "Clientes — Agendly" },
      { property: "og:description", content: "Cadastro, busca e histórico de clientes." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ClientesPage,
});

type ClientRow = Tables<"clients">;

function ClientesPage() {
  const { user } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ClientRow | null>(null);
  const [historyClient, setHistoryClient] = useState<ClientRow | null>(null);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");

  const { data: clients = [] } = useQuery({
    queryKey: ["clients"],
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("*").order("name");
      if (error) throw error;
      return data;
    },
  });

  const { data: clientAppointments = [] } = useQuery({
    queryKey: ["appointments", "client", historyClient?.id],
    enabled: Boolean(historyClient),
    queryFn: async () => {
      if (!historyClient) return [];
      const { data, error } = await supabase
        .from("appointments")
        .select("*, services(name), staff_members(name)")
        .eq("client_id", historyClient.id)
        .order("appointment_date", { ascending: false })
        .order("start_time", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  const saveClient = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error("Informe o nome do cliente.");
      if (editing) {
        const { error } = await supabase
          .from("clients")
          .update({ name: name.trim(), phone: phone.trim(), notes: notes.trim(), updated_at: new Date().toISOString() })
          .eq("id", editing.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("clients")
          .insert({ user_id: user.id, name: name.trim(), phone: phone.trim(), notes: notes.trim() });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["clients"] });
      toast.success(editing ? "Cliente atualizado!" : "Cliente cadastrado!");
      setDialogOpen(false);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Erro ao salvar cliente."),
  });

  const deleteClient = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("clients").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["clients"] });
      toast.success("Cliente excluído.");
    },
    onError: (error) => toast.error(clientDeletionErrorMessage(error)),
  });

  function openNew() {
    setEditing(null);
    setName("");
    setPhone("");
    setNotes("");
    setDialogOpen(true);
  }

  function openEdit(client: ClientRow) {
    setEditing(client);
    setName(client.name);
    setPhone(client.phone);
    setNotes(client.notes);
    setDialogOpen(true);
  }

  const q = search.trim().toLowerCase();
  const filtered = clients.filter(
    (c) => !q || c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q),
  );

  const today = todayISO();
  const futureAppts = clientAppointments.filter((a) => a.appointment_date >= today);
  const pastAppts = clientAppointments.filter((a) => a.appointment_date < today);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl text-plum">Clientes</h1>
          <p className="mt-1 text-sm text-muted-foreground">Gerencie contatos, observações e histórico de atendimentos.</p>
        </div>
        <Button onClick={openNew}>
          <Plus className="size-4" />
          Novo cliente
        </Button>
      </div>

      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por nome ou telefone..."
          className="bg-card pl-9"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card py-14 text-center">
          <p className="text-sm text-muted-foreground">
            {clients.length === 0 ? "Nenhum cliente cadastrado ainda." : "Nenhum cliente encontrado para essa busca."}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((client) => (
            <div key={client.id} className="flex flex-col justify-between rounded-xl border border-border bg-card p-5">
              <div>
                <h2 className="font-sans text-base font-semibold text-plum">{client.name}</h2>
                {client.phone && (
                  <p className="mt-1 flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                    <Phone className="size-3.5 text-saffron" />
                    {client.phone}
                  </p>
                )}
                {client.notes && <p className="mt-3 text-sm text-muted-foreground line-clamp-2">{client.notes}</p>}
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
                <Button variant="ghost" size="sm" onClick={() => setHistoryClient(client)}>
                  <Calendar className="size-3.5" />
                  Histórico
                </Button>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="icon" onClick={() => openEdit(client)} aria-label="Editar cliente">
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => deleteClient.mutate(client.id)}
                    disabled={deleteClient.isPending}
                    aria-label="Excluir cliente"
                    className="text-destructive hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-display text-2xl text-plum">
              {editing ? "Editar cliente" : "Novo cliente"}
            </DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveClient.mutate();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="client-name">Nome completo</Label>
              <Input id="client-name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="client-phone">Telefone</Label>
              <Input id="client-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(11) 99999-9999" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="client-notes">Observações</Label>
              <Textarea id="client-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="Preferências, restrições ou notas..." />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancelar</Button>
              <Button type="submit" disabled={saveClient.isPending}>Salvar</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(historyClient)} onOpenChange={(open) => !open && setHistoryClient(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl text-plum">
              Histórico · {historyClient?.name}
            </DialogTitle>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-5 overflow-y-auto pr-1">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Agendamentos futuros</h3>
              {futureAppts.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">Nenhum agendamento futuro.</p>
              ) : (
                <div className="mt-2 space-y-2">
                  {futureAppts.map((a) => (
                    <div key={a.id} className="flex items-center justify-between rounded-lg border border-border p-3 text-sm">
                      <div>
                        <p className="font-medium text-foreground">{(a.services?.name ?? a.description) || "Atendimento"}</p>
                        <p className="font-mono text-xs text-muted-foreground">
                          {formatDateBR(a.appointment_date)} · {formatTimeShort(a.start_time)} - {formatTimeShort(a.end_time)}
                        </p>
                      </div>
                      <Badge variant="outline" className={getStatusMeta(a.status).badgeClass}>
                        {getStatusMeta(a.status).label}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Atendimentos anteriores</h3>
              {pastAppts.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">Nenhum atendimento anterior registrado.</p>
              ) : (
                <div className="mt-2 space-y-2">
                  {pastAppts.map((a) => (
                    <div key={a.id} className="flex items-center justify-between rounded-lg border border-border bg-muted/40 p-3 text-sm">
                      <div>
                        <p className="font-medium text-foreground">{(a.services?.name ?? a.description) || "Atendimento"}</p>
                        <p className="font-mono text-xs text-muted-foreground">
                          {formatDateBR(a.appointment_date)} · {formatTimeShort(a.start_time)}
                        </p>
                      </div>
                      <Badge variant="outline" className={getStatusMeta(a.status).badgeClass}>
                        {getStatusMeta(a.status).label}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}