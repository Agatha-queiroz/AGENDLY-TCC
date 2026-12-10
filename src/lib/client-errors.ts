/** Translate client deletion failures without exposing database internals. */
export function clientDeletionErrorMessage(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && error.code === "23503") {
    return "Este cliente possui agendamentos registrados e não pode ser excluído para preservar o histórico.";
  }
  return "Não foi possível excluir o cliente. Tente novamente.";
}