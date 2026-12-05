import { supabase } from "@/integrations/supabase/client";

export const PERMISSION_DEFINITIONS = [
  { key: "view_agenda", label: "Visualizar agenda" },
  { key: "edit_agenda", label: "Editar agenda" },
  { key: "manage_staff", label: "Gerenciar funcionários" },
  { key: "manage_clients", label: "Gerenciar clientes" },
  { key: "manage_services", label: "Gerenciar serviços" },
  { key: "view_reports", label: "Visualizar relatórios" },
  { key: "manage_settings", label: "Gerenciar configurações" },
  { key: "view_finances", label: "Acessar informações financeiras" },
] as const;

export type PermissionKey = (typeof PERMISSION_DEFINITIONS)[number]["key"];
export type PermissionMap = Record<PermissionKey, boolean>;

export const EMPTY_PERMISSIONS: PermissionMap = {
  view_agenda: false,
  edit_agenda: false,
  manage_staff: false,
  manage_clients: false,
  manage_services: false,
  view_reports: false,
  manage_settings: false,
  view_finances: false,
};

export const DEFAULT_ROLES: Array<{ name: string; description: string; permissions: PermissionMap }> = [
  {
    name: "Gerente",
    description: "Acesso amplo à operação, equipe e relatórios.",
    permissions: {
      view_agenda: true,
      edit_agenda: true,
      manage_staff: true,
      manage_clients: true,
      manage_services: true,
      view_reports: true,
      manage_settings: false,
      view_finances: true,
    },
  },
  {
    name: "Recepcionista",
    description: "Gerencia agendamentos e cadastro de clientes.",
    permissions: {
      view_agenda: true,
      edit_agenda: true,
      manage_staff: false,
      manage_clients: true,
      manage_services: false,
      view_reports: false,
      manage_settings: false,
      view_finances: false,
    },
  },
  {
    name: "Profissional",
    description: "Acompanha a própria agenda e conclui atendimentos.",
    permissions: {
      view_agenda: true,
      edit_agenda: false,
      manage_staff: false,
      manage_clients: false,
      manage_services: false,
      view_reports: false,
      manage_settings: false,
      view_finances: false,
    },
  },
];

export function slugifyBusinessName(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${base || "empresa"}-${suffix}`;
}

export function parsePermissions(raw: unknown): PermissionMap {
  const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    view_agenda: Boolean(obj["view_agenda"]),
    edit_agenda: Boolean(obj["edit_agenda"]),
    manage_staff: Boolean(obj["manage_staff"]),
    manage_clients: Boolean(obj["manage_clients"]),
    manage_services: Boolean(obj["manage_services"]),
    view_reports: Boolean(obj["view_reports"]),
    manage_settings: Boolean(obj["manage_settings"]),
    view_finances: Boolean(obj["view_finances"]),
  };
}

export const WEEKDAYS = [
  { value: 0, label: "Domingo", short: "Dom" },
  { value: 1, label: "Segunda-feira", short: "Seg" },
  { value: 2, label: "Terça-feira", short: "Ter" },
  { value: 3, label: "Quarta-feira", short: "Qua" },
  { value: 4, label: "Quinta-feira", short: "Qui" },
  { value: 5, label: "Sexta-feira", short: "Sex" },
  { value: 6, label: "Sábado", short: "Sáb" },
] as const;

export async function ensureOwnerBusiness(user: {
  id: string;
  email?: string | undefined;
  user_metadata?: Record<string, unknown> | undefined;
}) {
  const { data: existing } = await supabase
    .from("businesses")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();

  if (existing) {
    if (!existing.access_code) {
      const { data: codeData } = await supabase.rpc("generate_business_code");
      const newCode = typeof codeData === "string" ? codeData : `AGD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      const { data: updated } = await supabase
        .from("businesses")
        .update({ access_code: newCode })
        .eq("id", existing.id)
        .select("*")
        .single();
      return updated ?? existing;
    }
    return existing;
  }

  // Never create a business for an account linked to a business as staff, or not registered as owner.
  const [{ data: links, error: linksErr }, { data: prof, error: profErr }] = await Promise.all([
    supabase.from("business_members").select("id").eq("user_id", user.id).limit(1),
    supabase.from("profiles").select("account_type").eq("id", user.id).maybeSingle(),
  ]);
  if (linksErr || profErr || (links ?? []).length > 0 || prof?.account_type !== "owner") return null;

  const metaName = (user.user_metadata?.["business_name"] as string | undefined) || "Minha Empresa";
  const metaPhone = (user.user_metadata?.["phone"] as string | undefined) || "";
  const metaCategory = (user.user_metadata?.["category"] as string | undefined) || "";
  const { data: codeData } = await supabase.rpc("generate_business_code");
  const accessCode =
    typeof codeData === "string" ? codeData : `AGD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

  const { data: created, error } = await supabase
    .from("businesses")
    .insert({
      user_id: user.id,
      name: metaName,
      phone: metaPhone,
      category: metaCategory,
      slug: slugifyBusinessName(metaName),
      access_code: accessCode,
    })
    .select("*")
    .single();

  if (error || !created) return null;

  await supabase.from("business_members").insert({
    business_id: created.id,
    user_id: user.id,
    member_role: "owner",
    email: user.email ?? "",
    full_name: (user.user_metadata?.["full_name"] as string | undefined) || user.email?.split("@")[0] || "Proprietário",
    phone: metaPhone,
    status: "ativo",
  });

  await supabase.from("custom_roles").insert(
    DEFAULT_ROLES.map((r) => ({
      business_id: created.id,
      name: r.name,
      description: r.description,
      permissions: r.permissions,
      is_system: true,
    })),
  );

  return created;
}