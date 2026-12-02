import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Building2, Check, Copy, Eye, EyeOff, KeyRound, User, Users } from "lucide-react";
import { toast } from "sonner";
import { AgendlyLogo } from "@/components/AgendlyLogo";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";
import { DEFAULT_ROLES, slugifyBusinessName } from "@/lib/permissions";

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
  const [profile, setProfile] = useState<"owner" | "staff" | "customer">("owner");
  const [mode, setMode] = useState<"login" | "signup" | "forgot">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [category, setCategory] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [signupSent, setSignupSent] = useState(false);
  const [createdBusiness, setCreatedBusiness] = useState<{ name: string; code: string; needsConfirm: boolean } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data.user && !createdBusiness) navigate({ to: "/dashboard", replace: true });
    });
  }, [navigate, createdBusiness]);

  function switchProfile(next: "owner" | "staff" | "customer", nextMode: "login" | "signup" = "login") {
    setProfile(next);
    setMode(nextMode);
    setSignupSent(false);
    setCreatedBusiness(null);
  }

  async function copyAccessCode(code: string) {
    await navigator.clipboard.writeText(code);
    setCopiedCode(true);
    toast.success("Código copiado!");
    setTimeout(() => setCopiedCode(false), 2000);
  }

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
        if (password !== confirmPassword) {
          toast.error("As senhas não conferem.");
          setLoading(false);
          return;
        }

        if (profile === "owner") {
          if (!businessName.trim()) {
            toast.error("Informe o nome da empresa.");
            setLoading(false);
            return;
          }
          const { data, error } = await supabase.auth.signUp({
            email: email.trim(),
            password,
            options: {
              emailRedirectTo: window.location.origin,
              data: {
                full_name: name.trim(),
                phone: phone.trim(),
                business_name: businessName.trim(),
                category: category.trim(),
                account_type: "owner",
              },
            },
          });
          if (error) throw error;
          if (data.session && data.user) {
            const { data: codeData } = await supabase.rpc("generate_business_code");
            const generatedCode =
              typeof codeData === "string"
                ? codeData
                : `AGD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

            const { data: biz, error: bizErr } = await supabase
              .from("businesses")
              .insert({
                user_id: data.user.id,
                name: businessName.trim(),
                phone: phone.trim(),
                category: category.trim(),
                slug: slugifyBusinessName(businessName.trim()),
                access_code: generatedCode,
              })
              .select("*")
              .single();
            if (bizErr) throw bizErr;

            await supabase.from("business_members").insert({
              business_id: biz.id,
              user_id: data.user.id,
              member_role: "owner",
              email: email.trim(),
              full_name: name.trim(),
              phone: phone.trim(),
              status: "ativo",
            });

            await supabase.from("custom_roles").insert(
              DEFAULT_ROLES.map((r) => ({
                business_id: biz.id,
                name: r.name,
                description: r.description,
                permissions: r.permissions,
                is_system: true,
              })),
            );

            setCreatedBusiness({ name: biz.name, code: generatedCode, needsConfirm: false });
          } else {
            setCreatedBusiness({ name: businessName.trim(), code: "", needsConfirm: true });
          }
        } else if (profile === "staff") {
          if (!accessCode.trim()) {
            toast.error("Informe o código de acesso da empresa.");
            setLoading(false);
            return;
          }
          const { data: bizRows, error: codeErr } = await supabase.rpc("validate_business_access_code", {
            _code: accessCode.trim(),
          });
          if (codeErr) throw codeErr;
          const bizMatch = Array.isArray(bizRows) ? bizRows[0] : null;
          if (!bizMatch) {
            toast.error("Código da empresa inválido. Verifique com o proprietário.");
            setLoading(false);
            return;
          }
          const { data, error } = await supabase.auth.signUp({
            email: email.trim(),
            password,
            options: {
              emailRedirectTo: window.location.origin,
              data: {
                full_name: name.trim(),
                phone: phone.trim(),
                account_type: "staff",
                access_code: accessCode.trim().toUpperCase(),
              },
            },
          });
          if (error) throw error;
          if (data.session && data.user) {
            const initialStatus = bizMatch.require_staff_approval ? "pendente" : "ativo";
            await supabase.from("business_members").insert({
              business_id: bizMatch.business_id,
              user_id: data.user.id,
              member_role: "staff",
              email: email.trim(),
              full_name: name.trim(),
              phone: phone.trim(),
              status: initialStatus,
            });
            toast.success(
              initialStatus === "pendente"
                ? `Cadastro enviado para aprovação em ${bizMatch.business_name}.`
                : `Conta vinculada à empresa ${bizMatch.business_name}!`,
            );
            navigate({ to: "/dashboard", replace: true });
          } else {
            setSignupSent(true);
          }
        } else {
          const { data, error } = await supabase.auth.signUp({
            email: email.trim(),
            password,
            options: {
              emailRedirectTo: window.location.origin,
              data: {
                full_name: name.trim(),
                phone: phone.trim(),
                account_type: "customer",
              },
            },
          });
          if (error) throw error;
          if (data.session) {
            toast.success("Conta de cliente criada com sucesso!");
            navigate({ to: "/dashboard", replace: true });
          } else {
            setSignupSent(true);
          }
        }
      } else {
        if (profile === "staff") {
          if (!accessCode.trim()) {
            toast.error("Informe o código de acesso da empresa.");
            setLoading(false);
            return;
          }
          const { data: bizRows, error: codeErr } = await supabase.rpc("validate_business_access_code", {
            _code: accessCode.trim(),
          });
          if (codeErr) throw codeErr;
          const bizMatch = Array.isArray(bizRows) ? bizRows[0] : null;
          if (!bizMatch) {
            toast.error("Código da empresa não encontrado.");
            setLoading(false);
            return;
          }
          const { data: signData, error } = await supabase.auth.signInWithPassword({
            email: email.trim(),
            password,
          });
          if (error) throw error;
          const { data: member } = await supabase
            .from("business_members")
            .select("id, status")
            .eq("business_id", bizMatch.business_id)
            .eq("user_id", signData.user.id)
            .maybeSingle();
          if (!member) {
            await supabase.auth.signOut();
            toast.error("Sua conta não está vinculada a esta empresa.");
            setLoading(false);
            return;
          }
          if (member.status === "inativo") {
            await supabase.auth.signOut();
            toast.error("Seu acesso nesta empresa está desativado.");
            setLoading(false);
            return;
          }
          toast.success(`Bem-vindo(a) à ${bizMatch.business_name}!`);
          navigate({ to: "/dashboard", replace: true });
          return;
        }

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

  async function handleOAuth(provider: "google") {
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
    <div className="grid min-h-screen bg-card lg:grid-cols-12">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-mauve p-12 text-mauve-foreground lg:col-span-6 lg:flex">
        <div className="relative z-10">
          <Link to="/" className="inline-block">
            <AgendlyLogo inverted />
          </Link>
          <p className="mt-10 font-mono text-[11px] uppercase tracking-[0.2em] text-saffron">
            Gestão inteligente de agendamentos
          </p>
          <h1 className="mt-4 max-w-md font-display text-6xl leading-[1.02]">
            Sua operação em ordem, todos os dias.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-mauve-foreground/80">
            Agenda, clientes e equipe conectados em uma experiência simples e profissional.
          </p>
        </div>

        <div className="relative z-10 mt-10 pt-4">
          <div className="relative max-w-lg -rotate-1 rounded-2xl bg-card p-6 text-foreground shadow-xl">
            <div className="flex items-start justify-between">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">Terça-feira</p>
                <p className="font-display text-2xl text-foreground">25 de novembro</p>
              </div>
              <span className="rounded-full bg-lavender/40 px-3 py-1 font-mono text-[11px] text-plum">
                8 horários
              </span>
            </div>

            <div className="mt-5 grid grid-cols-5 gap-2 text-center font-mono text-xs">
              {[
                { d: "S", n: "24", active: false },
                { d: "T", n: "25", active: true },
                { d: "Q", n: "26", active: false },
                { d: "Q", n: "27", active: false },
                { d: "S", n: "28", active: false },
              ].map((item) => (
                <div
                  key={item.n}
                  className={`rounded-lg py-2 ${
                    item.active ? "bg-mauve text-mauve-foreground" : "text-muted-foreground"
                  }`}
                >
                  <p className="text-[10px] opacity-75">{item.d}</p>
                  <p className="font-semibold">{item.n}</p>
                </div>
              ))}
            </div>

            <div className="mt-5 space-y-3 border-t border-border pt-4">
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs text-muted-foreground">09:00</span>
                <span className="h-7 w-0.5 rounded-full bg-terracotta" aria-hidden="true" />
                <div>
                  <p className="text-xs font-semibold text-foreground">Marina Costa</p>
                  <p className="text-[11px] text-muted-foreground">Consultoria · 45 min</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs text-muted-foreground">10:30</span>
                <span className="h-7 w-0.5 rounded-full bg-saffron" aria-hidden="true" />
                <div>
                  <p className="text-xs font-semibold text-foreground">Carlos Mendes</p>
                  <p className="text-[11px] text-muted-foreground">Retorno · 30 min</p>
                </div>
              </div>
            </div>
          </div>

          <div className="absolute -bottom-4 right-4 w-44 rounded-xl border border-border bg-ivory p-4 text-foreground shadow-lg">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">Esta semana</p>
            <p className="mt-1 font-display text-3xl leading-none text-plum">30</p>
            <p className="text-[11px] text-muted-foreground">agendamentos</p>
            <div className="mt-3 flex items-end gap-1.5" aria-hidden="true">
              <span className="h-4 w-2.5 rounded-t bg-lavender" />
              <span className="h-7 w-2.5 rounded-t bg-lavender" />
              <span className="h-5 w-2.5 rounded-t bg-lavender" />
              <span className="h-10 w-2.5 rounded-t bg-mauve" />
              <span className="h-6 w-2.5 rounded-t bg-lavender" />
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-col items-center justify-center bg-card px-6 py-12 lg:col-span-6">
        <div className="w-full max-w-md">
          <div className="mb-8 lg:hidden">
            <Link to="/">
              <AgendlyLogo />
            </Link>
          </div>

          {createdBusiness ? (
            <div className="rounded-xl border border-border bg-card p-8 text-center">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-saffron/20 text-plum">
                <Building2 className="size-6" />
              </div>
              <h2 className="mt-4 font-display text-3xl text-plum">Empresa cadastrada!</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                <strong>{createdBusiness.name}</strong> foi criada com sucesso na AGENDLy.
              </p>
              {createdBusiness.needsConfirm ? (
                <p className="mt-4 text-sm text-muted-foreground">
                  Confirme seu e-mail em <strong>{email}</strong> para ativar sua conta e acessar o código exclusivo da empresa no painel de Funcionários.
                </p>
              ) : (
                <div className="mt-6 rounded-xl border border-border bg-ivory p-4">
                  <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
                    Código de acesso da empresa
                  </p>
                  <p className="mt-2 font-mono text-2xl font-semibold tracking-wider text-plum">
                    {createdBusiness.code}
                  </p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Compartilhe este código com seus funcionários para que eles vinculem suas contas à empresa.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-3 gap-2"
                    onClick={() => copyAccessCode(createdBusiness.code)}
                  >
                    {copiedCode ? <Check className="size-4" /> : <Copy className="size-4" />}
                    {copiedCode ? "Código copiado" : "Copiar código"}
                  </Button>
                </div>
              )}
              <Button
                className="mt-6 h-11 w-full bg-terracotta text-terracotta-foreground hover:bg-terracotta/90"
                onClick={() =>
                  createdBusiness.needsConfirm
                    ? switchProfile("owner", "login")
                    : navigate({ to: "/dashboard", replace: true })
                }
              >
                {createdBusiness.needsConfirm ? "Ir para o login" : "Acessar minha dashboard"}
                <ArrowRight className="size-4" />
              </Button>
            </div>
          ) : signupSent ? (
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
            <div className="p-2 sm:p-4">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-mauve">
                Acesso à plataforma
              </p>

              {mode !== "forgot" && (
                <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-xl bg-muted/60 p-1">
                  {(
                    [
                      { id: "owner", label: "Proprietário", icon: Building2 },
                      { id: "staff", label: "Funcionário", icon: Users },
                      { id: "customer", label: "Cliente", icon: User },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => switchProfile(tab.id, "login")}
                      className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition-colors ${
                        profile === tab.id
                          ? "bg-card text-plum shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <tab.icon className="size-3.5" />
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}

              <h2 className="mt-4 font-display text-4xl text-foreground sm:text-5xl">
                {mode === "login" && profile === "owner" && "Bem-vindo de volta!"}
                {mode === "login" && profile === "staff" && "Entrar como funcionário"}
                {mode === "login" && profile === "customer" && "Área do cliente"}
                {mode === "signup" && profile === "owner" && "Cadastrar minha empresa"}
                {mode === "signup" && profile === "staff" && "Cadastrar como funcionário"}
                {mode === "signup" && profile === "customer" && "Criar conta de cliente"}
                {mode === "forgot" && "Recuperar senha"}
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {mode === "login" && profile === "owner" && "Acesse a gestão administrativa da sua empresa."}
                {mode === "login" && profile === "staff" && "Informe seu e-mail, senha e o código da empresa."}
                {mode === "login" && profile === "customer" && "Acompanhe seus agendamentos e histórico."}
                {mode === "signup" && profile === "owner" && "Crie sua conta empresarial e gere o código da sua equipe."}
                {mode === "signup" && profile === "staff" && "Use o código da empresa fornecido pelo proprietário."}
                {mode === "signup" && profile === "customer" && "Cadastre-se para gerenciar seus agendamentos."}
                {mode === "forgot" && "Informe seu e-mail para receber o link de redefinição."}
              </p>

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                {mode === "signup" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="name">
                      {profile === "owner" ? "Nome do responsável" : "Seu nome completo"}
                    </Label>
                    <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Mariana Alves" className="h-11 bg-card" required />
                  </div>
                )}

                {mode === "signup" && profile === "owner" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="businessName">Nome da empresa</Label>
                      <Input id="businessName" value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="Studio Mariana" className="h-11 bg-card" required />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="category">Segmento</Label>
                      <Input id="category" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Beleza, Saúde, Consultoria..." className="h-11 bg-card" />
                    </div>
                  </div>
                )}

                {profile === "staff" && mode !== "forgot" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="accessCode" className="flex items-center gap-1.5">
                      <KeyRound className="size-3.5 text-mauve" />
                      Código de acesso da empresa
                    </Label>
                    <Input
                      id="accessCode"
                      value={accessCode}
                      onChange={(e) => setAccessCode(e.target.value.toUpperCase())}
                      placeholder="Ex: AGD-7K9M2P"
                      className="h-11 bg-card font-mono uppercase tracking-wider"
                      required
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="email">E-mail</Label>
                  <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nome@empresa.com.br" className="h-11 bg-card" required />
                </div>

                {mode === "signup" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="phone">Telefone / WhatsApp</Label>
                    <Input id="phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(11) 99999-9999" className="h-11 bg-card" />
                  </div>
                )}

                {mode !== "forgot" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="password">Senha</Label>
                    <div className="relative">
                      <Input
                        id="password"
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Digite sua senha"
                        className="h-11 bg-card pr-10"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      >
                        {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                  </div>
                )}

                {mode === "signup" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="confirmPassword">Confirmar senha</Label>
                    <Input
                      id="confirmPassword"
                      type={showPassword ? "text" : "password"}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repita sua senha"
                      className="h-11 bg-card"
                      required
                    />
                  </div>
                )}

                {mode === "login" && (
                  <div className="flex items-center justify-between text-xs">
                    <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
                      <Checkbox checked={rememberMe} onCheckedChange={(v) => setRememberMe(Boolean(v))} />
                      Manter conectado
                    </label>
                    <button
                      type="button"
                      onClick={() => setMode("forgot")}
                      className="font-medium text-mauve underline-offset-4 hover:underline"
                    >
                      Esqueceu sua senha?
                    </button>
                  </div>
                )}

                <Button
                  type="submit"
                  className="h-11 w-full bg-terracotta text-terracotta-foreground hover:bg-terracotta/90"
                  disabled={loading}
                >
                  {loading
                    ? "Aguarde..."
                    : mode === "login"
                      ? profile === "staff"
                        ? "Entrar como funcionário"
                        : "Entrar"
                      : mode === "signup"
                        ? profile === "owner"
                          ? "Cadastrar empresa"
                          : profile === "staff"
                            ? "Cadastrar como funcionário"
                            : "Criar conta"
                        : "Enviar link de recuperação"}
                  {!loading && <ArrowRight className="size-4" />}
                </Button>

                <p className="text-center text-xs text-muted-foreground">
                  • Ambiente seguro e acesso protegido
                </p>
              </form>

              {mode !== "forgot" && profile !== "staff" && (
                <div className="mt-6 space-y-2.5">
                  <div className="relative py-1 text-center text-xs text-muted-foreground">
                    <span className="bg-card px-2">ou continue com</span>
                  </div>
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
                </div>
              )}

              <div className="mt-6 space-y-2 text-center text-sm text-muted-foreground">
                {mode === "login" ? (
                  <>
                    {profile === "owner" && (
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full border-mauve/40 text-plum hover:bg-lavender/20"
                        onClick={() => switchProfile("owner", "signup")}
                      >
                        <Building2 className="mr-2 size-4" />
                        Quero cadastrar minha empresa
                      </Button>
                    )}
                    {profile === "staff" && (
                      <p>
                        Primeiro acesso?{" "}
                        <button type="button" onClick={() => setMode("signup")} className="font-medium text-mauve underline-offset-4 hover:underline">
                          Cadastrar como funcionário
                        </button>
                      </p>
                    )}
                    {profile === "customer" && (
                      <p>
                        Ainda não tem conta?{" "}
                        <button type="button" onClick={() => setMode("signup")} className="font-medium text-mauve underline-offset-4 hover:underline">
                          Criar conta de cliente
                        </button>
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    Já possui conta?{" "}
                    <button type="button" onClick={() => setMode("login")} className="font-medium text-mauve underline-offset-4 hover:underline">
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