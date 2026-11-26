import { createFileRoute } from "@tanstack/react-router";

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
  return (
    <div className="space-y-4">
      <h1 className="font-display text-4xl text-plum">Configurações do negócio</h1>
      <p className="text-sm text-muted-foreground">
        O formulário de informações da empresa, equipe e feriados será concluído assim que houver créditos disponíveis.
      </p>
    </div>
  );
}