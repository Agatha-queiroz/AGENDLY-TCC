-- 1. Expand businesses table
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS access_code text,
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS buffer_minutes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cancellation_hours integer NOT NULL DEFAULT 24,
  ADD COLUMN IF NOT EXISTS require_staff_approval boolean NOT NULL DEFAULT false;

-- Helper function to generate unique business access code (e.g. AGD-7K9M2P)
CREATE OR REPLACE FUNCTION public.generate_business_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  code text;
  i integer;
  exists_flag boolean;
BEGIN
  LOOP
    code := 'AGD-';
    FOR i IN 1..6 LOOP
      code := code || substr(chars, floor(random() * length(chars) + 1)::integer, 1);
    END LOOP;
    SELECT EXISTS(SELECT 1 FROM public.businesses WHERE access_code = code) INTO exists_flag;
    EXIT WHEN NOT exists_flag;
  END LOOP;
  RETURN code;
END;
$$;

-- Backfill access_code and slug for existing businesses
UPDATE public.businesses
SET
  access_code = COALESCE(access_code, public.generate_business_code()),
  slug = COALESCE(
    slug,
    lower(regexp_replace(COALESCE(NULLIF(trim(name), ''), 'empresa'), '[^a-zA-Z0-9]+', '-', 'g')) || '-' || substr(id::text, 1, 6)
  )
WHERE access_code IS NULL OR slug IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS businesses_access_code_idx ON public.businesses (access_code);
CREATE UNIQUE INDEX IF NOT EXISTS businesses_slug_idx ON public.businesses (slug);

-- 2. Profiles table
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  avatar_url text NOT NULL DEFAULT '',
  account_type text NOT NULL DEFAULT 'owner',
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

CREATE POLICY "Users can insert own profile"
  ON public.profiles FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = id);

CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- Trigger to auto-create profile on signup
CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email, phone, account_type)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'phone', ''),
    COALESCE(NEW.raw_user_meta_data->>'account_type', 'owner')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_profile ON auth.users;
CREATE TRIGGER on_auth_user_created_profile
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_profile();

-- 3. Custom roles table
CREATE TABLE IF NOT EXISTS public.custom_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.custom_roles TO authenticated;
GRANT ALL ON public.custom_roles TO service_role;

ALTER TABLE public.custom_roles ENABLE ROW LEVEL SECURITY;

-- 4. Business members table
CREATE TABLE IF NOT EXISTS public.business_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  member_role text NOT NULL DEFAULT 'staff',
  custom_role_id uuid REFERENCES public.custom_roles(id) ON DELETE SET NULL,
  email text NOT NULL DEFAULT '',
  full_name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  avatar_url text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'ativo',
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_members TO authenticated;
GRANT ALL ON public.business_members TO service_role;

ALTER TABLE public.business_members ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS business_members_business_idx ON public.business_members (business_id);
CREATE INDEX IF NOT EXISTS business_members_user_idx ON public.business_members (user_id);

-- 5. Security definer helpers (avoid RLS recursion)
CREATE OR REPLACE FUNCTION public.is_business_owner(_user_id uuid, _business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;

CREATE OR REPLACE FUNCTION public.is_business_member(_user_id uuid, _business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_business_owner(_user_id, _business_id)
  OR EXISTS (
    SELECT 1 FROM public.business_members
    WHERE business_id = _business_id
      AND user_id = _user_id
      AND status = 'ativo'
  );
$$;

CREATE OR REPLACE FUNCTION public.has_business_permission(_user_id uuid, _business_id uuid, _perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;

-- Safe public RPC to validate a business access code without exposing other businesses
CREATE OR REPLACE FUNCTION public.validate_business_access_code(_code text)
RETURNS TABLE (business_id uuid, business_name text, require_staff_approval boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT b.id, b.name, b.require_staff_approval
  FROM public.businesses b
  WHERE upper(trim(b.access_code)) = upper(trim(_code))
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.validate_business_access_code(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_business_code() TO authenticated;

-- RLS policies for custom_roles
CREATE POLICY "Business members can view roles"
  ON public.custom_roles FOR SELECT
  TO authenticated
  USING (public.is_business_member(auth.uid(), business_id));

CREATE POLICY "Owners and managers can manage roles"
  ON public.custom_roles FOR ALL
  TO authenticated
  USING (public.has_business_permission(auth.uid(), business_id, 'manage_staff'))
  WITH CHECK (public.has_business_permission(auth.uid(), business_id, 'manage_staff'));

-- RLS policies for business_members
CREATE POLICY "Members can view own membership or business team"
  ON public.business_members FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_business_member(auth.uid(), business_id)
  );

CREATE POLICY "Owners and managers can insert members"
  ON public.business_members FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_business_permission(auth.uid(), business_id, 'manage_staff')
    OR (user_id = auth.uid() AND member_role = 'staff')
    OR (user_id = auth.uid() AND member_role = 'owner' AND public.is_business_owner(auth.uid(), business_id))
  );

CREATE POLICY "Owners and managers can update members"
  ON public.business_members FOR UPDATE
  TO authenticated
  USING (public.has_business_permission(auth.uid(), business_id, 'manage_staff'))
  WITH CHECK (public.has_business_permission(auth.uid(), business_id, 'manage_staff'));

CREATE POLICY "Owners and managers can delete members"
  ON public.business_members FOR DELETE
  TO authenticated
  USING (public.has_business_permission(auth.uid(), business_id, 'manage_staff'));

-- 6. Expand staff_members and appointments
ALTER TABLE public.staff_members
  ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS member_id uuid REFERENCES public.business_members(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS email text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS phone text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS avatar_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ativo';

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.businesses(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS customer_user_id uuid,
  ADD COLUMN IF NOT EXISTS hold_expires_at timestamp with time zone;

-- 7. Staff services (which services a professional can perform)
CREATE TABLE IF NOT EXISTS public.staff_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  staff_id uuid NOT NULL REFERENCES public.staff_members(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  UNIQUE (staff_id, service_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_services TO authenticated;
GRANT ALL ON public.staff_services TO service_role;

ALTER TABLE public.staff_services ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Business members can view staff services"
  ON public.staff_services FOR SELECT
  TO authenticated
  USING (public.is_business_member(auth.uid(), business_id));

CREATE POLICY "Owners and managers can manage staff services"
  ON public.staff_services FOR ALL
  TO authenticated
  USING (public.has_business_permission(auth.uid(), business_id, 'manage_staff'))
  WITH CHECK (public.has_business_permission(auth.uid(), business_id, 'manage_staff'));

-- 8. Staff weekly schedules
CREATE TABLE IF NOT EXISTS public.staff_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  staff_id uuid NOT NULL REFERENCES public.staff_members(id) ON DELETE CASCADE,
  day_of_week smallint NOT NULL,
  is_working boolean NOT NULL DEFAULT true,
  start_time time without time zone NOT NULL DEFAULT '08:00',
  end_time time without time zone NOT NULL DEFAULT '18:00',
  breaks jsonb NOT NULL DEFAULT '[{"start":"12:00","end":"13:00"}]'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  UNIQUE (staff_id, day_of_week)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_schedules TO authenticated;
GRANT ALL ON public.staff_schedules TO service_role;

ALTER TABLE public.staff_schedules ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Business members can view staff schedules"
  ON public.staff_schedules FOR SELECT
  TO authenticated
  USING (public.is_business_member(auth.uid(), business_id));

CREATE POLICY "Owners and managers can manage staff schedules"
  ON public.staff_schedules FOR ALL
  TO authenticated
  USING (public.has_business_permission(auth.uid(), business_id, 'manage_staff'))
  WITH CHECK (public.has_business_permission(auth.uid(), business_id, 'manage_staff'));

-- 9. Business holidays
CREATE TABLE IF NOT EXISTS public.business_holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  title text NOT NULL,
  holiday_date date NOT NULL,
  scope text NOT NULL DEFAULT 'nacional',
  is_open boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_holidays TO authenticated;
GRANT ALL ON public.business_holidays TO service_role;

ALTER TABLE public.business_holidays ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Business members can view holidays"
  ON public.business_holidays FOR SELECT
  TO authenticated
  USING (public.is_business_member(auth.uid(), business_id));

CREATE POLICY "Owners and managers can manage holidays"
  ON public.business_holidays FOR ALL
  TO authenticated
  USING (public.has_business_permission(auth.uid(), business_id, 'manage_settings'))
  WITH CHECK (public.has_business_permission(auth.uid(), business_id, 'manage_settings'));

-- 10. Availability requests (folgas, férias, alterações — 7 days validity)
CREATE TABLE IF NOT EXISTS public.availability_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  staff_id uuid NOT NULL REFERENCES public.staff_members(id) ON DELETE CASCADE,
  requester_user_id uuid NOT NULL,
  request_type text NOT NULL DEFAULT 'folga',
  start_date date NOT NULL,
  end_date date NOT NULL,
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pendente',
  expires_at timestamp with time zone NOT NULL DEFAULT (now() + interval '7 days'),
  reviewed_by uuid,
  reviewed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.availability_requests TO authenticated;
GRANT ALL ON public.availability_requests TO service_role;

ALTER TABLE public.availability_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view own or managed availability requests"
  ON public.availability_requests FOR SELECT
  TO authenticated
  USING (
    requester_user_id = auth.uid()
    OR public.has_business_permission(auth.uid(), business_id, 'manage_staff')
  );

CREATE POLICY "Staff can create own availability requests"
  ON public.availability_requests FOR INSERT
  TO authenticated
  WITH CHECK (
    requester_user_id = auth.uid()
    AND public.is_business_member(auth.uid(), business_id)
  );

CREATE POLICY "Owners and managers can review availability requests"
  ON public.availability_requests FOR UPDATE
  TO authenticated
  USING (public.has_business_permission(auth.uid(), business_id, 'manage_staff'))
  WITH CHECK (public.has_business_permission(auth.uid(), business_id, 'manage_staff'));
