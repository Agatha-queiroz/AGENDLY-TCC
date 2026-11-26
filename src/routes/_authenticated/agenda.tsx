import { createFileRoute } from "@tanstack/react-router";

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

function AgendaPage() {
  return (
    <div className="space-y-4">
      <h1 className="font-display text-4xl text-plum">Agenda</h1>
      <p className="text-sm text-muted-foreground">
        A visualização completa de agendamentos (Dia, Semana e Mês), equipe e bloqueios de horário será concluída assim que houver créditos disponíveis.
      </p>
    </div>
  );
}