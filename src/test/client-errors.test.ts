import { describe, expect, it } from "vitest";
import { clientDeletionErrorMessage } from "@/lib/client-errors";

describe("client deletion errors", () => {
  it("identifies the history integrity rejection by its database code", () => {
    const message = clientDeletionErrorMessage({ code: "23503", message: "foreign key violation" });
    expect(message).toBe(clientDeletionErrorMessage({ code: "23503", message: "different database locale" }));
    expect(message).not.toBe(clientDeletionErrorMessage({ code: "42501" }));
  });

  it("does not expose unrelated database errors", () => {
    const message = clientDeletionErrorMessage({ code: "42501", message: "private database detail" });
    expect(message).not.toContain("private database detail");
    expect(message).not.toBe(clientDeletionErrorMessage({ code: "23503" }));
  });

  it("handles missing errors safely", () => {
    expect(clientDeletionErrorMessage(null)).toBe(clientDeletionErrorMessage({ code: "42501" }));
  });
});