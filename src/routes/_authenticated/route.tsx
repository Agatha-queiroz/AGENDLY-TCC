import { useState } from "react";
import { createFileRoute, Link, Outlet, redirect, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays,
  CheckSquare,
  LayoutDashboard,
  LogOut,
  Menu,
  Scissors,
  Settings,
  UserCog,
  Users,
  X,
} from "lucide-react";
import { AgendlyLogo } from "@/components/AgendlyLogo";
import { supabase } from "@/integrations/supabase/client";
import { resolveAccess } from "@/lib/access";
import { ensureOwnerBusiness } from "@/lib/permissions";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      throw redirect({ to: "/auth" });
    }
    let access = await resolveAccess(data.user.id);
    if (access.kind === "owner_onboarding") {
      await ensureOwnerBusiness(data.user);
      access = await resolveAccess(data.user.id);
    }
    if (access.kind !== "owner" && access.kind !== "staff_active") {
      throw redirect({ to: "/aguardando" });
    }
    return { user: data.user, access };
  },
  component: AuthenticatedLayout,
});

const NAV_ITEMS = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/agenda", label: "Agenda", icon: CalendarDays },
  { to: "/clientes", label: "Clientes", icon: Users },
  { to: "/funcionarios", label: "Funcionários", icon: UserCog },
  { to: "/servicos", label: "Serviços", icon: Scissors },
  { to: "/tarefas", label: "Tarefas", icon: CheckSquare },
  { to: "/configuracoes", label: "Configurações", icon: Settings },
] as const;

function AuthenticatedLayout() {
  const { user } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const displayName =
    (user.user_metadata?.["full_name"] as string | undefined) ||
    user.email?.split("@")[0] ||
    "Profissional";
  const initials = displayName
    .split(" ")
    .map((p: string) => p[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

  async function handleSignOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="hidden w-64 shrink-0 flex-col bg-sidebar text-sidebar-foreground md:flex">
        <div className="px-6 py-6">
          <Link to="/dashboard">
            <AgendlyLogo inverted />
          </Link>
        </div>

        <nav className="flex-1 space-y-1 px-3">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              activeProps={{ className: "bg-lavender/25 text-sidebar-foreground font-medium" }}
              inactiveProps={{ className: "text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-foreground" }}
              className="flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm transition-colors"
            >
              <item.icon className="size-4 shrink-0" />
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="border-t border-sidebar-border p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-saffron text-xs font-semibold text-saffron-foreground">
                {initials}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-sidebar-foreground">{displayName}</p>
                <p className="truncate text-xs text-sidebar-foreground/65">{user.email}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              title="Sair"
              aria-label="Sair"
              className="rounded-md p-2 text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between bg-plum px-4 py-3 text-plum-foreground md:hidden">
          <Link to="/dashboard">
            <AgendlyLogo inverted size="sm" />
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label="Abrir menu"
            className="rounded-md p-2 text-plum-foreground"
          >
            {mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </header>

        {mobileOpen && (
          <div className="border-b border-sidebar-border bg-plum px-4 pb-4 text-plum-foreground md:hidden">
            <nav className="space-y-1">
              {NAV_ITEMS.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  activeProps={{ className: "bg-lavender/25 font-medium" }}
                  className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm"
                >
                  <item.icon className="size-4" />
                  {item.label}
                </Link>
              ))}
              <button
                type="button"
                onClick={handleSignOut}
                className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-plum-foreground/80"
              >
                <LogOut className="size-4" />
                Sair
              </button>
            </nav>
          </div>
        )}

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-8 sm:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}