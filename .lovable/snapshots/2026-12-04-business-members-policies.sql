-- Snapshot das policies de public.business_members antes da migration de vínculo (04/12/2026)
-- Lido via pg_policies. Todas PERMISSIVE, TO authenticated. Rollback: DROP das novas e recriar estas.
CREATE POLICY "Members can view own membership or business team" ON public.business_members
  FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR is_business_member(auth.uid(), business_id)));
CREATE POLICY "Owners and managers can delete members" ON public.business_members
  FOR DELETE TO authenticated USING (has_business_permission(auth.uid(), business_id, 'manage_staff'::text));
CREATE POLICY "Owners and managers can insert members" ON public.business_members
  FOR INSERT TO authenticated WITH CHECK ((has_business_permission(auth.uid(), business_id, 'manage_staff'::text) OR ((user_id = auth.uid()) AND (member_role = 'staff'::text)) OR ((user_id = auth.uid()) AND (member_role = 'owner'::text) AND is_business_owner(auth.uid(), business_id))));
CREATE POLICY "Owners and managers can update members" ON public.business_members
  FOR UPDATE TO authenticated USING (has_business_permission(auth.uid(), business_id, 'manage_staff'::text)) WITH CHECK (has_business_permission(auth.uid(), business_id, 'manage_staff'::text));
-- Rollback adicional:
-- DROP TRIGGER business_members_guard ON public.business_members;
-- DROP FUNCTION public.guard_business_member_change();
-- DROP FUNCTION public.join_business_with_code(text);
-- DROP INDEX public.business_members_business_user_uniq;
