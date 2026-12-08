import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarOff, ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { appointmentErrorMessage } from "@/lib/appointment-errors";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import {
  APPOINTMENT_STATUSES,
  formatDateBR,
  formatTimeShort,
  getStatusMeta,
  todayISO,
} from "@/lib/agendly";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export const Route = createFileRoute("/_authenticated/agenda")({
  head: () => ({
    meta: [
      { title: "Agenda — Agendly" },
      { name: "description", content: "Visualize e gerencie seus compromissos e disponibilidade." },
      { property: "og:title", content: "Agenda — Agendly" },
      { property: "og:description", content: "Visualize e gerencie seus compromissos e disponibilidade." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AgendaPage,
});

type ViewMode = "dia" | "semana" | "mes";
type AppointmentWithRelations = Tables<"appointments"> & {
  clients: { name: string; phone: string } | null;
  services: { name: string; duration_minutes: number } | null;
  staff_members: { name: string } | null;
};

const BLOCK_TYPE_LABELS: Record<string, string> = {
  intervalo: "Intervalo",
  feriado: "Feriado",
  folga: "Folga",
};

function toISODate(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseISODate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y ?? 2026, (m ?? 1) - 1, d ?? 1);
}

function addDays(iso: string, delta: number) {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + delta);
  return toISODate(d);
}

function startOfWeek(iso: string) {
  const d = parseISODate(iso);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return toISODate(d);
}

function AgendaPage() {
  const { user } = Route.useRouteContext();
  const queryClient = useQueryClient();

  const [viewMode, setViewMode] = useState<ViewMode>("semana");
  const [anchorDate, setAnchorDate] = useState(todayISO());
  const [selectedStaffId, setSelectedStaffId] = useState<string>("all");

  const [apptDialogOpen, setApptDialogOpen] = useState(false);
  const [editingAppt, setEditingAppt] = useState<AppointmentWithRelations | null>(null);
  const [clientId, setClientId] = useState("");
  const [serviceId, setServiceId] = useState("none");
  const [staffId, setStaffId] = useState("none");
  const [apptDate, setApptDate] = useState(todayISO());
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("10:00");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState("agendado");

  const [blockDialogOpen, setBlockDialogOpen] = useState(false);
  const [blockTitle, setBlockTitle] = useState("");
  const [blockType, setBlockType] = useState("folga");
  const [blockDate, setBlockDate] = useState(todayISO());
  const [blockStaffId, setBlockStaffId] = useState("all");
  const [blockStart, setBlockStart] = useState("");
  const [blockEnd, setBlockEnd] = useState("");

  const range = useMemo(() => {
    if (viewMode === "dia") return { start: anchorDate, end: anchorDate };
    if (viewMode === "semana") {
      const start = startOfWeek(anchorDate);
      return { start, end: addDays(start, 6) };
    }
    const d = parseISODate(anchorDate);
    const start = toISODate(new Date(d.getFullYear(), d.getMonth(), 1));
    const end = toISODate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    return { start, end };
  }, [anchorDate, viewMode]);

  const { data: staff = [] } = useQuery({
    queryKey: ["staff_members"],
    queryFn: async () => {
      const { data, error } = await supabase.from("staff_members").select("*").order("name");
      if (error) throw error;
      return data;
    },
  });

  const { data: clients = [] } = useQuery({
    queryKey: ["clients"],
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("*").order("name");
      if (error) throw error;
      return data;
    },
  });

  const { data: services = [] } = useQuery({
    queryKey: ["services"],
    queryFn: async () => {
      const { data, error } = await supabase.from("services").select("*").order("name");
      if (error) throw error;
      return data;
    },
  });

  const { data: appointments = [] } = useQuery({
    queryKey: ["appointments", "range", range.start, range.end],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("appointments")
        .select("*, clients(name, phone), services(name, duration_minutes), staff_members(name)")
        .gte("appointment_date", range.start)
        .lte("appointment_date", range.end)
        .order("appointment_date", { ascending: true })
        .order("start_time", { ascending: true });
      if (error) throw error;
      return data as AppointmentWithRelations[];
    },
  });

  const { data: timeBlocks = [] } = useQuery({
    queryKey: ["time_blocks", range.start, range.end],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("time_blocks")
        .select("*, staff_members(name)")
        .gte("block_date", range.start)
        .lte("block_date", range.end)
        .order("block_date", { ascending: true });
      if (error) throw error;
      return data;
    },
  });

  const saveAppointment = useMutation({
    mutationFn: async () => {
      if (!clientId) throw new Error("Selecione um cliente.");
      if (!apptDate || !startTime || !endTime) throw new Error("Informe data e horários.");
      if (endTime <= startTime) throw new Error("O horário final deve ser maior que o inicial.");

      const payload = {
        client_id: clientId,
        service_id: serviceId === "none" ? null : serviceId,
        staff_id: staffId === "none" ? null : staffId,
        appointment_date: apptDate,
        start_time: startTime,
        end_time: endTime,
        description: description.trim(),
        status,
        updated_at: new Date().toISOString(),
      };

      if (editingAppt) {
        const { error } = await supabase.from("appointments").update(payload).eq("id", editingAppt.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("appointments").insert({ ...payload, user_id: user.id });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["appointments"] });
      toast.success(editingAppt ? "Agendamento atualizado!" : "Agendamento criado!");
      setApptDialogOpen(false);
    },
    onError: (err) => toast.error(appointmentErrorMessage(err)),
  });

  const updateStatus = useMutation({
    mutationFn: async ({ id, nextStatus }: { id: string; nextStatus: string }) => {
      const { error } = await supabase
        .from("appointments")
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["appointments"] });
      toast.success("Status atualizado.");
    },
  });

  const deleteAppointment = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("appointments").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["appointments"] });
      toast.success("Agendamento excluído.");
    },
  });

  const saveBlock = useMutation({
    mutationFn: async () => {
      if (!blockTitle.trim()) throw new Error("Informe um título para o bloqueio.");
      const { error } = await supabase.from("time_blocks").insert({
        user_id: user.id,
        staff_id: blockStaffId === "all" ? null : blockStaffId,
        title: blockTitle.trim(),
        block_type: blockType,
        block_date: blockDate,
        start_time: blockStart || null,
        end_time: blockEnd || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["time_blocks"] });
      toast.success("Bloqueio registrado na agenda.");
      setBlockDialogOpen(false);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Erro ao salvar bloqueio."),
  });

  const deleteBlock = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("time_blocks").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["time_blocks"] });
      toast.success("Bloqueio removido.");
    },
  });

  function openNewAppt(dateOverride?: string) {
    setEditingAppt(null);
    setClientId("");
    setServiceId("none");
    setStaffId(selectedStaffId !== "all" ? selectedStaffId : "none");
    setApptDate(dateOverride ?? anchorDate);
    setStartTime("09:00");
    setEndTime("10:00");
    setDescription("");
    setStatus("agendado");
    setApptDialogOpen(true);
  }

  function openEditAppt(appt: AppointmentWithRelations) {
    setEditingAppt(appt);
    setClientId(appt.client_id);
    setServiceId(appt.service_id ?? "none");
    setStaffId(appt.staff_id ?? "none");
    setApptDate(appt.appointment_date);
    setStartTime(formatTimeShort(appt.start_time));
    setEndTime(formatTimeShort(appt.end_time));
    setDescription(appt.description);
    setStatus(appt.status);
    setApptDialogOpen(true);
  }

  function shiftPeriod(dir: -1 | 1) {
    if (viewMode === "dia") setAnchorDate((d) => addDays(d, dir));
    else if (viewMode === "semana") setAnchorDate((d) => addDays(d, dir * 7));
    else {
      const d = parseISODate(anchorDate);
      d.setMonth(d.getMonth() + dir);
      setAnchorDate(toISODate(d));
    }
  }

  const visibleAppointments =
    selectedStaffId === "all"
      ? appointments
      : appointments.filter((a) => a.staff_id === selectedStaffId);

  const visibleBlocks =
    selectedStaffId === "all"
      ? timeBlocks
      : timeBlocks.filter((b) => b.staff_id === null || b.staff_id === selectedStaffId);

  const weekDays = useMemo(() => {
    const start = startOfWeek(anchorDate);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [anchorDate]);

  const monthDays = useMemo(() => {
    const d = parseISODate(anchorDate);
    const total = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return Array.from({ length: total }, (_, i) => toISODate(new Date(d.getFullYear(), d.getMonth(), i + 1)));
  }, [anchorDate]);

  const periodLabel = useMemo(() => {
    const d = parseISODate(anchorDate);
    if (viewMode === "dia") {
      return new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "2-digit", month: "long" }).format(d);
    }
    if (viewMode === "semana") {
      return `${formatDateBR(range.start)} — ${formatDateBR(range.end)}`;
    }
    return new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(d);
  }, [anchorDate, range.end, range.start, viewMode]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl text-plum">Agenda</h1>
          <p className="mt-1 text-sm text-muted-foreground">Gerencie compromissos, disponibilidade da equipe e folgas.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => { setBlockTitle(""); setBlockDate(anchorDate); setBlockDialogOpen(true); }}>
            <CalendarOff className="size-4" />
            Folga / Feriado
          </Button>
          <Button onClick={() => openNewAppt()}>
            <Plus className="size-4" />
            Novo agendamento
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setAnchorDate(todayISO())}>Hoje</Button>
          <Button variant="ghost" size="icon" onClick={() => shiftPeriod(-1)} aria-label="Período anterior">
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => shiftPeriod(1)} aria-label="Próximo período">
            <ChevronRight className="size-4" />
          </Button>
          <span className="ml-1 font-mono text-xs font-medium capitalize text-plum sm:text-sm">{periodLabel}</span>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-muted p-1">
          {(["dia", "semana", "mes"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors ${
                viewMode === mode ? "bg-lavender text-lavender-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {mode === "mes" ? "Mês" : mode}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <aside className="space-y-4 rounded-xl border border-border bg-card p-4 lg:col-span-3">
          <h2 className="font-sans text-sm font-semibold text-plum">Profissionais</h2>
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => setSelectedStaffId("all")}
              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                selectedStaffId === "all" ? "bg-lavender/50 font-medium text-plum" : "hover:bg-muted"
              }`}
            >
              <span>Toda a equipe</span>
              <span className="font-mono text-xs text-muted-foreground">{staff.length}</span>
            </button>
            {staff.map((member) => (
              <button
                key={member.id}
                type="button"
                onClick={() => setSelectedStaffId(member.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                  selectedStaffId === member.id ? "bg-lavender/50 font-medium text-plum" : "hover:bg-muted"
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{member.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{member.role}</p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    member.is_available ? "bg-emerald-500/15 text-emerald-800" : "bg-saffron/30 text-saffron-foreground"
                  }`}
                >
                  {member.is_available ? "Disponível" : "Ocupado"}
                </span>
              </button>
            ))}
            {staff.length === 0 && (
              <p className="text-xs text-muted-foreground">Cadastre profissionais em Configurações para filtrar por equipe.</p>
            )}
          </div>
        </aside>

        <div className="space-y-4 lg:col-span-9">
          {visibleBlocks.length > 0 && (
            <div className="rounded-xl border border-saffron/40 bg-saffron/10 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-saffron-foreground">
                Intervalos, feriados e folgas no período
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {visibleBlocks.map((b) => (
                  <div key={b.id} className="inline-flex items-center gap-2 rounded-lg border border-saffron/40 bg-card px-3 py-1.5 text-xs">
                    <span className="font-semibold text-plum">{BLOCK_TYPE_LABELS[b.block_type] ?? b.block_type}:</span>
                    <span>{b.title}</span>
                    <span className="font-mono text-muted-foreground">
                      {formatDateBR(b.block_date)}
                      {b.start_time && b.end_time ? ` (${formatTimeShort(b.start_time)}-${formatTimeShort(b.end_time)})` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() => deleteBlock.mutate(b.id)}
                      className="text-muted-foreground hover:text-destructive"
                      aria-label="Remover bloqueio"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {viewMode === "dia" && (
            <div className="rounded-xl border border-border bg-card p-5">
              {visibleAppointments.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted-foreground">
                  Nenhum agendamento para {formatDateBR(anchorDate)}.
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {visibleAppointments.map((appt) => {
                    const meta = getStatusMeta(appt.status);
                    return (
                      <div key={appt.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                        <div className="flex items-center gap-4">
                          <div className="w-20 shrink-0 border-r border-saffron/60 pr-3 font-mono text-xs">
                            <p className="font-semibold text-plum">{formatTimeShort(appt.start_time)}</p>
                            <p className="text-muted-foreground">{formatTimeShort(appt.end_time)}</p>
                          </div>
                          <div>
                            <p className="text-sm font-semibold text-foreground">{appt.clients?.name ?? "Cliente"}</p>
                            <p className="text-xs text-muted-foreground">
                              {(appt.services?.name ?? appt.description) || "Atendimento"}
                              {appt.staff_members?.name ? ` · ${appt.staff_members.name}` : ""}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Select value={appt.status} onValueChange={(nextStatus) => updateStatus.mutate({ id: appt.id, nextStatus })}>
                            <SelectTrigger className="h-8 w-40 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {APPOINTMENT_STATUSES.map((s) => (
                                <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Button variant="ghost" size="icon" onClick={() => openEditAppt(appt)} aria-label="Editar agendamento">
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => deleteAppointment.mutate(appt.id)}
                            aria-label="Excluir agendamento"
                            className="text-destructive hover:text-destructive"
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                        <Badge variant="outline" className={`hidden ${meta.badgeClass}`}>{meta.label}</Badge>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {viewMode === "semana" && (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-7">
              {weekDays.map((dayIso) => {
                const dayAppts = visibleAppointments.filter((a) => a.appointment_date === dayIso);
                const d = parseISODate(dayIso);
                const isToday = dayIso === todayISO();
                return (
                  <div
                    key={dayIso}
                    className={`flex min-h-56 flex-col rounded-xl border p-3 ${
                      isToday ? "border-saffron bg-card" : "border-border bg-card/80"
                    }`}
                  >
                    <div className="mb-2 flex items-center justify-between border-b border-border pb-2">
                      <div>
                        <p className="text-[11px] uppercase text-muted-foreground">
                          {new Intl.DateTimeFormat("pt-BR", { weekday: "short" }).format(d)}
                        </p>
                        <p className={`font-mono text-sm font-semibold ${isToday ? "text-saffron" : "text-plum"}`}>
                          {String(d.getDate()).padStart(2, "0")}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openNewAppt(dayIso)}
                        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-plum"
                        aria-label={`Novo agendamento em ${formatDateBR(dayIso)}`}
                      >
                        <Plus className="size-3.5" />
                      </button>
                    </div>
                    <div className="space-y-2">
                      {dayAppts.map((appt) => (
                        <button
                          key={appt.id}
                          type="button"
                          onClick={() => openEditAppt(appt)}
                          className={`w-full rounded-lg p-2 text-left text-xs transition-opacity hover:opacity-90 ${
                            appt.status === "em_andamento"
                              ? "bg-saffron text-saffron-foreground"
                              : "bg-lavender/55 text-lavender-foreground"
                          }`}
                        >
                          <p className="font-mono text-[10px] font-semibold">
                            {formatTimeShort(appt.start_time)} - {formatTimeShort(appt.end_time)}
                          </p>
                          <p className="mt-0.5 truncate font-semibold">{appt.clients?.name ?? "Cliente"}</p>
                          <p className="truncate opacity-80">{(appt.services?.name ?? appt.description) || "Atendimento"}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {viewMode === "mes" && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-7">
              {monthDays.map((dayIso) => {
                const count = visibleAppointments.filter((a) => a.appointment_date === dayIso).length;
                const hasBlock = visibleBlocks.some((b) => b.block_date === dayIso);
                const d = parseISODate(dayIso);
                return (
                  <button
                    key={dayIso}
                    type="button"
                    onClick={() => {
                      setAnchorDate(dayIso);
                      setViewMode("dia");
                    }}
                    className={`flex min-h-20 flex-col justify-between rounded-lg border p-2.5 text-left transition-colors hover:border-plum ${
                      dayIso === todayISO() ? "border-saffron bg-card" : "border-border bg-card"
                    }`}
                  >
                    <span className="font-mono text-xs font-semibold text-plum">{String(d.getDate()).padStart(2, "0")}</span>
                    <div className="space-y-1">
                      {count > 0 && (
                        <span className="inline-block rounded bg-lavender/60 px-1.5 py-0.5 font-mono text-[10px] text-plum">
                          {count} agend.
                        </span>
                      )}
                      {hasBlock && (
                        <span className="block rounded bg-saffron/30 px-1.5 py-0.5 text-[10px] text-saffron-foreground">
                          Bloqueio
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <Dialog open={apptDialogOpen} onOpenChange={setApptDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl text-plum">
              {editingAppt ? "Editar agendamento" : "Novo agendamento"}
            </DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveAppointment.mutate();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label>Cliente</Label>
              <Select value={clientId} onValueChange={setClientId}>
                <SelectTrigger><SelectValue placeholder="Selecione um cliente" /></SelectTrigger>
                <SelectContent>
                  {clients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {clients.length === 0 && (
                <p className="text-xs text-destructive">Cadastre ao menos um cliente na aba Clientes primeiro.</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Serviço</Label>
                <Select value={serviceId} onValueChange={setServiceId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Sem serviço específico</SelectItem>
                    {services.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Profissional</Label>
                <Select value={staffId} onValueChange={setStaffId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Não atribuído</SelectItem>
                    {staff.map((m) => (
                      <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="appt-date">Data</Label>
                <Input id="appt-date" type="date" value={apptDate} onChange={(e) => setApptDate(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="appt-start">Início</Label>
                <Input id="appt-start" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="appt-end">Término</Label>
                <Input id="appt-end" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Status</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {APPOINTMENT_STATUSES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="appt-desc">Descrição / observações</Label>
              <Textarea id="appt-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
            </div>

            <div className="flex justify-between gap-2">
              {editingAppt ? (
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => {
                    deleteAppointment.mutate(editingAppt.id);
                    setApptDialogOpen(false);
                  }}
                >
                  Excluir
                </Button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => setApptDialogOpen(false)}>Cancelar</Button>
                <Button type="submit" disabled={saveAppointment.isPending || clients.length === 0}>Salvar</Button>
              </div>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={blockDialogOpen} onOpenChange={setBlockDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-display text-2xl text-plum">Novo intervalo, feriado ou folga</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveBlock.mutate();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="block-title">Título</Label>
              <Input id="block-title" value={blockTitle} onChange={(e) => setBlockTitle(e.target.value)} placeholder="Almoço, Feriado nacional, Folga..." required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Tipo</Label>
                <Select value={blockType} onValueChange={setBlockType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="intervalo">Intervalo</SelectItem>
                    <SelectItem value="folga">Folga</SelectItem>
                    <SelectItem value="feriado">Feriado</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Profissional</Label>
                <Select value={blockStaffId} onValueChange={setBlockStaffId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Toda a empresa</SelectItem>
                    {staff.map((m) => (
                      <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="block-date">Data</Label>
                <Input id="block-date" type="date" value={blockDate} onChange={(e) => setBlockDate(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="block-start">Início (opcional)</Label>
                <Input id="block-start" type="time" value={blockStart} onChange={(e) => setBlockStart(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="block-end">Fim (opcional)</Label>
                <Input id="block-end" type="time" value={blockEnd} onChange={(e) => setBlockEnd(e.target.value)} />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setBlockDialogOpen(false)}>Cancelar</Button>
              <Button type="submit" disabled={saveBlock.isPending}>Salvar bloqueio</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}