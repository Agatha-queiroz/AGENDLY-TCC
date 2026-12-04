import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Clock,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  Scissors,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import {
  EMPTY_PERMISSIONS,
  PERMISSION_DEFINITIONS,
  WEEKDAYS,
  ensureOwnerBusiness,
  parsePermissions,
  type PermissionKey,
  type PermissionMap,
} from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated/funcionarios")({
  head: () => ({
    meta: [
      { title: "Funcionários e Permissões — Agendly" },
      { name: "description", content: "Gerencie sua equipe, cargos personalizáveis, permissões e jornadas." },
      { property: "og:title", content: "Funcionários e Permissões — Agendly" },
      { property: "og:description", content: "Gerencie sua equipe, cargos personalizáveis, permissões e jornadas." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: FuncionariosPage,
});

type ScheduleRow = {
  day_of_week: number;
  is_working: boolean;
  start_time: string;
  end_time: string;
  break_start: string;
  break_end: string;
};

function defaultWeekSchedule(): ScheduleRow[] {
  return WEEKDAYS.map((d) => ({
    day_of_week: d.value,
    is_working: d.value >= 1 && d.value <= 5,
    start_time: "08:00",
    end_time: "18:00",
    break_start: "12:00",
    break_end: "13:00",
  }));
}

function FuncionariosPage() {
  const { user, access } = Route.useRouteContext();
  const isOwner = access.kind === "owner";
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"staff" | "roles">("staff");
  const [copied, setCopied] = useState(false);

  // Staff modal state
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [staffName, setStaffName] = useState("");
  const [staffEmail, setStaffEmail] = useState("");
  const [staffPhone, setStaffPhone] = useState("");
  const [staffRoleId, setStaffRoleId] = useState("");

  // Role modal state
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [roleName, setRoleName] = useState("");
  const [roleDesc, setRoleDesc] = useState("");
  const [rolePerms, setRolePerms] = useState<PermissionMap>(EMPTY_PERMISSIONS);

  // Services & Schedule modal state
  const [servicesTarget, setServicesTarget] = useState<{ staffId: string; name: string } | null>(null);
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [scheduleTarget, setScheduleTarget] = useState<{ staffId: string; name: string } | null>(null);
  const [weekSchedule, setWeekSchedule] = useState<ScheduleRow[]>(defaultWeekSchedule());

  const { data: business } = useQuery({
    queryKey: ["owner-business", user.id],
    // Only owners may get a business created for them; staff and customers never do.
    enabled: isOwner,
    queryFn: () => ensureOwnerBusiness(user),
  });

  const businessId = business?.id;

  const { data: members = [] } = useQuery({
    queryKey: ["business-members", businessId],
    enabled: Boolean(businessId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("business_members")
        .select("*")
        .eq("business_id", businessId!)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data;
    },
  });

  const { data: staffRows = [] } = useQuery({
    queryKey: ["staff-members", user.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_members").select("*").eq("user_id", user.id);
      if (error) throw error;
      return data;
    },
  });

  const { data: roles = [] } = useQuery({
    queryKey: ["custom-roles", businessId],
    enabled: Boolean(businessId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("custom_roles")
        .select("*")
        .eq("business_id", businessId!)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data;
    },
  });

  const { data: services = [] } = useQuery({
    queryKey: ["services-list", user.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("services").select("*").eq("user_id", user.id).order("name");
      if (error) throw error;
      return data;
    },
  });

  const { data: staffServices = [] } = useQuery({
    queryKey: ["staff-services", businessId],
    enabled: Boolean(businessId),
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_services").select("*").eq("business_id", businessId!);
      if (error) throw error;
      return data;
    },
  });

  const regenerateCodeMutation = useMutation({
    mutationFn: async () => {
      if (!businessId) return;
      const { data: codeData, error: rpcErr } = await supabase.rpc("generate_business_code");
      if (rpcErr) throw rpcErr;
      const { error } = await supabase
        .from("businesses")
        .update({ access_code: String(codeData) })
        .eq("id", businessId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["owner-business", user.id] });
      toast.success("Novo código da empresa gerado!");
    },
    onError: () => toast.error("Não foi possível regenerar o código."),
  });

  const toggleApprovalMutation = useMutation({
    mutationFn: async (requireApproval: boolean) => {
      if (!businessId) return;
      const { error } = await supabase
        .from("businesses")
        .update({ require_staff_approval: requireApproval })
        .eq("id", businessId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["owner-business", user.id] });
      toast.success("Configuração de aprovação atualizada.");
    },
  });

  const saveStaffMutation = useMutation({
    mutationFn: async () => {
      if (!businessId) throw new Error("Empresa não encontrada.");
      if (!staffName.trim() || !staffEmail.trim()) throw new Error("Informe nome e e-mail.");
      const chosenRole = roles.find((r) => r.id === staffRoleId);

      if (editingMemberId) {
        const { error } = await supabase
          .from("business_members")
          .update({
            full_name: staffName.trim(),
            email: staffEmail.trim(),
            phone: staffPhone.trim(),
            custom_role_id: staffRoleId || null,
          })
          .eq("id", editingMemberId);
        if (error) throw error;

        const linkedStaff = staffRows.find((s) => s.member_id === editingMemberId);
        if (linkedStaff) {
          await supabase
            .from("staff_members")
            .update({
              name: staffName.trim(),
              email: staffEmail.trim(),
              phone: staffPhone.trim(),
              role: chosenRole?.name ?? "Profissional",
            })
            .eq("id", linkedStaff.id);
        }
      } else {
        const { data: createdMember, error } = await supabase
          .from("business_members")
          .insert({
            business_id: businessId,
            member_role: "staff",
            custom_role_id: staffRoleId || null,
            full_name: staffName.trim(),
            email: staffEmail.trim(),
            phone: staffPhone.trim(),
            status: "pendente",
          })
          .select("*")
          .single();
        if (error) throw error;

        await supabase.from("staff_members").insert({
          user_id: user.id,
          business_id: businessId,
          member_id: createdMember.id,
          name: staffName.trim(),
          email: staffEmail.trim(),
          phone: staffPhone.trim(),
          role: chosenRole?.name ?? "Profissional",
          status: "pendente",
          is_available: true,
        });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["business-members", businessId] });
      queryClient.invalidateQueries({ queryKey: ["staff-members", user.id] });
      setStaffModalOpen(false);
      toast.success(editingMemberId ? "Funcionário atualizado." : "Funcionário adicionado! Compartilhe o código da empresa para o primeiro acesso.");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Erro ao salvar funcionário."),
  });

  const updateMemberStatusMutation = useMutation({
    mutationFn: async ({ memberId, status }: { memberId: string; status: "ativo" | "inativo" }) => {
      const { error } = await supabase.from("business_members").update({ status }).eq("id", memberId);
      if (error) throw error;
      const linkedStaff = staffRows.find((s) => s.member_id === memberId);
      if (linkedStaff) {
        await supabase
          .from("staff_members")
          .update({ status, is_available: status === "ativo" })
          .eq("id", linkedStaff.id);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["business-members", businessId] });
      queryClient.invalidateQueries({ queryKey: ["staff-members", user.id] });
      toast.success("Situação do funcionário atualizada.");
    },
  });

  const saveRoleMutation = useMutation({
    mutationFn: async () => {
      if (!businessId) throw new Error("Empresa não encontrada.");
      if (!roleName.trim()) throw new Error("Informe o nome do cargo.");
      if (editingRoleId) {
        const { error } = await supabase
          .from("custom_roles")
          .update({ name: roleName.trim(), description: roleDesc.trim(), permissions: rolePerms })
          .eq("id", editingRoleId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("custom_roles").insert({
          business_id: businessId,
          name: roleName.trim(),
          description: roleDesc.trim(),
          permissions: rolePerms,
        });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["custom-roles", businessId] });
      setRoleModalOpen(false);
      toast.success(editingRoleId ? "Cargo atualizado." : "Cargo criado com sucesso!");
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Erro ao salvar cargo."),
  });

  const deleteRoleMutation = useMutation({
    mutationFn: async (roleId: string) => {
      const { error } = await supabase.from("custom_roles").delete().eq("id", roleId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["custom-roles", businessId] });
      toast.success("Cargo removido.");
    },
  });

  async function openServicesModal(member: (typeof members)[number]) {
    if (!businessId) return;
    let staff = staffRows.find((s) => s.member_id === member.id);
    if (!staff) {
      const { data: created } = await supabase
        .from("staff_members")
        .insert({
          user_id: user.id,
          business_id: businessId,
          member_id: member.id,
          name: member.full_name || member.email,
          email: member.email,
          phone: member.phone,
          status: member.status,
        })
        .select("*")
        .single();
      if (created) {
        staff = created;
        queryClient.invalidateQueries({ queryKey: ["staff-members", user.id] });
      }
    }
    if (!staff) return;
    const current = staffServices.filter((ss) => ss.staff_id === staff.id).map((ss) => ss.service_id);
    setSelectedServiceIds(current);
    setServicesTarget({ staffId: staff.id, name: member.full_name || member.email });
  }

  async function saveStaffServices() {
    if (!servicesTarget || !businessId) return;
    await supabase.from("staff_services").delete().eq("staff_id", servicesTarget.staffId);
    if (selectedServiceIds.length > 0) {
      const { error } = await supabase.from("staff_services").insert(
        selectedServiceIds.map((service_id) => ({
          business_id: businessId,
          staff_id: servicesTarget.staffId,
          service_id,
        })),
      );
      if (error) {
        toast.error("Erro ao salvar serviços do profissional.");
        return;
      }
    }
    queryClient.invalidateQueries({ queryKey: ["staff-services", businessId] });
    setServicesTarget(null);
    toast.success("Serviços habilitados atualizados!");
  }

  async function openScheduleModal(member: (typeof members)[number]) {
    if (!businessId) return;
    const staff = staffRows.find((s) => s.member_id === member.id);
    if (!staff) {
      toast.error("Salve os dados do funcionário antes de configurar a jornada.");
      return;
    }
    const { data } = await supabase.from("staff_schedules").select("*").eq("staff_id", staff.id);
    const base = defaultWeekSchedule();
    if (data && data.length > 0) {
      for (const row of data) {
        const idx = base.findIndex((b) => b.day_of_week === row.day_of_week);
        if (idx >= 0) {
          const breaks = Array.isArray(row.breaks) ? (row.breaks as Array<{ start?: string; end?: string }>) : [];
          const firstBreak = breaks[0];
          base[idx] = {
            day_of_week: row.day_of_week,
            is_working: row.is_working,
            start_time: String(row.start_time).slice(0, 5),
            end_time: String(row.end_time).slice(0, 5),
            break_start: firstBreak?.start ?? "",
            break_end: firstBreak?.end ?? "",
          };
        }
      }
    }
    setWeekSchedule(base);
    setScheduleTarget({ staffId: staff.id, name: member.full_name || member.email });
  }

  async function saveSchedule() {
    if (!scheduleTarget || !businessId) return;
    const payload = weekSchedule.map((row) => ({
      business_id: businessId,
      staff_id: scheduleTarget.staffId,
      day_of_week: row.day_of_week,
      is_working: row.is_working,
      start_time: row.start_time,
      end_time: row.end_time,
      breaks: row.break_start && row.break_end ? [{ start: row.break_start, end: row.break_end }] : [],
    }));
    const { error } = await supabase
      .from("staff_schedules")
      .upsert(payload, { onConflict: "staff_id,day_of_week" });
    if (error) {
      toast.error("Erro ao salvar jornada.");
      return;
    }
    setScheduleTarget(null);
    toast.success("Jornada semanal salva!");
  }

  function openAddStaff() {
    setEditingMemberId(null);
    setStaffName("");
    setStaffEmail("");
    setStaffPhone("");
    setStaffRoleId(roles[0]?.id ?? "");
    setStaffModalOpen(true);
  }

  function openEditStaff(member: (typeof members)[number]) {
    setEditingMemberId(member.id);
    setStaffName(member.full_name);
    setStaffEmail(member.email);
    setStaffPhone(member.phone);
    setStaffRoleId(member.custom_role_id ?? "");
    setStaffModalOpen(true);
  }

  function openAddRole() {
    setEditingRoleId(null);
    setRoleName("");
    setRoleDesc("");
    setRolePerms({ ...EMPTY_PERMISSIONS, view_agenda: true });
    setRoleModalOpen(true);
  }

  function openEditRole(role: (typeof roles)[number]) {
    setEditingRoleId(role.id);
    setRoleName(role.name);
    setRoleDesc(role.description);
    setRolePerms(parsePermissions(role.permissions));
    setRoleModalOpen(true);
  }

  async function copyCode() {
    if (!business?.access_code) return;
    await navigator.clipboard.writeText(business.access_code);
    setCopied(true);
    toast.success("Código da empresa copiado!");
    setTimeout(() => setCopied(false), 2000);
  }

  if (!isOwner) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-border bg-card p-8 text-center">
        <h1 className="font-serif text-3xl text-plum">Acesso restrito</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          A gestão da equipe está disponível apenas para o proprietário da empresa.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-mauve">Equipe e acessos</p>
          <h1 className="mt-1 font-display text-4xl text-plum">Funcionários & Permissões</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Gerencie os profissionais da sua empresa, cargos personalizáveis, serviços habilitados e jornadas.
          </p>
        </div>
        {tab === "staff" ? (
          <Button onClick={openAddStaff} className="bg-terracotta text-terracotta-foreground hover:bg-terracotta/90">
            <UserPlus className="mr-2 size-4" />
            Adicionar funcionário
          </Button>
        ) : (
          <Button onClick={openAddRole} className="bg-terracotta text-terracotta-foreground hover:bg-terracotta/90">
            <Plus className="mr-2 size-4" />
            Novo cargo
          </Button>
        )}
      </div>

      {business && (
        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-card p-5 lg:flex-row lg:items-center">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-lavender/40 text-plum">
              <KeyRound className="size-5" />
            </div>
            <div>
              <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
                Código de acesso da empresa
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="font-mono text-xl font-semibold tracking-wider text-plum">
                  {business.access_code ?? "—"}
                </span>
                <Button type="button" variant="outline" size="sm" onClick={copyCode} className="h-8 gap-1.5">
                  {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  {copied ? "Copiado" : "Copiar"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => regenerateCodeMutation.mutate()}
                  disabled={regenerateCodeMutation.isPending}
                  className="h-8 gap-1.5 text-muted-foreground"
                >
                  <RefreshCw className="size-3.5" />
                  Gerar novo
                </Button>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Compartilhe este código para que funcionários vinculem suas contas individuais à empresa.
              </p>
            </div>
          </div>
          <label className="flex items-center gap-3 rounded-xl border border-border bg-ivory px-4 py-3 text-sm">
            <Switch
              checked={Boolean(business.require_staff_approval)}
              onCheckedChange={(checked) => toggleApprovalMutation.mutate(checked)}
            />
            <span className="text-xs text-foreground">Exigir aprovação para novos funcionários</span>
          </label>
        </div>
      )}

      <div className="flex gap-2 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setTab("staff")}
          className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
            tab === "staff" ? "bg-plum text-plum-foreground" : "text-muted-foreground hover:bg-muted"
          }`}
        >
          Funcionários ({members.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("roles")}
          className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
            tab === "roles" ? "bg-plum text-plum-foreground" : "text-muted-foreground hover:bg-muted"
          }`}
        >
          Cargos e Permissões ({roles.length})
        </button>
      </div>

      {tab === "staff" ? (
        <div className="grid gap-4 md:grid-cols-2">
          {members.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-dashed border-border bg-card p-10 text-center">
              <p className="text-sm text-muted-foreground">Nenhum funcionário cadastrado ainda.</p>
            </div>
          ) : (
            members.map((member) => {
              const roleObj = roles.find((r) => r.id === member.custom_role_id);
              const linkedStaff = staffRows.find((s) => s.member_id === member.id);
              const enabledCount = linkedStaff
                ? staffServices.filter((ss) => ss.staff_id === linkedStaff.id).length
                : 0;
              const initials = (member.full_name || member.email || "P")
                .split(" ")
                .map((p) => p[0] ?? "")
                .join("")
                .slice(0, 2)
                .toUpperCase();

              return (
                <div key={member.id} className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-card p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-saffron/30 text-sm font-semibold text-plum">
                        {initials}
                      </div>
                      <div>
                        <p className="font-medium text-foreground">{member.full_name || "Sem nome"}</p>
                        <p className="text-xs text-muted-foreground">{member.email}</p>
                        {member.phone && <p className="text-xs text-muted-foreground">{member.phone}</p>}
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        member.status === "ativo"
                          ? "bg-emerald-100 text-emerald-800"
                          : member.status === "pendente"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {member.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="rounded-md bg-lavender/30 px-2.5 py-1 font-medium text-plum">
                      {member.member_role === "owner" ? "Proprietário" : roleObj?.name ?? "Sem cargo"}
                    </span>
                    <span>• {enabledCount} serviço(s) habilitado(s)</span>
                  </div>

                  {member.member_role !== "owner" && (
                    <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                      <Button type="button" variant="outline" size="sm" onClick={() => openEditStaff(member)}>
                        Editar
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={() => openServicesModal(member)}>
                        <Scissors className="mr-1.5 size-3.5" />
                        Serviços
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={() => openScheduleModal(member)}>
                        <Clock className="mr-1.5 size-3.5" />
                        Jornada
                      </Button>
                      {member.status !== "ativo" ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => updateMemberStatusMutation.mutate({ memberId: member.id, status: "ativo" })}
                        >
                          <UserCheck className="mr-1.5 size-3.5" />
                          Ativar
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="text-destructive"
                          onClick={() => updateMemberStatusMutation.mutate({ memberId: member.id, status: "inativo" })}
                        >
                          <UserX className="mr-1.5 size-3.5" />
                          Desativar
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {roles.map((role) => {
            const perms = parsePermissions(role.permissions);
            const activeLabels = PERMISSION_DEFINITIONS.filter((p) => perms[p.key]).map((p) => p.label);
            return (
              <div key={role.id} className="flex flex-col justify-between gap-4 rounded-2xl border border-border bg-card p-5">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Shield className="size-4 text-mauve" />
                      <h3 className="font-medium text-foreground">{role.name}</h3>
                    </div>
                    <div className="flex gap-1">
                      <Button type="button" variant="ghost" size="sm" onClick={() => openEditRole(role)}>
                        Editar
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-destructive"
                        onClick={() => deleteRoleMutation.mutate(role.id)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </div>
                  {role.description && <p className="mt-1 text-xs text-muted-foreground">{role.description}</p>}
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {activeLabels.length === 0 ? (
                      <span className="text-xs text-muted-foreground">Nenhuma permissão marcada</span>
                    ) : (
                      activeLabels.map((label) => (
                        <span key={label} className="rounded-full bg-lavender/35 px-2.5 py-0.5 text-[11px] text-plum">
                          {label}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add/Edit Staff Dialog */}
      <Dialog open={staffModalOpen} onOpenChange={setStaffModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingMemberId ? "Editar funcionário" : "Adicionar funcionário"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="s-name">Nome completo</Label>
              <Input id="s-name" value={staffName} onChange={(e) => setStaffName(e.target.value)} placeholder="Ana Paula" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="s-email">E-mail</Label>
              <Input id="s-email" type="email" value={staffEmail} onChange={(e) => setStaffEmail(e.target.value)} placeholder="ana@empresa.com" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="s-phone">Telefone</Label>
              <Input id="s-phone" value={staffPhone} onChange={(e) => setStaffPhone(e.target.value)} placeholder="(11) 99999-9999" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="s-role">Cargo</Label>
              <select
                id="s-role"
                value={staffRoleId}
                onChange={(e) => setStaffRoleId(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="">Selecione um cargo</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStaffModalOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={() => saveStaffMutation.mutate()} disabled={saveStaffMutation.isPending}>
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add/Edit Role Dialog */}
      <Dialog open={roleModalOpen} onOpenChange={setRoleModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingRoleId ? "Editar cargo" : "Novo cargo personalizável"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="r-name">Nome do cargo</Label>
              <Input id="r-name" value={roleName} onChange={(e) => setRoleName(e.target.value)} placeholder="Ex: Recepcionista, Gerente" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="r-desc">Descrição</Label>
              <Input id="r-desc" value={roleDesc} onChange={(e) => setRoleDesc(e.target.value)} placeholder="Resumo das responsabilidades" />
            </div>
            <div className="space-y-2">
              <Label>Permissões</Label>
              <div className="grid gap-2 sm:grid-cols-2">
                {PERMISSION_DEFINITIONS.map((perm) => (
                  <label key={perm.key} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border p-2.5 text-xs">
                    <Checkbox
                      checked={rolePerms[perm.key]}
                      onCheckedChange={(checked) =>
                        setRolePerms((prev) => ({ ...prev, [perm.key as PermissionKey]: Boolean(checked) }))
                      }
                    />
                    {perm.label}
                  </label>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRoleModalOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={() => saveRoleMutation.mutate()} disabled={saveRoleMutation.isPending}>
              Salvar cargo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Staff Services Dialog */}
      <Dialog open={Boolean(servicesTarget)} onOpenChange={(open) => !open && setServicesTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Serviços realizados — {servicesTarget?.name}</DialogTitle>
          </DialogHeader>
          <div className="max-h-72 space-y-2 overflow-y-auto py-2">
            {services.length === 0 ? (
              <p className="text-sm text-muted-foreground">Cadastre serviços na aba Serviços primeiro.</p>
            ) : (
              services.map((svc) => (
                <label key={svc.id} className="flex cursor-pointer items-center justify-between rounded-lg border border-border p-3 text-sm">
                  <span className="flex items-center gap-2">
                    <Checkbox
                      checked={selectedServiceIds.includes(svc.id)}
                      onCheckedChange={(checked) =>
                        setSelectedServiceIds((prev) =>
                          checked ? [...prev, svc.id] : prev.filter((id) => id !== svc.id),
                        )
                      }
                    />
                    {svc.name}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">{svc.duration_minutes} min</span>
                </label>
              ))
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setServicesTarget(null)}>
              Cancelar
            </Button>
            <Button onClick={saveStaffServices}>Salvar serviços</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Staff Weekly Schedule Dialog */}
      <Dialog open={Boolean(scheduleTarget)} onOpenChange={(open) => !open && setScheduleTarget(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Jornada semanal — {scheduleTarget?.name}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-2 overflow-y-auto py-2">
            {weekSchedule.map((row, idx) => {
              const dayInfo = WEEKDAYS.find((w) => w.value === row.day_of_week);
              return (
                <div key={row.day_of_week} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2.5 text-xs">
                  <label className="flex w-32 items-center gap-2 font-medium">
                    <Switch
                      checked={row.is_working}
                      onCheckedChange={(checked) =>
                        setWeekSchedule((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, is_working: checked } : item)),
                        )
                      }
                    />
                    {dayInfo?.short}
                  </label>
                  {row.is_working ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        type="time"
                        value={row.start_time}
                        onChange={(e) =>
                          setWeekSchedule((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, start_time: e.target.value } : item)),
                          )
                        }
                        className="h-8 w-28"
                      />
                      <span>às</span>
                      <Input
                        type="time"
                        value={row.end_time}
                        onChange={(e) =>
                          setWeekSchedule((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, end_time: e.target.value } : item)),
                          )
                        }
                        className="h-8 w-28"
                      />
                      <span className="text-muted-foreground">Intervalo:</span>
                      <Input
                        type="time"
                        value={row.break_start}
                        onChange={(e) =>
                          setWeekSchedule((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, break_start: e.target.value } : item)),
                          )
                        }
                        className="h-8 w-28"
                      />
                      <span>–</span>
                      <Input
                        type="time"
                        value={row.break_end}
                        onChange={(e) =>
                          setWeekSchedule((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, break_end: e.target.value } : item)),
                          )
                        }
                        className="h-8 w-28"
                      />
                    </div>
                  ) : (
                    <span className="text-muted-foreground">Sem expediente</span>
                  )}
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setScheduleTarget(null)}>
              Cancelar
            </Button>
            <Button onClick={saveSchedule}>Salvar jornada</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}