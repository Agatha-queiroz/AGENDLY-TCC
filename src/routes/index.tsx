import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Bell, BarChart3, CalendarDays, Users, CheckCircle2, Clock } from "lucide-react";
import { AgendlyLogo } from "@/components/AgendlyLogo";
import { supabase } from "@/integrations/supabase/client";
import heroStudio from "@/assets/hero-studio.jpg";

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

const CAPABILITIES = [
  {
    title: "Painel do dia em um olhar",
    description: "Resumo de agendamentos, atendimentos concluídos, pendências e próximas entregas logo ao entrar.",
  },
  {
    title: "Clientes e histórico detalhado",
    description: "Busque por nome ou telefone, registre observações e consulte agendamentos futuros e anteriores.",
  },
  {
    title: "Catálogo de serviços e preços",
    description: "Cadastre cada serviço com descrição, duração e valor para agilizar novos agendamentos.",
  },
  {
    title: "Tarefas e entregas da equipe",
    description: "Defina prazos, prioridades e acompanhe o andamento de cada atividade interna.",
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
      <header className="bg-plum text-plum-foreground">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link to="/" aria-label="Agendly início">
            <AgendlyLogo inverted />
          </Link>
          <nav className="hidden items-center gap-8 text-sm text-plum-foreground/80 md:flex">
            <a href="#recursos" className="transition-colors hover:text-plum-foreground">Recursos</a>
            <a href="#funcionalidades" className="transition-colors hover:text-plum-foreground">Funcionalidades</a>
            <a href="#comecar" className="transition-colors hover:text-plum-foreground">Começar</a>
          </nav>
          <div className="flex items-center gap-3">
            {isSignedIn ? (
              <Link
                to="/dashboard"
                className="inline-flex items-center gap-2 rounded-lg bg-saffron px-4 py-2 text-sm font-medium text-saffron-foreground transition-opacity hover:opacity-90"
              >
                Ir para o painel
                <ArrowRight className="size-4" />
              </Link>
            ) : (
              <>
                <Link
                  to="/auth"
                  className="px-3 py-2 text-sm font-medium text-plum-foreground/90 transition-colors hover:text-plum-foreground"
                >
                  Entrar
                </Link>
                <Link
                  to="/auth"
                  className="inline-flex items-center rounded-lg bg-saffron px-4 py-2 text-sm font-medium text-saffron-foreground transition-opacity hover:opacity-90"
                >
                  Começar agora
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-16 md:grid-cols-12 md:py-24">
          <div className="md:col-span-6">
            <p className="mb-4 font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">
              Gestão de agendamentos
            </p>
            <h1 className="font-display text-6xl leading-[0.98] tracking-tight text-plum sm:text-7xl">
              Seu tempo merece <span className="text-saffron">atenção.</span>
            </h1>
            <p className="mt-6 max-w-md text-base leading-relaxed text-muted-foreground sm:text-lg">
              Organize sua rotina, gerencie sua equipe e ofereça a melhor experiência para seus clientes.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-5">
              <Link
                to={isSignedIn ? "/dashboard" : "/auth"}
                className="inline-flex items-center rounded-lg bg-plum px-6 py-3 text-sm font-medium text-plum-foreground transition-opacity hover:opacity-90"
              >
                {isSignedIn ? "Abrir meu painel" : "Começar agora"}
              </Link>
              <a
                href="#recursos"
                className="inline-flex items-center gap-2 text-sm font-medium text-plum transition-opacity hover:opacity-75"
              >
                Ver recursos
                <ArrowRight className="size-4" />
              </a>
            </div>
          </div>

          <div className="relative md:col-span-6">
            <div className="relative mx-auto aspect-square max-w-md">
              <div
                aria-hidden="true"
                className="absolute -right-4 top-6 h-44 w-44 rounded-tr-[5rem] bg-lavender"
              />
              <div
                aria-hidden="true"
                className="absolute -right-8 top-44 h-28 w-14 rounded-r-full bg-saffron"
              />
              <div className="relative z-10 h-full w-full overflow-hidden rounded-tl-[8rem] rounded-br-[2rem] border border-border bg-card shadow-sm">
                <img
                  src={heroStudio}
                  alt="Empreendedora organizando agendamentos de clientes em tablet e agenda"
                  width={1024}
                  height={1024}
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="absolute -bottom-4 left-4 z-20 flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
                <Clock className="size-4 text-saffron" />
                <div>
                  <p className="font-mono text-xs font-medium text-plum">09:00 — 09:50</p>
                  <p className="text-xs text-muted-foreground">Agenda confirmada</p>
                </div>
              </div>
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

          <div className="mt-12 grid gap-6 sm:grid-cols-2">
            {CAPABILITIES.map((cap) => (
              <div key={cap.title} className="rounded-xl border border-border bg-card p-6">
                <CheckCircle2 className="size-5 text-saffron" />
                <h3 className="mt-4 text-lg font-semibold text-plum">{cap.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{cap.description}</p>
              </div>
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
