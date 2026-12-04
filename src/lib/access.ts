import { supabase } from "@/integrations/supabase/client";

export type AccessState =
  | { kind: "owner" }
  | { kind: "staff_active" }
  | { kind: "staff_pending" }
  | { kind: "staff_inactive" }
  | { kind: "staff_unlinked" }
  | { kind: "customer" }
  | { kind: "no_profile" };

/** Decide what a signed-in user may reach. A real business owner (businesses.user_id) always counts as owner. */
export async function resolveAccess(userId: string): Promise<AccessState> {
  const [{ data: owned }, { data: profile }, { data: memberships }] = await Promise.all([
    supabase.from("businesses").select("id").eq("user_id", userId).limit(1),
    supabase.from("profiles").select("account_type").eq("id", userId).maybeSingle(),
    supabase.from("business_members").select("status, member_role").eq("user_id", userId),
  ]);
  if (owned && owned.length > 0) return { kind: "owner" };
  if (!profile) return { kind: "no_profile" };
  if (profile.account_type === "owner") return { kind: "owner" };
  if (profile.account_type === "customer") return { kind: "customer" };
  const list = memberships ?? [];
  if (list.some((m) => m.status === "ativo")) return { kind: "staff_active" };
  if (list.some((m) => m.status === "pendente")) return { kind: "staff_pending" };
  if (list.some((m) => m.status === "inativo")) return { kind: "staff_inactive" };
  return { kind: "staff_unlinked" };
}

export type JoinResult =
  | { ok: true; status: string; businessName: string }
  | { ok: false; message: string };

export async function joinBusinessWithCode(code: string): Promise<JoinResult> {
  const { data, error } = await supabase.rpc("join_business_with_code", { _code: code.trim() });
  if (error) {
    if (error.message.includes("invalid_code")) return { ok: false, message: "Código da empresa inválido. Verifique com o proprietário." };
    if (error.message.includes("profile_missing"))
      return { ok: false, message: "Seu perfil está incompleto. Entre em contato com o suporte da empresa." };
    return { ok: false, message: "Não foi possível vincular sua conta à empresa. Tente novamente." };
  }
  const row = Array.isArray(data) ? data[0] : null;
  if (!row) return { ok: false, message: "Não foi possível vincular sua conta à empresa. Tente novamente." };
  return { ok: true, status: row.member_status, businessName: row.business_name };
}
