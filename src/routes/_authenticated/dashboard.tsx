import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, Circle, Plus } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { formatDateBR, formatTimeShort, getStatusMeta, todayISO } from "@/lib/agendly";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — Agendly" },
      { name: "description", content: "Resumo da sua rotina profissional no Agendly." },
      { property: "og:title", content: "Dashboard — Agendly" },
      { property: "og:description", content: "Resumo da sua rotina profissional no Agendly." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: DashboardPage,
});

function DashboardPage() {
  const { user } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const today = todayISO();

  const firstName =
    ((user.user_metadata?.["full_name"] as string | undefined) || user.email?.split("@")[0] || "Profissional").split(" ")[0];

  const { data: appointments = [] } = useQuery({
    queryKey: ["appointments", "dashboard", today],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("appointments")
        .select("*, clients(name, phone), services(name), staff_members(name)")
        .gte("appointment_date", today)
        .order("appointment_date", { ascending: true })
        .order("start_time", { ascending: true })
        .limit(25);
      if (error) throw error;
      return data;
    },
  });

  const { data: tasks = [] } = useQuery({
    queryKey: ["tasks", "dashboard"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tasks")
        .select("*")
        .neq("status", "concluida")
        .order("due_date", { ascending: true, nullsFirst: false })
        .limit(6);
      if (error) throw error;
      return data;
    },
  });

  const toggleTask = useMutation({
    mutationFn: async (taskId: string) => {
      const { error } = await supabase.from("tasks").update({ status: "concluida" }).eq("id", taskId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      toast.success("Tarefa concluída!");
    },
  });

  const todayAppointments = appointments.filter((a) => a.appointment_date === today);
  const completedToday = todayAppointments.filter((a) => a.status === "concluido").length;
  const pendingToday = todayAppointments.filter((a) => a.status === "agendado" || a.status === "confirmado" || a.status === "em_andamento").length;
  const canceledToday = todayAppointments.filter((a) => a.status === "cancelado" || a.status === "nao_compareceu").length;

  const formattedToday = new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "long",
  }).format(new Date());

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl text-plum">Olá, {firstName}!</h1>
          <p className="mt-1 text-sm text-muted-foreground">Aqui está um resumo do seu dia.</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="rounded-lg border border-border bg-card px-3.5 py-2 font-mono text-xs text-muted-foreground">
            Hoje, {formattedToday}
          </span>
          <Button asChild size="sm">
            <Link to="/agenda">
              <Plus className="size-4" />
              Novo agendamento
            </Link>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl bg-plum p-5 text-plum-foreground">
          <p className="text-xs text-plum-foreground/75">Agendamentos</p>
          <p className="mt-3 font-mono text-4xl font-semibold">{String(todayAppointments.length).padStart(2, "0")}</p>
          <p className="mt-1 text-xs text-plum-foreground/65">hoje</p>
        </div>
        <div className="rounded-xl bg-saffron p-5 text-saffron-foreground">
          <p className="text-xs text-saffron-foreground/80">Concluídos</p>
          <p className="mt-3 font-mono text-4xl font-semibold">{String(completedToday).padStart(2, "0")}</p>
          <p className="mt-1 text-xs text-saffron-foreground/75">hoje</p>
        </div>
        <div className="rounded-xl bg-lavender p-5 text-lavender-foreground">
          <p className="text-xs text-lavender-foreground/80">Pendentes</p>
          <p className="mt-3 font-mono text-4xl font-semibold">{String(pendingToday).padStart(2, "0")}</p>
          <p className="mt-1 text-xs text-lavender-foreground/75">hoje</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-5 text-foreground">
          <p className="text-xs text-muted-foreground">Cancelados</p>
          <p className="mt-3 font-mono text-4xl font-semibold">{String(canceledToday).padStart(2, "0")}</p>
          <p className="mt-1 text-xs text-muted-foreground">hoje</p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-border bg-card p-6 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="font-sans text-lg font-semibold text-plum">Próximos compromissos</h2>
            <Link to="/agenda" className="inline-flex items-center gap-1 text-xs font-medium text-plum hover:underline">
              Ver agenda completa
              <ArrowRight className="size-3.5" />
            </Link>
          </div>

          {appointments.length === 0 ? (
            <div className="mt-6 rounded-lg border border-dashed border-border py-10 text-center">
              <p className="text-sm text-muted-foreground">Nenhum compromisso agendado a partir de hoje.</p>
              <Button asChild variant="outline" size="sm" className="mt-3">
                <Link to="/agenda">Criar primeiro agendamento</Link>
              </Button>
            </div>
          ) : (
            <div className="mt-4 divide-y divide-border">
              {appointments.slice(0, 6).map((appt) => {
                const status = getStatusMeta(appt.status);
                return (
                  <div key={appt.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                    <div className="flex items-center gap-4">
                      <div className="w-16 shrink-0 border-r border-saffron/60 pr-3 font-mono text-xs">
                        <p className="font-semibold text-plum">{formatTimeShort(appt.start_time)}</p>
                        <p className="text-muted-foreground">{formatTimeShort(appt.end_time)}</p>
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-foreground">{appt.clients?.name ?? "Cliente"}</p>
                        <p className="text-xs text-muted-foreground">
                          {(appt.services?.name ?? appt.description) || "Atendimento"}
                          {appt.appointment_date !== today ? ` · ${formatDateBR(appt.appointment_date)}` : ""}
                        </p>
                      </div>
                    </div>
                    <Badge variant="outline" className={status.badgeClass}>
                      {status.label}
                    </Badge>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-border bg-card p-6 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="font-sans text-lg font-semibold text-plum">Tarefas pendentes</h2>
            <Link to="/tarefas" className="inline-flex items-center gap-1 text-xs font-medium text-plum hover:underline">
              Ver todas
              <ArrowRight className="size-3.5" />
            </Link>
          </div>

          {tasks.length === 0 ? (
            <div className="mt-6 rounded-lg border border-dashed border-border py-10 text-center">
              <p className="text-sm text-muted-foreground">Nenhuma tarefa pendente no momento.</p>
              <Button asChild variant="outline" size="sm" className="mt-3">
                <Link to="/tarefas">Adicionar tarefa</Link>
              </Button>
            </div>
          ) : (
            <div className="mt-4 space-y-2.5">
              {tasks.map((task) => (
                <div key={task.id} className="flex items-start justify-between gap-3 rounded-lg border border-border bg-background/60 p-3">
                  <button
                    type="button"
                    onClick={() => toggleTask.mutate(task.id)}
                    className="mt-0.5 text-muted-foreground transition-colors hover:text-plum"
                    aria-label={`Concluir ${task.title}`}
                  >
                    {task.status === "concluida" ? <CheckCircle2 className="size-4 text-saffron" /> : <Circle className="size-4" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">{task.title}</p>
                    {task.due_date && (
                      <p className="mt-0.5 font-mono text-xs text-muted-foreground">Prazo: {formatDateBR(task.due_date)}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}