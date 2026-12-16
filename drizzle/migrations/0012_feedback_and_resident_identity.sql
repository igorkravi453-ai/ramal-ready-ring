CREATE TABLE public.softphone_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ext TEXT NOT NULL CHECK (char_length(ext) BETWEEN 1 AND 32),
  operator_name TEXT NOT NULL DEFAULT '' CHECK (char_length(operator_name) <= 64),
  kind TEXT NOT NULL CHECK (kind IN ('improvement', 'problem')),
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 1000),
  app_version TEXT NOT NULL DEFAULT '' CHECK (char_length(app_version) <= 32),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at TIMESTAMPTZ NULL
);

CREATE INDEX softphone_feedback_status_created_idx
  ON public.softphone_feedback (status, created_at DESC);

GRANT ALL ON public.softphone_feedback TO service_role;
ALTER TABLE public.softphone_feedback ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.submit_softphone_feedback(
  p_ext TEXT,
  p_operator_name TEXT,
  p_kind TEXT,
  p_message TEXT,
  p_app_version TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  IF p_ext IS NULL OR char_length(trim(p_ext)) NOT BETWEEN 1 AND 32
     OR p_kind NOT IN ('improvement', 'problem')
     OR p_message IS NULL OR char_length(trim(p_message)) NOT BETWEEN 1 AND 1000
     OR char_length(coalesce(p_operator_name, '')) > 64
     OR char_length(coalesce(p_app_version, '')) > 32 THEN
    RAISE EXCEPTION 'Dados inválidos';
  END IF;
  INSERT INTO public.softphone_feedback (ext, operator_name, kind, message, app_version)
  VALUES (trim(p_ext), trim(coalesce(p_operator_name, '')), p_kind, trim(p_message), coalesce(p_app_version, ''))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.unread_softphone_feedback_count()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT count(*)::INTEGER FROM public.softphone_feedback WHERE status = 'new';
$$;

CREATE OR REPLACE FUNCTION public.list_softphone_feedback(p_pin TEXT)
RETURNS TABLE (
  id UUID,
  ext TEXT,
  operator_name TEXT,
  kind TEXT,
  message TEXT,
  app_version TEXT,
  status TEXT,
  created_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.verify_team_pin(p_pin) THEN RAISE EXCEPTION 'PIN inválido'; END IF;
  RETURN QUERY
    SELECT f.id, f.ext, f.operator_name, f.kind, f.message, f.app_version, f.status, f.created_at, f.read_at
    FROM public.softphone_feedback f
    ORDER BY f.created_at DESC
    LIMIT 100;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_softphone_feedback_read(p_pin TEXT, p_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.verify_team_pin(p_pin) THEN RAISE EXCEPTION 'PIN inválido'; END IF;
  UPDATE public.softphone_feedback
  SET status = 'read', read_at = coalesce(read_at, now())
  WHERE id = p_id AND status = 'new';
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.signal_softphone_feedback()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM realtime.send('{}'::jsonb, 'new', 'softphone-feedback', false);
  RETURN NEW;
END;
$$;

CREATE TRIGGER softphone_feedback_signal
  AFTER INSERT ON public.softphone_feedback
  FOR EACH ROW
  EXECUTE FUNCTION public.signal_softphone_feedback();

REVOKE ALL ON FUNCTION public.submit_softphone_feedback(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.unread_softphone_feedback_count() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.list_softphone_feedback(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_softphone_feedback_read(TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_softphone_feedback(TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.unread_softphone_feedback_count() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_softphone_feedback(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_softphone_feedback_read(TEXT, UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.identify_resident_contact(p_peer TEXT)
RETURNS TABLE (
  peer TEXT,
  name TEXT,
  condo TEXT,
  apartment TEXT,
  updated_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT r.peer, r.name, r.condo, r.apartment, r.updated_at
  FROM public.resident_contacts r
  WHERE p_peer ~ '^[0-9]{1,32}$' AND r.peer = p_peer
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.identify_resident_contact(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.identify_resident_contact(TEXT) TO anon, authenticated;

DROP POLICY IF EXISTS "Authenticated stations read resident identity" ON public.resident_contacts;
REVOKE SELECT ON public.resident_contacts FROM authenticated;
