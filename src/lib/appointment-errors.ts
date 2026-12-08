/** Translate database errors from the appointments guard trigger into user messages. */
export function appointmentErrorMessage(err: unknown): string {
  const msg =
    err && typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string"
      ? (err as { message: string }).message
      : "";
  if (msg.includes("appointment_conflict")) return "Este profissional já tem um agendamento nesse horário. Escolha outro horário.";
  if (msg.includes("appointment_business_mismatch")) return "Cliente, serviço e profissional precisam ser da mesma empresa.";
  if (msg.includes("appointment_invalid_time")) return "O horário final deve ser maior que o inicial.";
  return msg && err instanceof Error ? msg : "Erro ao salvar agendamento.";
}
