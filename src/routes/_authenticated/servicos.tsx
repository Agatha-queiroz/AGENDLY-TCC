import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { formatBRL } from "@/lib/agendly";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export const Route = createFileRoute("/_authenticated/servicos")({
  head: () => ({
    meta: [
      { title: "Serviços — Agendly" },
      { name: "description", content: "Gerencie seu catálogo de serviços, durações e preços." },
      { property: "og:title", content: "Serviços — Agendly" },
      { property: "og:description", content: "Gerencie seu catálogo de serviços, durações e preços." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ServicosPage,
});

type ServiceRow = Tables<"services">;

function ServicosPage() {
  const { user } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ServiceRow | null>(null);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [duration, setDuration] = useState("60");

  const { data: services = [] } = useQuery({
    queryKey: ["services"],
    queryFn: async () => {
      const { data, error } = await supabase.from("services").select("*").order("name");
      if (error) throw error;
      return data;
    },
  });

  const saveService = useMutation({
    mutationFn: async () => {
      const parsedPrice = Number(price.replace(",", "."));
      const parsedDuration = Number(duration);
      if (!name.trim()) throw new Error("Informe o nome do serviço.");
      if (!Number.isFinite(parsedPrice) || parsedPrice < 0) throw new Error("Informe um preço válido.");
      if (!Number.isFinite(parsedDuration) || parsedDuration <= 0) throw new Error("Informe uma duração válida.");

      if (editing) {
        const { error } = await supabase
          .from("services")
          .update({ name: name.trim(), description: description.trim(), price: parsedPrice, duration_minutes: parsedDuration })
          .eq("id", editing.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("services")
          .insert({ user_id: user.id, name: name.trim(), description: description.trim(), price: parsedPrice, duration_minutes: parsedDuration });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["services"] });
      toast.success(editing ? "Serviço atualizado!" : "Serviço cadastrado!");
      setDialogOpen(false);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Erro ao salvar serviço."),
  });

  const deleteService = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("services").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["services"] });
      toast.success("Serviço removido.");
    },
  });

  function openNew() {
    setEditing(null);
    setName("");
    setDescription("");
    setPrice("");
    setDuration("60");
    setDialogOpen(true);
  }

  function openEdit(service: ServiceRow) {
    setEditing(service);
    setName(service.name);
    setDescription(service.description);
    setPrice(String(service.price));
    setDuration(String(service.duration_minutes));
    setDialogOpen(true);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl text-plum">Serviços</h1>
          <p className="mt-1 text-sm text-muted-foreground">Cadastre e organize seu catálogo de serviços e valores.</p>
        </div>
        <Button onClick={openNew}>
          <Plus className="size-4" />
          Novo serviço
        </Button>
      </div>

      {services.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card py-14 text-center">
          <p className="text-sm text-muted-foreground">Nenhum serviço cadastrado ainda.</p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {services.map((service) => (
            <div key={service.id} className="flex flex-col justify-between rounded-xl border border-border bg-card p-5">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <h2 className="font-sans text-base font-semibold text-plum">{service.name}</h2>
                  <span className="font-mono text-sm font-semibold text-plum">{formatBRL(service.price)}</span>
                </div>
                <p className="mt-1.5 flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                  <Clock className="size-3.5 text-saffron" />
                  {service.duration_minutes} min
                </p>
                {service.description && (
                  <p className="mt-3 text-sm text-muted-foreground">{service.description}</p>
                )}
              </div>
              <div className="mt-4 flex justify-end gap-1 border-t border-border pt-3">
                <Button variant="ghost" size="icon-sm" onClick={() => openEdit(service)} aria-label="Editar serviço">
                  <Pencil className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => deleteService.mutate(service.id)}
                  aria-label="Excluir serviço"
                  className="text-destructive hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-display text-2xl text-plum">
              {editing ? "Editar serviço" : "Novo serviço"}
            </DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveService.mutate();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="service-name">Nome do serviço</Label>
              <Input id="service-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Massagem relaxante" required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="service-price">Preço (R$)</Label>
                <Input id="service-price" type="number" step="0.01" min="0" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="120.00" required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="service-duration">Duração (min)</Label>
                <Input id="service-duration" type="number" min="5" step="5" value={duration} onChange={(e) => setDuration(e.target.value)} required />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="service-desc">Descrição</Label>
              <Textarea id="service-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Detalhes do serviço..." />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancelar</Button>
              <Button type="submit" disabled={saveService.isPending}>Salvar</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}