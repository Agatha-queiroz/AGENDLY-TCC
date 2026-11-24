export const APPOINTMENT_STATUSES = [
  { value: "agendado", label: "Agendado", badgeClass: "bg-lavender/50 text-lavender-foreground border-lavender" },
  { value: "confirmado", label: "Confirmado", badgeClass: "bg-plum/10 text-plum border-plum/25" },
  { value: "em_andamento", label: "Em andamento", badgeClass: "bg-saffron/25 text-saffron-foreground border-saffron/50" },
  { value: "concluido", label: "Concluído", badgeClass: "bg-emerald-500/15 text-emerald-900 border-emerald-500/30" },
  { value: "cancelado", label: "Cancelado", badgeClass: "bg-destructive/12 text-destructive border-destructive/30" },
  { value: "nao_compareceu", label: "Não compareceu", badgeClass: "bg-muted text-muted-foreground border-border" },
] as const;

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number]["value"];

export function getStatusMeta(status: string) {
  return (
    APPOINTMENT_STATUSES.find((s) => s.value === status) ?? {
      value: status,
      label: status,
      badgeClass: "bg-muted text-muted-foreground border-border",
    }
  );
}

export const TASK_STATUSES = [
  { value: "pendente", label: "Pendente", badgeClass: "bg-lavender/50 text-lavender-foreground border-lavender" },
  { value: "em_andamento", label: "Em andamento", badgeClass: "bg-saffron/25 text-saffron-foreground border-saffron/50" },
  { value: "concluida", label: "Concluída", badgeClass: "bg-emerald-500/15 text-emerald-900 border-emerald-500/30" },
] as const;

export const TASK_PRIORITIES = [
  { value: "baixa", label: "Baixa" },
  { value: "media", label: "Média" },
  { value: "alta", label: "Alta" },
] as const;

export function formatBRL(value: number | string) {
  const num = typeof value === "string" ? Number(value) : value;
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(Number.isFinite(num) ? num : 0);
}

export function formatDateBR(isoDate: string) {
  if (!isoDate) return "—";
  const [year, month, day] = isoDate.split("-");
  if (!year || !month || !day) return isoDate;
  return `${day}/${month}/${year}`;
}

export function formatTimeShort(time: string | null | undefined) {
  if (!time) return "";
  return time.slice(0, 5);
}

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}