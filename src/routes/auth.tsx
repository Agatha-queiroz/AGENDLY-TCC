import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { LovableMark } from "@lovable.dev/cloud-auth-js/react";
import { AgendlyLogo } from "@/components/AgendlyLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Entrar ou criar conta — Agendly" },
      { name: "description", content: "Acesse sua área profissional no Agendly." },
      { property: "og:title", content: "Entrar ou criar conta — Agendly" },
      { property: "og:description", content: "Acesse sua área profissional no Agendly." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "signup" | "forgot">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [signupSent, setSignupSent] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data.user) navigate({ to: "/dashboard", replace: true });
    });
  }, [navigate]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) {
      toast.error("Informe seu e-mail.");
      return;
    }
    setLoading(true);
    try {
      if (mode === "forgot") {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (error) throw error;
        toast.success("Enviamos um link de redefinição para o seu e-mail.");
        setMode("login");
      } else if (mode === "signup") {
        if (password.length < 6) {
          toast.error("A senha deve ter pelo menos 6 caracteres.");
          setLoading(false);
          return;
        }
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: window.location.origin,
            data: { full_name: name.trim() },
          },
        });
        if (error) throw error;
        if (data.session) {
          toast.success("Conta criada com sucesso!");
          navigate({ to: "/dashboard", replace: true });
        } else {
          setSignupSent(true);
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        toast.success("Bem-vindo(a) de volta!");
        navigate({ to: "/dashboard", replace: true });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível concluir a autenticação.");
    } finally {
      setLoading(false);
    }
  }

  async function handleOAuth(provider: "google" | "lovable") {
    const result = await lovable.auth.signInWithOAuth(provider, {
      redirect_uri: window.location.origin,
    });
    if (result.error) {
      toast.error(result.error.message);
      return;
    }
    if (!result.redirected) {
      navigate({ to: "/dashboard", replace: true });
    }
  }

  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-12">
      <div className="hidden flex-col justify-between bg-plum p-12 text-plum-foreground lg:col-span-5 lg:flex">
        <Link to="/">
          <AgendlyLogo inverted size="lg" />
        </Link>
        <div>
          <h1 className="font-display text-5xl leading-tight">
            Mais tempo para o que <span className="text-saffron">realmente importa.</span>
          </h1>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-plum-foreground/75">
            Gerencie compromissos, clientes, serviços, equipe e tarefas em um painel elegante e sem complicação.
          </p>
        </div>
        <p className="font-mono text-xs text-plum-foreground/60">Agendly · Plataforma de agendamentos</p>
      </div>

      <div className="flex flex-col items-center justify-center px-6 py-12 lg:col-span-7">
        <div className="w-full max-w-md">
          <div className="mb-8 lg:hidden">
            <Link to="/">
              <AgendlyLogo />
            </Link>
          </div>

          {signupSent ? (
            <div className="rounded-xl border border-border bg-card p-8 text-center">
              <h2 className="font-display text-3xl text-plum">Confirme seu e-mail</h2>
              <p className="mt-3 text-sm text-muted-foreground">
                Enviamos um link de confirmação para <strong>{email}</strong>. Abra sua caixa de entrada para ativar sua conta.
              </p>
              <Button className="mt-6 w-full" onClick={() => { setSignupSent(false); setMode("login"); }}>
                Voltar para o login
              </Button>
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-card p-8 shadow-xs">
              <h2 className="font-display text-3xl text-plum">
                {mode === "login" && "Acesse sua conta"}
                {mode === "signup" && "Crie sua conta"}
                {mode === "forgot" && "Recuperar senha"}
              </h2>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {mode === "login" && "Entre para gerenciar sua agenda e seus clientes."}
                {mode === "signup" && "Comece a organizar sua rotina profissional."}
                {mode === "forgot" && "Informe seu e-mail para receber o link de redefinição."}
              </p>

              {mode !== "forgot" && (
                <div className="mt-6 space-y-2.5">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 w-full justify-center gap-2.5 bg-white text-[#1F1F1F] border-[#747775] hover:bg-neutral-50"
                    onClick={() => handleOAuth("google")}
                  >
                    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
                      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
                      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
                      <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
                      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
                    </svg>
                    Continuar com Google
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 w-full justify-center gap-2.5"
                    onClick={() => handleOAuth("lovable")}
                  >
                    <LovableMark className="size-[18px]" />
                    Continuar com Lovable
                  </Button>
                  <div className="relative py-2 text-center text-xs text-muted-foreground">
                    <span className="bg-card px-2">ou com e-mail</span>
                  </div>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-2 space-y-4">
                {mode === "signup" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="name">Seu nome</Label>
                    <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Mariana Alves" required />
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="email">E-mail</Label>
                  <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@empresa.com" required />
                </div>
                {mode !== "forgot" && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="password">Senha</Label>
                      {mode === "login" && (
                        <button
                          type="button"
                          onClick={() => setMode("forgot")}
                          className="text-xs text-muted-foreground underline-offset-4 hover:text-plum hover:underline"
                        >
                          Esqueceu a senha?
                        </button>
                      )}
                    </div>
                    <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required />
                  </div>
                )}
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading
                    ? "Aguarde..."
                    : mode === "login"
                      ? "Entrar"
                      : mode === "signup"
                        ? "Criar conta"
                        : "Enviar link de recuperação"}
                </Button>
              </form>

              <div className="mt-6 text-center text-sm text-muted-foreground">
                {mode === "login" ? (
                  <>
                    Ainda não tem conta?{" "}
                    <button type="button" onClick={() => setMode("signup")} className="font-medium text-plum underline-offset-4 hover:underline">
                      Cadastre-se
                    </button>
                  </>
                ) : (
                  <>
                    Já possui conta?{" "}
                    <button type="button" onClick={() => setMode("login")} className="font-medium text-plum underline-offset-4 hover:underline">
                      Entrar
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}