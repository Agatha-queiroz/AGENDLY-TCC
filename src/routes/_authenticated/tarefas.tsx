import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Circle, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { formatDateBR, TASK_PRIORITIES, TASK_STATUSES } from "@/lib/agendly";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export const Route = createFileRoute("/_authenticated/tarefas")({
  head: () => ({
    meta: [
      { title: "Tarefas e entregas — Agendly" },
      { name: "description", content: "Organize atividades, prazos e acompanhe entregas." },
      { property: "og:title", content: "Tarefas e entregas — Agendly" },
      { property: "og:description", content: "Organize atividades, prazos e acompanhe entregas." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: TarefasPage,
});

type TaskRow = Tables<"tasks">;

function TarefasPage() {
  const { user } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<string>("todas");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<TaskRow | null>(null);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState("media");
  const [status, setStatus] = useState("pendente");

  const { data: tasks = [] } = useQuery({
    queryKey: ["tasks"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tasks")
        .select("*")
        .order("due_date", { ascending: true, nullsFirst: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  const saveTask = useMutation({
    mutationFn: async () => {
      if (!title.trim()) throw new Error("Informe o título da tarefa.");
      const payload = {
        title: title.trim(),
        description: description.trim(),
        due_date: dueDate || null,
        priority,
        status,
        updated_at: new Date().toISOString(),
      };
      if (editing) {
        const { error } = await supabase.from("tasks").update(payload).eq("id", editing.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("tasks").insert({ ...payload, user_id: user.id });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      toast.success(editing ? "Tarefa atualizada!" : "Tarefa criada!");
      setDialogOpen(false);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Erro ao salvar tarefa."),
  });

  const toggleComplete = useMutation({
    mutationFn: async (task: TaskRow) => {
      const next = task.status === "concluida" ? "pendente" : "concluida";
      const { error } = await supabase.from("tasks").update({ status: next }).eq("id", task.id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["tasks"] }),
  });

  const deleteTask = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("tasks").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      toast.success("Tarefa excluída.");
    },
  });

  function openNew() {
    setEditing(null);
    setTitle("");
    setDescription("");
    setDueDate("");
    setPriority("media");
    setStatus("pendente");
    setDialogOpen(true);
  }

  function openEdit(task: TaskRow) {
    setEditing(task);
    setTitle(task.title);
    setDescription(task.description);
    setDueDate(task.due_date ?? "");
    setPriority(task.priority);
    setStatus(task.status);
    setDialogOpen(true);
  }

  const filtered = filter === "todas" ? tasks : tasks.filter((t) => t.status === filter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl text-plum">Tarefas e entregas</h1>
          <p className="mt-1 text-sm text-muted-foreground">Organize atividades internas, defina prazos e acompanhe o andamento.</p>
        </div>
        <Button onClick={openNew}>
          <Plus className="size-4" />
          Nova tarefa
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { value: "todas", label: "Todas" },
          ...TASK_STATUSES.map((s) => ({ value: s.value, label: s.label })),
        ].map((tab) => (
          <Button
            key={tab.value}
            size="sm"
            variant={filter === tab.value ? "default" : "outline"}
            onClick={() => setFilter(tab.value)}
          >
            {tab.label}
          </Button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card py-14 text-center">
          <p className="text-sm text-muted-foreground">Nenhuma tarefa nesta visualização.</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((task) => {
            const statusMeta = TASK_STATUSES.find((s) => s.value === task.status);
            return (
              <div key={task.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => toggleComplete.mutate(task)}
                    className="mt-0.5 text-muted-foreground hover:text-plum"
                    aria-label={`Alternar conclusão de ${task.title}`}
                  >
                    {task.status === "concluida" ? <CheckCircle2 className="size-5 text-saffron" /> : <Circle className="size-5" />}
                  </button>
                  <div>
                    <p className={`text-sm font-semibold ${task.status === "concluida" ? "line-through text-muted-foreground" : "text-foreground"}`}>
                      {task.title}
                    </p>
                    {task.description && <p className="mt-0.5 text-xs text-muted-foreground">{task.description}</p>}
                    {task.due_date && (
                      <p className="mt-1 font-mono text-xs text-muted-foreground">Prazo: {formatDateBR(task.due_date)}</p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className={statusMeta?.badgeClass}>{statusMeta?.label ?? task.status}</Badge>
                  <Button variant="ghost" size="icon-sm" onClick={() => openEdit(task)} aria-label="Editar tarefa">
                    <Pencil className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => deleteTask.mutate(task.id)}
                    aria-label="Excluir tarefa"
                    className="text-destructive hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-display text-2xl text-plum">
              {editing ? "Editar tarefa" : "Nova tarefa"}
            </DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveTask.mutate();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="task-title">Título</Label>
              <Input id="task-title" value={title} onChange={(e) => setTitle(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-desc">Descrição</Label>
              <Textarea id="task-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="task-due">Prazo</Label>
                <Input id="task-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Prioridade</Label>
                <Select value={priority} onValueChange={setPriority}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {TASK_PRIORITIES.map((p) => (
                      <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Status</Label>
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {TASK_STATUSES.map((s) => (
                      <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancelar</Button>
              <Button type="submit" disabled={saveTask.isPending}>Salvar</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}