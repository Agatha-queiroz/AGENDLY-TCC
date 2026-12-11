-- Estado registrado antes da correção autorizada em 11/12/2026 (UTC).
-- Todas as funções: owner postgres; STABLE SECURITY DEFINER; search_path=public.
-- ACL exata de cada função:
-- {=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
-- Baseline: 59 linhas públicas, hash 9debe094bbe879423a58f9287f479f34.
-- 25 policies, hash 6d45d258c9524ec4120d195551a4bf46.
-- 20 triggers não internos, hash cb018619239861b40da47417dc83eb8d.
-- enforce_business_context(), hash de3010e7a40d4e35aa05cbfcd195ac50.
-- Rollback separado: restaurar as definições e o GRANT abaixo em uma transação.
-- ATENÇÃO: a reversão reabre a exposição de consultas de terceiros.

CREATE OR REPLACE FUNCTION public.is_business_owner(_user_id uuid, _business_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.businesses
    WHERE id = _business_id AND user_id = _user_id
  )
  OR EXISTS (
    SELECT 1 FROM public.business_members
    WHERE business_id = _business_id
      AND user_id = _user_id
      AND member_role = 'owner'
      AND status = 'ativo'
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_business_member(_user_id uuid, _business_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT public.is_business_owner(_user_id, _business_id)
  OR EXISTS (
    SELECT 1 FROM public.business_members
    WHERE business_id = _business_id
      AND user_id = _user_id
      AND status = 'ativo'
  );
$function$;

CREATE OR REPLACE FUNCTION public.has_business_permission(_user_id uuid, _business_id uuid, _perm text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT public.is_business_owner(_user_id, _business_id)
  OR EXISTS (
    SELECT 1
    FROM public.business_members bm
    JOIN public.custom_roles cr ON cr.id = bm.custom_role_id
    WHERE bm.business_id = _business_id
      AND bm.user_id = _user_id
      AND bm.status = 'ativo'
      AND COALESCE((cr.permissions->>_perm)::boolean, false) = true
  );
$function$;

GRANT EXECUTE ON FUNCTION
  public.is_business_owner(uuid,uuid),
  public.is_business_member(uuid,uuid),
  public.has_business_permission(uuid,uuid,text)
TO PUBLIC, anon, authenticated, service_role, postgres;