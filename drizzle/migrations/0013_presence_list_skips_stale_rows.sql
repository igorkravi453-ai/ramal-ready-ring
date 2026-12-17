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
  WHERE (p.state = 'offline' AND p.updated_at > now() - interval '24 hours')
     OR (p.state <> 'offline' AND p.updated_at > now() - interval '12 hours')
  ORDER BY p.ext;
$$;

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
  WHERE (p.state = 'offline' AND p.updated_at > now() - interval '24 hours')
     OR (p.state <> 'offline' AND p.updated_at > now() - interval '12 hours')
  ORDER BY p.ext;
$$;