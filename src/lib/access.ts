import { supabase } from "@/integrations/supabase/client";

export type AccessState =
  | { kind: "owner" }
  | { kind: "owner_onboarding" }
  | { kind: "staff_active" }
  | { kind: "staff_pending" }
  | { kind: "staff_inactive" }
  | { kind: "staff_unlinked" }
  | { kind: "customer" }
  | { kind: "no_profile" }
  | { kind: "error" };

/**
 * Decide what a signed-in user may reach. Owner access comes only from the database:
 * businesses.user_id or an active owner membership. profiles.account_type never grants it.
 * Any query error blocks access instead of falling back.
 */
export async function resolveAccess(userId: string): Promise<AccessState> {
  const [owned, prof, mem] = await Promise.all([
    supabase.from("businesses").select("id").eq("user_id", userId).limit(1),
    supabase.from("profiles").select("account_type").eq("id", userId).maybeSingle(),
    supabase.from("business_members").select("status, member_role").eq("user_id", userId),
  ]);
  if (owned.error || prof.error || mem.error) return { kind: "error" };
  const list = mem.data ?? [];
  if ((owned.data ?? []).length > 0) return { kind: "owner" };
  if (list.some((m) => m.member_role === "owner" && m.status === "ativo")) return { kind: "owner" };
  if (list.some((m) => m.status === "ativo")) return { kind: "staff_active" };
  if (list.some((m) => m.status === "pendente")) return { kind: "staff_pending" };
  if (list.some((m) => m.status === "inativo")) return { kind: "staff_inactive" };
  if (!prof.data) return { kind: "no_profile" };
  if (prof.data.account_type === "customer") return { kind: "customer" };
  // Owner who signed up but has no business yet (e.g. confirmed e-mail before first login).
  // Only allowed with no membership at all, so a linked staff account can never become owner.
  if (prof.data.account_type === "owner" && list.length === 0) return { kind: "owner_onboarding" };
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
