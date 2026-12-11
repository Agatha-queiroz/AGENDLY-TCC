<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project Rules

- **Database `anon` privileges:** Never grant write privileges (`INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `REFERENCES`, `TRIGGER`, `MAINTAIN`) to the `anon` role on new `public` tables without explicit justification and review — `TRUNCATE` bypasses RLS and unauthenticated writes must remain closed by default.
- **Staff membership:** staff join a business only through `public.join_business_with_code` (never a direct INSERT into `business_members`); the RPC reuses a pending invite only when the session's confirmed e-mail matches it (0007); trigger `business_members_guard` keeps `business_id` immutable, allows a `user_id` change only for that self-claim (all other columns unchanged, checked with `IS NOT TRUE`), and reserves owner and privileged roles for the real owner.
- **Panel access:** `_authenticated` resolves access via `src/lib/access.ts`; only real owners and staff with an `ativo` link reach the panel, everyone else lands on `/aguardando` — keeps pending/inactive staff and customers out.
- **Owner recognition:** owner access comes only from `businesses.user_id` or an active `business_members` owner link; `profiles.account_type` never grants it, and lookup errors block access — the profile is user-editable.
- **Privileged roles:** trigger `custom_roles_guard` lets only the real business owner create, change or delete roles carrying `manage_staff`/`manage_settings` — stops managers from escalating via role edits.
- **Appointment integrity:** trigger `appointments_guard` (0005) enforces end>start, same-business client/service/staff, and no overlap per staff/day via advisory lock; only re-checks when time/staff/date change so legacy overlaps survive — DB is the source of truth, UI only maps error codes in `src/lib/appointment-errors.ts`.
- **Client history integrity:** the appointment-to-client foreign key uses ON DELETE RESTRICT; client deletion maps SQLSTATE 23503 to a history-preservation message, so UI actions cannot erase appointment history.
- **Business context on writes:** trigger `enforce_business_context` (0010) on clients/services/tasks/time_blocks fills or validates `business_id` from `auth.uid()` via existing permission helpers, blocks `business_id` changes, and allows session-less writes only for service_role or admin DB sessions — the browser's selected business is never trusted.
- **Authorization helpers:** retain existing signatures and SECURITY DEFINER ownership, but reject absent sessions or a requested user different from auth.uid() before querying; keep EXECUTE for authenticated/postgres/service_role only and an empty search_path — protects third-party membership information without breaking RLS or the business-context trigger.
