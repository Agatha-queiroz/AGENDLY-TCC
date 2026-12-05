import { describe, it, expect, vi, beforeEach } from "vitest";

type Res = { data: unknown; error: unknown };
const results: Record<string, Res> = {};
vi.mock("@/integrations/supabase/client", () => {
  const chain = (table: string) => {
    const r = () => results[table] as Res;
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "limit"]) c[m] = () => c;
    c["maybeSingle"] = () => Promise.resolve(r());
    c["then"] = (f: (v: Res) => unknown, g?: (e: unknown) => unknown) => Promise.resolve(r()).then(f, g);
    return c;
  };
  return { supabase: { from: chain } };
});

import { resolveAccess } from "@/lib/access";

function set(owned: unknown[], profile: unknown, members: unknown[], err = false) {
  results["businesses"] = { data: owned, error: err ? { message: "x" } : null };
  results["profiles"] = { data: profile, error: null };
  results["business_members"] = { data: members, error: null };
}

describe("resolveAccess", () => {
  beforeEach(() => set([], null, []));
  it("real owner without profile is owner", async () => {
    set([{ id: "b" }], null, []);
    expect((await resolveAccess("u")).kind).toBe("owner");
  });
  it("pending staff who set account_type=owner stays pending", async () => {
    set([], { account_type: "owner" }, [{ status: "pendente", member_role: "staff" }]);
    expect((await resolveAccess("u")).kind).toBe("staff_pending");
  });
  it("inactive staff who set account_type=owner stays inactive", async () => {
    set([], { account_type: "owner" }, [{ status: "inativo", member_role: "staff" }]);
    expect((await resolveAccess("u")).kind).toBe("staff_inactive");
  });
  it("no profile and no ownership is not owner", async () => {
    expect((await resolveAccess("u")).kind).toBe("no_profile");
  });
  it("query error never falls back to owner", async () => {
    set([{ id: "b" }], { account_type: "owner" }, [], true);
    expect((await resolveAccess("u")).kind).toBe("error");
  });
  it("new owner without business goes to onboarding", async () => {
    set([], { account_type: "owner" }, []);
    expect((await resolveAccess("u")).kind).toBe("owner_onboarding");
  });
});
