-- Snapshot de public.custom_roles antes da migration 0004 (05/12/2026). Nenhum trigger existia.
CREATE POLICY "Business members can view roles" ON public.custom_roles
  FOR SELECT TO authenticated USING (is_business_member(auth.uid(), business_id));
CREATE POLICY "Owners and managers can manage roles" ON public.custom_roles
  FOR ALL TO authenticated USING (has_business_permission(auth.uid(), business_id, 'manage_staff'::text))
  WITH CHECK (has_business_permission(auth.uid(), business_id, 'manage_staff'::text));
-- Rollback da 0004 (policies não foram alteradas):
-- DROP TRIGGER custom_roles_guard ON public.custom_roles;
-- DROP FUNCTION public.guard_custom_role_change();
