CREATE TABLE public.operator_presence (
  ext TEXT PRIMARY KEY CHECK (char_length(ext) BETWEEN 1 AND 32),
  operator_name TEXT NOT NULL DEFAULT '' CHECK (char_length(operator_name) <= 64),
  state TEXT NOT NULL DEFAULT 'offline' CHECK (state IN ('unknown', 'offline', 'idle', 'ringing', 'busy', 'dnd')),
  dnd_reason TEXT NOT NULL DEFAULT '' CHECK (char_length(dnd_reason) <= 40),
  aa_enabled BOOLEAN NOT NULL DEFAULT true,
  active_calls INTEGER NOT NULL DEFAULT 0 CHECK (active_calls >= 0 AND active_calls <= 10),
  state_since TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.operator_presence TO anon, authenticated;
GRANT ALL ON public.operator_presence TO service_role;

ALTER TABLE public.operator_presence ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Softphones can read operator presence"
  ON public.operator_presence
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "Softphones can insert operator presence"
  ON public.operator_presence
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (char_length(ext) BETWEEN 1 AND 32);

CREATE POLICY "Softphones can update operator presence"
  ON public.operator_presence
  FOR UPDATE
  TO anon, authenticated
  USING (true)
  WITH CHECK (char_length(ext) BETWEEN 1 AND 32);

CREATE OR REPLACE FUNCTION public.sync_operator_presence_timestamps()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.state <> 'dnd' THEN
    NEW.dnd_reason := '';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.state_since := now();
  ELSIF NEW.state IS DISTINCT FROM OLD.state
     OR NEW.dnd_reason IS DISTINCT FROM OLD.dnd_reason
     OR OLD.updated_at < now() - interval '2 minutes' THEN
    NEW.state_since := now();
  ELSE
    NEW.state_since := OLD.state_since;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_sync_operator_presence_timestamps
  BEFORE INSERT OR UPDATE ON public.operator_presence
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_operator_presence_timestamps();

CREATE OR REPLACE FUNCTION public.list_operator_presence()
RETURNS TABLE (
  ext TEXT,
  operator_name TEXT,
  state TEXT,
  dnd_reason TEXT,
  aa_enabled BOOLEAN,
  active_calls INTEGER,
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
    p.state_since,
    p.updated_at,
    GREATEST(0, EXTRACT(EPOCH FROM (now() - p.updated_at)) * 1000)::DOUBLE PRECISION AS age_ms,
    GREATEST(0, EXTRACT(EPOCH FROM (now() - p.state_since)) * 1000)::DOUBLE PRECISION AS state_age_ms
  FROM public.operator_presence p
  ORDER BY p.ext;
$$;

GRANT EXECUTE ON FUNCTION public.list_operator_presence() TO anon, authenticated, service_role;

ALTER PUBLICATION supabase_realtime ADD TABLE public.operator_presence;