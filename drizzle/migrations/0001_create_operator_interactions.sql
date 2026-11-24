CREATE TABLE public.operator_interactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_ext TEXT NOT NULL CHECK (char_length(target_ext) BETWEEN 1 AND 32),
  sender_ext TEXT NOT NULL DEFAULT '' CHECK (char_length(sender_ext) <= 32),
  sender_name TEXT NOT NULL DEFAULT '' CHECK (char_length(sender_name) <= 64),
  kind TEXT NOT NULL CHECK (kind IN ('nudge', 'message', 'reaction', 'clear_dnd')),
  payload TEXT NOT NULL DEFAULT '' CHECK (char_length(payload) <= 160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  acknowledged_at TIMESTAMPTZ
);

CREATE INDEX idx_operator_interactions_target_created
  ON public.operator_interactions (target_ext, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.operator_interactions TO anon, authenticated;
GRANT ALL ON public.operator_interactions TO service_role;

ALTER TABLE public.operator_interactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Softphones can read recent interactions"
  ON public.operator_interactions
  FOR SELECT
  TO anon, authenticated
  USING (created_at > now() - interval '12 hours');

CREATE POLICY "Supervisors can create interactions"
  ON public.operator_interactions
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    char_length(target_ext) BETWEEN 1 AND 32
    AND kind IN ('nudge', 'message', 'reaction', 'clear_dnd')
    AND char_length(payload) <= 160
  );

CREATE POLICY "Operators can acknowledge interactions"
  ON public.operator_interactions
  FOR UPDATE
  TO anon, authenticated
  USING (acknowledged_at IS NULL AND created_at > now() - interval '12 hours')
  WITH CHECK (acknowledged_at IS NOT NULL);

CREATE OR REPLACE FUNCTION public.lock_operator_interaction_ack()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.target_ext := OLD.target_ext;
  NEW.sender_ext := OLD.sender_ext;
  NEW.sender_name := OLD.sender_name;
  NEW.kind := OLD.kind;
  NEW.payload := OLD.payload;
  NEW.created_at := OLD.created_at;
  NEW.acknowledged_at := COALESCE(OLD.acknowledged_at, now());
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_lock_operator_interaction_ack
  BEFORE UPDATE ON public.operator_interactions
  FOR EACH ROW
  EXECUTE FUNCTION public.lock_operator_interaction_ack();

ALTER PUBLICATION supabase_realtime ADD TABLE public.operator_interactions;