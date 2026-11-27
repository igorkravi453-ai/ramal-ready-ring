ALTER TABLE public.operator_presence
  ADD COLUMN IF NOT EXISTS calls_answered INTEGER NOT NULL DEFAULT 0
  CHECK (calls_answered >= 0 AND calls_answered <= 10000);

CREATE OR REPLACE FUNCTION public.list_operator_presence_v2()
RETURNS TABLE (
  ext TEXT,
  operator_name TEXT,
  state TEXT,
  dnd_reason TEXT,
  aa_enabled BOOLEAN,
  active_calls INTEGER,
  calls_answered INTEGER,
  state_since TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  age_ms DOUBLE PRECISION,
  state_age_ms DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT
    p.ext,
    p.operator_name,
    p.state,
    p.dnd_reason,
    p.aa_enabled,
    p.active_calls,
    p.calls_answered,
    p.state_since,
    p.updated_at,
    GREATEST(0, EXTRACT(EPOCH FROM (now() - p.updated_at)) * 1000)::DOUBLE PRECISION AS age_ms,
    GREATEST(0, EXTRACT(EPOCH FROM (now() - p.state_since)) * 1000)::DOUBLE PRECISION AS state_age_ms
  FROM public.operator_presence p
  ORDER BY p.ext;
$$;

GRANT EXECUTE ON FUNCTION public.list_operator_presence_v2() TO anon, authenticated, service_role;

CREATE TABLE public.team_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  operator_messaging_enabled BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.team_settings TO anon, authenticated;
GRANT ALL ON public.team_settings TO service_role;

ALTER TABLE public.team_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Softphones can read team settings"
  ON public.team_settings
  FOR SELECT
  TO anon, authenticated
  USING (id = 1);

CREATE POLICY "Supervisors can insert team settings"
  ON public.team_settings
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (id = 1);

CREATE POLICY "Supervisors can update team settings"
  ON public.team_settings
  FOR UPDATE
  TO anon, authenticated
  USING (id = 1)
  WITH CHECK (id = 1);

CREATE OR REPLACE FUNCTION public.sync_team_settings_timestamp()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_sync_team_settings_timestamp
  BEFORE INSERT OR UPDATE ON public.team_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_team_settings_timestamp();

ALTER PUBLICATION supabase_realtime ADD TABLE public.team_settings;

CREATE TABLE public.team_notices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  condo_id TEXT NOT NULL DEFAULT '' CHECK (char_length(condo_id) <= 16),
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 240),
  author_name TEXT NOT NULL DEFAULT '' CHECK (char_length(author_name) <= 64),
  active BOOLEAN NOT NULL DEFAULT true,
  expires_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_team_notices_active_created
  ON public.team_notices (active, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.team_notices TO anon, authenticated;
GRANT ALL ON public.team_notices TO service_role;

ALTER TABLE public.team_notices ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Softphones can read recent team notices"
  ON public.team_notices
  FOR SELECT
  TO anon, authenticated
  USING (created_at > now() - interval '30 days');

CREATE POLICY "Supervisors can create team notices"
  ON public.team_notices
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    char_length(message) BETWEEN 1 AND 240
    AND char_length(condo_id) <= 16
    AND char_length(author_name) <= 64
  );

CREATE POLICY "Supervisors can update team notices"
  ON public.team_notices
  FOR UPDATE
  TO anon, authenticated
  USING (created_at > now() - interval '30 days')
  WITH CHECK (
    char_length(message) BETWEEN 1 AND 240
    AND char_length(condo_id) <= 16
    AND char_length(author_name) <= 64
  );

ALTER PUBLICATION supabase_realtime ADD TABLE public.team_notices;