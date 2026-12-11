DROP POLICY IF EXISTS "Softphones can read operator presence" ON public.operator_presence;
DROP POLICY IF EXISTS "Softphones can update operator presence" ON public.operator_presence;
CREATE POLICY "Softphones can read operator presence" ON public.operator_presence
  FOR SELECT TO anon, authenticated
  USING (char_length(ext) BETWEEN 1 AND 32);
CREATE POLICY "Softphones can update operator presence" ON public.operator_presence
  FOR UPDATE TO anon, authenticated
  USING (char_length(ext) BETWEEN 1 AND 32 AND updated_at > now() - interval '30 days')
  WITH CHECK (char_length(ext) BETWEEN 1 AND 32 AND char_length(operator_name) <= 64 AND char_length(dnd_reason) <= 40 AND active_calls BETWEEN 0 AND 10 AND calls_answered BETWEEN 0 AND 10000 AND state = ANY (ARRAY['online','busy','dnd','offline','ringing','away']));