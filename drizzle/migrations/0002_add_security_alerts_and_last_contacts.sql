CREATE TABLE public.team_security (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  pin_hash TEXT NOT NULL CHECK (char_length(pin_hash) = 64),
  pin_version INTEGER NOT NULL DEFAULT 1 CHECK (pin_version >= 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT ALL ON public.team_security TO service_role;

ALTER TABLE public.team_security ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.verify_team_pin(p_pin TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expected TEXT;
  v_actual TEXT;
BEGIN
  IF p_pin IS NULL OR char_length(p_pin) = 0 OR char_length(p_pin) > 16 THEN
    RETURN FALSE;
  END IF;
  SELECT pin_hash INTO v_expected FROM public.team_security WHERE id = 1;
  IF v_expected IS NULL THEN
    v_expected := encode(sha256(convert_to('1234', 'UTF8')), 'hex');
  END IF;
  v_actual := encode(sha256(convert_to(p_pin, 'UTF8')), 'hex');
  RETURN v_actual = v_expected;
END;
$$;

CREATE OR REPLACE FUNCTION public.change_team_pin(p_current_pin TEXT, p_new_pin TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_hash TEXT;
BEGIN
  IF p_new_pin IS NULL OR p_new_pin !~ '^[0-9]{4,8}$' THEN
    RETURN FALSE;
  END IF;
  IF NOT public.verify_team_pin(p_current_pin) THEN
    RETURN FALSE;
  END IF;
  v_new_hash := encode(sha256(convert_to(p_new_pin, 'UTF8')), 'hex');
  INSERT INTO public.team_security (id, pin_hash, pin_version, updated_at)
  VALUES (1, v_new_hash, 2, now())
  ON CONFLICT (id) DO UPDATE
    SET pin_hash = EXCLUDED.pin_hash,
        pin_version = public.team_security.pin_version + 1,
        updated_at = now();
  RETURN TRUE;
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_team_pin(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.change_team_pin(TEXT, TEXT) TO anon, authenticated, service_role;

CREATE TABLE public.supervisor_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ext TEXT NOT NULL CHECK (char_length(ext) BETWEEN 1 AND 32),
  operator_name TEXT NOT NULL DEFAULT '' CHECK (char_length(operator_name) <= 64),
  kind TEXT NOT NULL CHECK (kind IN ('aa_disabled')),
  details TEXT NOT NULL DEFAULT '' CHECK (char_length(details) <= 160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_supervisor_alerts_created
  ON public.supervisor_alerts (created_at DESC);

GRANT SELECT, INSERT ON public.supervisor_alerts TO anon, authenticated;
GRANT ALL ON public.supervisor_alerts TO service_role;

ALTER TABLE public.supervisor_alerts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Supervisors can read recent alerts"
  ON public.supervisor_alerts
  FOR SELECT
  TO anon, authenticated
  USING (created_at > now() - interval '12 hours');

CREATE POLICY "Softphones can report supervisor alerts"
  ON public.supervisor_alerts
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    char_length(ext) BETWEEN 1 AND 32
    AND kind IN ('aa_disabled')
    AND char_length(details) <= 160
  );

ALTER PUBLICATION supabase_realtime ADD TABLE public.supervisor_alerts;

CREATE TABLE public.last_contacts (
  peer TEXT PRIMARY KEY CHECK (char_length(peer) BETWEEN 1 AND 32),
  operator_ext TEXT NOT NULL CHECK (char_length(operator_ext) BETWEEN 1 AND 32),
  operator_name TEXT NOT NULL DEFAULT '' CHECK (char_length(operator_name) <= 64),
  direction TEXT NOT NULL DEFAULT 'outgoing' CHECK (direction IN ('incoming', 'outgoing')),
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0 AND duration_sec <= 86400),
  ended_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.last_contacts TO anon, authenticated;
GRANT ALL ON public.last_contacts TO service_role;

ALTER TABLE public.last_contacts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Softphones can read last contacts"
  ON public.last_contacts
  FOR SELECT
  TO anon, authenticated
  USING (char_length(peer) BETWEEN 1 AND 32);

CREATE POLICY "Softphones can insert last contacts"
  ON public.last_contacts
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    char_length(peer) BETWEEN 1 AND 32
    AND char_length(operator_ext) BETWEEN 1 AND 32
  );

CREATE POLICY "Softphones can update last contacts"
  ON public.last_contacts
  FOR UPDATE
  TO anon, authenticated
  USING (char_length(peer) BETWEEN 1 AND 32)
  WITH CHECK (
    char_length(peer) BETWEEN 1 AND 32
    AND char_length(operator_ext) BETWEEN 1 AND 32
  );

CREATE OR REPLACE FUNCTION public.sync_last_contacts_timestamp()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.ended_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_sync_last_contacts_timestamp
  BEFORE INSERT OR UPDATE ON public.last_contacts
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_last_contacts_timestamp();

CREATE OR REPLACE FUNCTION public.get_last_contact(p_peer TEXT)
RETURNS TABLE (
  peer TEXT,
  operator_ext TEXT,
  operator_name TEXT,
  direction TEXT,
  duration_sec INTEGER,
  ended_at TIMESTAMPTZ,
  age_ms DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT
    c.peer,
    c.operator_ext,
    c.operator_name,
    c.direction,
    c.duration_sec,
    c.ended_at,
    GREATEST(0, EXTRACT(EPOCH FROM (now() - c.ended_at)) * 1000)::DOUBLE PRECISION AS age_ms
  FROM public.last_contacts c
  WHERE c.peer = p_peer
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.get_last_contact(TEXT) TO anon, authenticated, service_role;