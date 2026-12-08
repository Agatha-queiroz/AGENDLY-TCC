import { describe, expect, it } from "vitest";
import { appointmentErrorMessage } from "@/lib/appointment-errors";

describe("appointmentErrorMessage", () => {
  it("conflito", () => expect(appointmentErrorMessage({ message: "appointment_conflict" })).toMatch(/já tem um agendamento/));
  it("empresa divergente", () =>
    expect(appointmentErrorMessage({ message: "appointment_business_mismatch" })).toMatch(/mesma empresa/));
  it("horário inválido", () => expect(appointmentErrorMessage({ message: "appointment_invalid_time" })).toMatch(/maior que o inicial/));
  it("erro de validação local", () => expect(appointmentErrorMessage(new Error("Selecione um cliente."))).toBe("Selecione um cliente."));
  it("erro desconhecido do banco", () => expect(appointmentErrorMessage({ message: "xyz" })).toBe("Erro ao salvar agendamento."));
});
