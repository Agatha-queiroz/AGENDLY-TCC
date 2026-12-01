import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDown, ArrowRight, Bell, BarChart3, CalendarDays, Users } from "lucide-react";
import { AgendlyLogo } from "@/components/AgendlyLogo";
import {
  AgendaHojePreview,
  EquipePreview,
  HistoricoPreview,
  RotinaPreview,
} from "@/components/landing/FeaturePreviews";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Agendly — Seu tempo merece atenção" },
      {
        name: "description",
        content: "Organize sua rotina, gerencie sua equipe e ofereça a melhor experiência para seus clientes com o Agendly.",
      },
      { property: "og:title", content: "Agendly — Seu tempo merece atenção" },
      {
        property: "og:description",
        content: "Organize sua rotina, gerencie sua equipe e ofereça a melhor experiência para seus clientes com o Agendly.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const HIGHLIGHTS = [
  {
    icon: CalendarDays,
    title: "Agenda inteligente",
    description: "Visualize e gerencie seus compromissos por dia, semana ou mês com facilidade.",
  },
  {
    icon: Users,
    title: "Sua equipe organizada",
    description: "Veja a disponibilidade de cada profissional, folgas, intervalos e feriados.",
  },
  {
    icon: Bell,
    title: "Rotina sob controle",
    description: "Acompanhe compromissos confirmados, em andamento, concluídos e tarefas pendentes.",
  },
  {
    icon: BarChart3,
    title: "Histórico completo",
    description: "Consulte clientes, serviços realizados e atendimentos futuros em um só lugar.",
  },
];

const FEATURES = [
  {
    title: "Agenda inteligente",
    description:
      "Organize horários, bloqueios e encaixes em uma visualização clara e flexível — dia, semana ou mês.",
    Preview: AgendaHojePreview,
  },
  {
    title: "Sua equipe organizada",
    description:
      "Veja a disponibilidade de cada profissional, folgas, intervalos e feriados em tempo real.",
    Preview: EquipePreview,
  },
  {
    title: "Rotina sob controle",
    description:
      "Acompanhe compromissos confirmados, em andamento e concluídos, com as tarefas do dia sempre à vista.",
    Preview: RotinaPreview,
  },
  {
    title: "Histórico completo",
    description:
      "Busque clientes por nome ou telefone e consulte atendimentos futuros e anteriores em um só lugar.",
    Preview: HistoricoPreview,
  },
];

function Index() {
  const [isSignedIn, setIsSignedIn] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setIsSignedIn(Boolean(data.session)));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setIsSignedIn(Boolean(session));
    });
    return () => subscription.unsubscribe();
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border/60 bg-card/80 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link to="/" aria-label="Agendly início">
            <AgendlyLogo />
          </Link>
          <nav className="hidden items-center gap-8 text-sm text-muted-foreground md:flex">
            <a href="#recursos" className="transition-colors hover:text-plum">Recursos</a>
            <a href="#funcionalidades" className="transition-colors hover:text-plum">Funcionalidades</a>
            <a href="#comecar" className="transition-colors hover:text-plum">Começar</a>
          </nav>
          <div className="flex items-center gap-3">
            {isSignedIn ? (
              <Link
                to="/dashboard"
                className="inline-flex items-center gap-2 rounded-lg bg-terracotta px-4 py-2 text-sm font-medium text-terracotta-foreground transition-opacity hover:opacity-90"
              >
                Ir para o painel
                <ArrowRight className="size-4" />
              </Link>
            ) : (
              <>
                <Link
                  to="/auth"
                  className="px-3 py-2 text-sm font-medium text-plum transition-opacity hover:opacity-75"
                >
                  Entrar
                </Link>
                <Link
                  to="/auth"
                  className="inline-flex items-center rounded-lg bg-terracotta px-4 py-2 text-sm font-medium text-terracotta-foreground transition-opacity hover:opacity-90"
                >
                  Começar agora
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section
          className="relative overflow-hidden px-6 py-16 md:py-24"
          style={{
            background:
              "radial-gradient(circle at 12% 35%, color-mix(in oklab, var(--lavender) 32%, transparent), transparent 45%), radial-gradient(circle at 88% 30%, color-mix(in oklab, var(--saffron) 22%, transparent), transparent 45%), var(--card)",
          }}
        >
          <div className="mx-auto flex max-w-5xl flex-col items-center text-center">
            <div className="inline-flex items-center gap-2.5 rounded-full border border-mauve/25 bg-lavender/25 px-4 py-1.5 font-mono text-[11px] uppercase tracking-[0.18em] text-plum">
              <span className="h-px w-4 bg-mauve/60" aria-hidden="true" />
              Plataforma de gestão de agendamentos
            </div>

            <h1 className="mt-7 font-display text-6xl leading-[0.98] tracking-tight text-foreground sm:text-7xl md:text-8xl">
              Sua agenda organizada.
              <br />
              Seu negócio em <span className="italic text-mauve">movimento.</span>
            </h1>

            <p className="mt-6 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
              Centralize horários, clientes, serviços e equipe em uma agenda online simples de usar — e tenha clareza sobre cada atendimento do seu dia.
            </p>

            <div className="mt-10 grid w-full max-w-4xl gap-4 text-left md:grid-cols-3">
              <div className="flex items-center justify-between rounded-xl bg-mauve p-5 text-mauve-foreground shadow-sm">
                <div className="flex items-center gap-4">
                  <div className="border-r border-mauve-foreground/25 pr-4 text-center">
                    <p className="font-mono text-[10px] uppercase tracking-widest opacity-80">Hoje</p>
                    <p className="font-display text-4xl leading-none">25</p>
                  </div>
                  <div>
                    <p className="font-display text-xl leading-tight">Terça-feira</p>
                    <p className="text-xs opacity-75">Novembro de 2026</p>
                  </div>
                </div>
                <span className="rounded-full bg-saffron px-2.5 py-1 font-mono text-[11px] font-medium text-saffron-foreground">
                  8 horários
                </span>
              </div>

              <div className="rounded-xl border border-border bg-card p-5 shadow-xs">
                <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  Próximo atendimento
                </p>
                <div className="mt-3 flex items-center gap-3.5">
                  <span className="font-mono text-lg font-medium text-foreground">09:00</span>
                  <span className="h-9 w-0.5 rounded-full bg-terracotta" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-foreground">Marina Costa</p>
                    <p className="text-xs text-muted-foreground">Consultoria · 45 min</p>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-border bg-card p-5 shadow-xs">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                    Esta semana
                  </p>
                  <p className="mt-2 font-display text-2xl text-foreground">30 agendamentos</p>
                </div>
                <div className="flex items-end gap-1.5 border-b border-border pb-1" aria-hidden="true">
                  <span className="h-5 w-2 rounded-t bg-lavender" />
                  <span className="h-9 w-2 rounded-t bg-lavender" />
                  <span className="h-6 w-2 rounded-t bg-lavender" />
                  <span className="h-12 w-2 rounded-t bg-mauve" />
                  <span className="h-8 w-2 rounded-t bg-lavender" />
                </div>
              </div>
            </div>

            <div className="mt-7 flex flex-wrap items-center justify-center gap-6 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-2">
                <span className="size-2 rounded-full bg-saffron" aria-hidden="true" />
                Agenda online
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="size-2 rounded-full bg-saffron" aria-hidden="true" />
                Lembretes automáticos
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="size-2 rounded-full bg-saffron" aria-hidden="true" />
                Gestão de clientes
              </span>
            </div>

            <div className="mt-9 flex flex-wrap items-center justify-center gap-6">
              <Link
                to={isSignedIn ? "/dashboard" : "/auth"}
                className="inline-flex items-center gap-2.5 rounded-lg bg-terracotta px-7 py-3.5 text-sm font-medium text-terracotta-foreground shadow-xs transition-opacity hover:opacity-90"
              >
                {isSignedIn ? "Abrir minha agenda" : "Organizar minha agenda"}
                <ArrowRight className="size-4" />
              </Link>
              <a
                href="#recursos"
                className="inline-flex items-center gap-2 border-b border-foreground/30 pb-1 text-sm font-medium text-foreground transition-opacity hover:opacity-75"
              >
                Conhecer a plataforma
                <ArrowDown className="size-3.5" />
              </a>
            </div>
          </div>
        </section>

        <section id="recursos" className="bg-plum text-plum-foreground">
          <div className="mx-auto grid max-w-6xl gap-8 px-6 py-14 sm:grid-cols-2 lg:grid-cols-4">
            {HIGHLIGHTS.map((item) => (
              <div key={item.title} className="space-y-3">
                <item.icon className="size-6 text-saffron" strokeWidth={1.6} />
                <h2 className="font-sans text-base font-semibold text-plum-foreground">{item.title}</h2>
                <p className="text-sm leading-relaxed text-plum-foreground/75">{item.description}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="funcionalidades" className="mx-auto max-w-6xl px-6 py-20">
          <div className="max-w-xl">
            <h2 className="font-display text-4xl text-plum sm:text-5xl">
              Tudo o que sua rotina profissional precisa.
            </h2>
            <p className="mt-3 text-base text-muted-foreground">
              Uma nova forma de organizar compromissos. Mais tempo para o que realmente importa.
            </p>
          </div>

          <div className="mt-16 space-y-16 lg:space-y-24">
            {FEATURES.map((feature, index) => (
              <article
                key={feature.title}
                className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16"
              >
                <div className={index % 2 === 1 ? "lg:order-2" : undefined}>
                  <p className="font-mono text-xs uppercase tracking-[0.22em] text-mauve">
                    {String(index + 1).padStart(2, "0")}
                  </p>
                  <h3 className="mt-3 font-display text-4xl text-plum sm:text-5xl">
                    {feature.title}
                  </h3>
                  <p className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground">
                    {feature.description}
                  </p>
                  <Link
                    to={isSignedIn ? "/dashboard" : "/auth"}
                    className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-mauve transition-opacity hover:opacity-75"
                  >
                    Ver em ação
                    <ArrowRight className="size-4" />
                  </Link>
                </div>
                <div className={index % 2 === 1 ? "lg:order-1" : undefined}>
                  <feature.Preview />
                </div>
              </article>
            ))}
          </div>
        </section>

        <section id="comecar" className="border-t border-border bg-card">
          <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-6 py-16 md:flex-row md:items-center">
            <div>
              <h2 className="font-display text-4xl text-plum">Pronto para organizar sua agenda?</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Crie sua conta gratuita e comece a gerenciar clientes, serviços e compromissos hoje.
              </p>
            </div>
            <Link
              to={isSignedIn ? "/dashboard" : "/auth"}
              className="inline-flex items-center gap-2 rounded-lg bg-plum px-6 py-3 text-sm font-medium text-plum-foreground transition-opacity hover:opacity-90"
            >
              {isSignedIn ? "Acessar painel" : "Criar conta gratuita"}
              <ArrowRight className="size-4" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="bg-plum py-8 text-plum-foreground/70">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-6 text-xs sm:flex-row">
          <AgendlyLogo inverted size="sm" />
          <p>© {new Date().getFullYear()} Agendly. Todos os direitos reservados.</p>
        </div>
      </footer>
    </div>
  );
}
