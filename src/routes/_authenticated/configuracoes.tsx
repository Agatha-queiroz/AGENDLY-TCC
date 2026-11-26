import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

export const Route = createFileRoute("/_authenticated/configuracoes")({
  head: () => ({
    meta: [
      { title: "Configurações — Agendly" },
      { name: "description", content: "Dados da empresa, horários de funcionamento e equipe." },
      { property: "og:title", content: "Configurações — Agendly" },
      { property: "og:description", content: "Dados da empresa, horários de funcionamento e equipe." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ConfiguracoesPage,
});

function ConfiguracoesPage() {
  const { user } = Route.useRouteContext();
  const queryClient = useQueryClient();

  const [bizName, setBizName] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [openingHours, setOpeningHours] = useState("Seg a Sex, 08:00 - 18:00");
  const [description, setDescription] = useState("");

  const [staffName, setStaffName] = useState("");
  const [staffRole, setStaffRole] = useState("Profissional");

  const { data: business } = useQuery({
    queryKey: ["business", user.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("businesses")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const { data: staff = [] } = useQuery({
    queryKey: ["staff_members"],
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_members").select("*").order("name");
      if (error) throw error;
      return data;
    },
  });

  useEffect(() => {
    if (business) {
      setBizName(business.name);
      setAddress(business.address);
      setPhone(business.phone);
      setOpeningHours(business.opening_hours);
      setDescription(business.description);
    }
  }, [business]);

  const saveBusiness = useMutation({
    mutationFn: async () => {
      const payload = {
        user_id: user.id,
        name: bizName.trim(),
        address: address.trim(),
        phone: phone.trim(),
        opening_hours: openingHours.trim(),
        description: description.trim(),
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase.from("businesses").upsert(payload, { onConflict: "user_id" });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["business"] });
      toast.success("Informações do negócio salvas!");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Erro ao salvar informações."),
  });

  const addStaff = useMutation({
    mutationFn: async () => {
      if (!staffName.trim()) throw new Error("Informe o nome do profissional.");
      const { error } = await supabase.from("staff_members").insert({
        user_id: user.id,
        name: staffName.trim(),
        role: staffRole.trim() || "Profissional",
        is_available: true,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["staff_members"] });
      setStaffName("");
      setStaffRole("Profissional");
      toast.success("Profissional adicionado!");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Erro ao adicionar profissional."),
  });

  const toggleAvailability = useMutation({
    mutationFn: async ({ id, isAvailable }: { id: string; isAvailable: boolean }) => {
      const { error } = await supabase.from("staff_members").update({ is_available: isAvailable }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["staff_members"] }),
  });

  const deleteStaff = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("staff_members").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["staff_members"] });
      toast.success("Profissional removido.");
    },
  });

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-4xl text-plum">Configurações do negócio</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Atualize os dados da sua empresa, horário de funcionamento e disponibilidade da equipe.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-border bg-card p-6 lg:col-span-7">
          <h2 className="font-sans text-lg font-semibold text-plum">Informações da empresa</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveBusiness.mutate();
            }}
            className="mt-5 space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="biz-name">Nome do negócio</Label>
              <Input id="biz-name" value={bizName} onChange={(e) => setBizName(e.target.value)} placeholder="Ex: Studio Harmonia" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="biz-phone">Telefone / WhatsApp</Label>
                <Input id="biz-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(11) 99999-9999" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="biz-hours">Horário de funcionamento</Label>
                <Input id="biz-hours" value={openingHours} onChange={(e) => setOpeningHours(e.target.value)} placeholder="Seg a Sex, 08:00 - 18:00" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="biz-address">Endereço</Label>
              <Input id="biz-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Rua das Flores, 120 - Centro" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="biz-desc">Descrição do negócio</Label>
              <Textarea id="biz-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Conte brevemente sobre os serviços oferecidos..." />
            </div>
            <Button type="submit" disabled={saveBusiness.isPending}>
              {saveBusiness.isPending ? "Salvando..." : "Salvar informações"}
            </Button>
          </form>
        </section>

        <section className="rounded-xl border border-border bg-card p-6 lg:col-span-5">
          <h2 className="font-sans text-lg font-semibold text-plum">Equipe e disponibilidade</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Cadastre profissionais e indique quem está disponível ou ocupado na agenda.
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              addStaff.mutate();
            }}
            className="mt-4 flex flex-col gap-2 sm:flex-row"
          >
            <Input value={staffName} onChange={(e) => setStaffName(e.target.value)} placeholder="Nome do profissional" required />
            <Input value={staffRole} onChange={(e) => setStaffRole(e.target.value)} placeholder="Especialidade" className="sm:w-36" />
            <Button type="submit" size="icon" disabled={addStaff.isPending} aria-label="Adicionar profissional">
              <Plus className="size-4" />
            </Button>
          </form>

          <div className="mt-5 space-y-2.5">
            {staff.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                Nenhum profissional cadastrado ainda.
              </p>
            ) : (
              staff.map((member) => (
                <div key={member.id} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/60 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{member.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{member.role}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5">
                      <Switch
                        checked={member.is_available}
                        onCheckedChange={(checked) => toggleAvailability.mutate({ id: member.id, isAvailable: checked })}
                        aria-label={`Disponibilidade de ${member.name}`}
                      />
                      <span className="text-xs text-muted-foreground">
                        {member.is_available ? "Disponível" : "Ocupado"}
                      </span>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => deleteStaff.mutate(member.id)}
                      aria-label={`Remover ${member.name}`}
                      className="text-destructive hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}