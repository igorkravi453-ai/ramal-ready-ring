CREATE TABLE public.parked_calls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slot TEXT NOT NULL CHECK (char_length(slot) BETWEEN 2 AND 10),
  peer TEXT NOT NULL DEFAULT '' CHECK (char_length(peer) <= 64),
  parked_by_ext TEXT NOT NULL DEFAULT '' CHECK (char_length(parked_by_ext) <= 32),
  parked_by_name TEXT NOT NULL DEFAULT '' CHECK (char_length(parked_by_name) <= 64),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '5 minutes'),
  picked_up_by TEXT NULL CHECK (picked_up_by IS NULL OR char_length(picked_up_by) <= 64),
  picked_up_at TIMESTAMPTZ NULL
);

CREATE INDEX idx_parked_calls_active_created
  ON public.parked_calls (active, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.parked_calls TO anon, authenticated;
GRANT ALL ON public.parked_calls TO service_role;

ALTER TABLE public.parked_calls ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Softphones can read recent parked calls"
  ON public.parked_calls
  FOR SELECT
  TO anon, authenticated
  USING (created_at > now() - interval '1 hour');

CREATE POLICY "Softphones can create parked calls"
  ON public.parked_calls
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    char_length(slot) BETWEEN 2 AND 10
    AND char_length(peer) <= 64
    AND char_length(parked_by_ext) <= 32
    AND char_length(parked_by_name) <= 64
  );

CREATE POLICY "Softphones can update recent parked calls"
  ON public.parked_calls
  FOR UPDATE
  TO anon, authenticated
  USING (created_at > now() - interval '1 hour')
  WITH CHECK (
    char_length(slot) BETWEEN 2 AND 10
    AND char_length(peer) <= 64
    AND char_length(parked_by_ext) <= 32
    AND char_length(parked_by_name) <= 64
  );

ALTER PUBLICATION supabase_realtime ADD TABLE public.parked_calls;