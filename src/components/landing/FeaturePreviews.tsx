import { CheckCircle2, Circle, Search } from "lucide-react";

const SHELL = "rounded-3xl border border-border bg-secondary/70 p-6 shadow-sm sm:p-8";

function AgendaHojePreview() {
  const rows = [
    { time: "09:00", name: "Marina Costa", service: "Consultoria", bar: "bg-plum" },
    { time: "10:30", name: "Carlos Mendes", service: "Retorno", bar: "bg-saffron" },
    { time: "13:00", name: "Beatriz Lima", service: "Atendimento", bar: "bg-terracotta" },
  ];

  return (
    <div className={SHELL}>
      <p className="font-display text-3xl text-plum">Hoje</p>
      <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
        24 de junho
      </p>
      <div className="mt-6 space-y-3">
        {rows.map((row) => (
          <div
            key={row.time}
            className="flex items-center gap-4 rounded-xl border border-border/60 bg-card py-3.5 pl-4 pr-3.5"
          >
            <span className={`h-10 w-1.5 shrink-0 rounded-full ${row.bar}`} aria-hidden="true" />
            <span className="font-mono text-sm text-foreground">{row.time}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">{row.name}</p>
              <p className="text-xs text-muted-foreground">{row.service}</p>
            </div>
            <span
              className="size-5 shrink-0 rounded-full border border-border/80"
              aria-hidden="true"
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function EquipePreview() {
  const staff = [
    {
      initials: "AL",
      name: "Ana Lima",
      role: "Design de sobrancelhas",
      status: "Disponível",
      pill: "bg-saffron/35 text-saffron-foreground",
    },
    {
      initials: "RC",
      name: "Rafael Costa",
      role: "Barbearia",
      status: "Atendendo",
      pill: "bg-plum/10 text-plum",
    },
    {
      initials: "JP",
      name: "Julia Prado",
      role: "Estética",
      status: "Folga",
      pill: "bg-muted text-muted-foreground",
    },
  ];

  return (
    <div className={SHELL}>
      <p className="font-display text-3xl text-plum">Equipe</p>
      <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
        hoje · 3 profissionais
      </p>
      <div className="mt-6 space-y-3">
        {staff.map((person) => (
          <div
            key={person.initials}
            className="flex items-center gap-3 rounded-xl border border-border/60 bg-card py-3.5 pl-4 pr-3 sm:gap-4 sm:pr-3.5"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-lavender font-mono text-xs text-lavender-foreground">
              {person.initials}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">{person.name}</p>
              <p className="truncate text-xs text-muted-foreground">{person.role}</p>
            </div>
            <span
              className={`shrink-0 rounded-full px-2.5 py-1 font-mono text-[9px] uppercase tracking-normal sm:px-3 sm:text-[10px] sm:tracking-wider ${person.pill}`}
            >
              {person.status}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function RotinaPreview() {
  const chips = [
    { label: "Confirmados", value: "04", cls: "bg-lavender/45 text-lavender-foreground" },
    { label: "Em andamento", value: "02", cls: "bg-saffron/35 text-saffron-foreground" },
    { label: "Concluídos", value: "07", cls: "bg-plum/10 text-plum" },
  ];
  const tasks = [
    { title: "Confirmar horários de amanhã", due: "Prazo: hoje, 18:00", done: true },
    { title: "Enviar lembretes da semana", due: "Prazo: hoje, 20:00", done: false },
    { title: "Repor insumos da sala 2", due: "Prazo: amanhã", done: false },
  ];

  return (
    <div className={SHELL}>
      <div className="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <span
            key={chip.label}
            className={`rounded-full px-3.5 py-1.5 font-mono text-[10px] uppercase tracking-wider ${chip.cls}`}
          >
            {chip.value} {chip.label}
          </span>
        ))}
      </div>
      <div className="mt-6 space-y-3">
        {tasks.map((task) => (
          <div
            key={task.title}
            className="flex items-start gap-3 rounded-xl border border-border/60 bg-card py-3.5 pl-4 pr-3.5"
          >
            {task.done ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-saffron" />
            ) : (
              <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            )}
            <div className="min-w-0 flex-1">
              <p
                className={`text-sm font-medium ${
                  task.done ? "text-muted-foreground line-through" : "text-foreground"
                }`}
              >
                {task.title}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{task.due}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function HistoricoPreview() {
  const clients = [
    {
      name: "Marina Costa",
      phone: "(11) 98812-4477",
      meta: "8 atendimentos · último em 12/06",
    },
    {
      name: "Carlos Mendes",
      phone: "(11) 99640-2210",
      meta: "3 atendimentos · último em 04/06",
    },
    {
      name: "Beatriz Lima",
      phone: "(11) 97755-0182",
      meta: "5 atendimentos · último em 28/05",
    },
  ];

  return (
    <div className={SHELL}>
      <div className="flex items-center gap-3 rounded-full border border-border/60 bg-card px-4 py-3">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-sm text-muted-foreground">Buscar por nome ou telefone</span>
      </div>
      <div className="mt-5 space-y-3">
        {clients.map((client) => (
          <div
            key={client.phone}
            className="flex items-center gap-4 rounded-xl border border-border/60 bg-card py-3.5 pl-4 pr-3.5"
          >
            <span className="h-10 w-1.5 shrink-0 rounded-full bg-lavender" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">{client.name}</p>
              <p className="font-mono text-[11px] text-muted-foreground">{client.phone}</p>
            </div>
            <p className="hidden shrink-0 text-right text-[11px] text-muted-foreground sm:block">
              {client.meta}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

export { AgendaHojePreview, EquipePreview, HistoricoPreview, RotinaPreview };
