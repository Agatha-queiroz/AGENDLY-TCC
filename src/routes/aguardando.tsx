import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Clock, LogOut } from "lucide-react";
import { AgendlyLogo } from "@/components/AgendlyLogo";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { resolveAccess, type AccessState } from "@/lib/access";

export const Route = createFileRoute("/aguardando")({
  ssr: false,
  head: () => ({ meta: [{ title: "Acesso pendente — Agendly" }, { name: "robots", content: "noindex" }] }),
  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw redirect({ to: "/auth" });
    const access = await resolveAccess(data.user.id);
    if (access.kind === "owner" || access.kind === "staff_active") throw redirect({ to: "/dashboard" });
    return { access };
  },
  component: AguardandoPage,
});

const MESSAGES: Record<Exclude<AccessState["kind"], "owner" | "staff_active">, { title: string; text: string }> = {
  staff_pending: {
    title: "Cadastro aguardando aprovação",
    text: "O proprietário da empresa precisa aprovar seu acesso. Assim que for aprovado, entre novamente.",
  },
  staff_inactive: {
    title: "Acesso desativado",
    text: "Seu acesso a esta empresa foi desativado. Fale com o proprietário se achar que é um engano.",
  },
  staff_unlinked: {
    title: "Conta sem empresa vinculada",
    text: "Saia e entre novamente como funcionário informando o código de acesso da empresa.",
  },
  customer: {
    title: "Área do cliente em breve",
    text: "A área do cliente ainda não está disponível. Em breve você poderá acompanhar seus agendamentos por aqui.",
  },
  owner_onboarding: {
    title: "Empresa ainda não criada",
    text: "Não foi possível preparar sua empresa agora. Saia e entre novamente; se persistir, fale com o suporte.",
  },
  error: {
    title: "Não foi possível verificar seu acesso",
    text: "Houve uma falha ao consultar seu vínculo. Saia e entre novamente em alguns instantes.",
  },
  no_profile: {
    title: "Perfil incompleto",
    text: "Não encontramos os dados do seu perfil. Entre em contato com o suporte da empresa.",
  },
};

function AguardandoPage() {
  const { access } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const msg = MESSAGES[access.kind];

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
        <div className="flex justify-center">
          <AgendlyLogo />
        </div>
        <Clock className="mx-auto mt-6 size-10 text-saffron" />
        <h1 className="mt-4 font-serif text-3xl text-plum">{msg.title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{msg.text}</p>
        <Button className="mt-6" variant="outline" onClick={signOut}>
          <LogOut className="size-4" /> Sair
        </Button>
      </div>
    </main>
  );
}
