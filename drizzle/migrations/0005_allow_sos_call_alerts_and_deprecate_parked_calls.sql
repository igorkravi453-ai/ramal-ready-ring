ALTER TABLE public.supervisor_alerts
  DROP CONSTRAINT IF EXISTS supervisor_alerts_kind_check;

ALTER TABLE public.supervisor_alerts
  ADD CONSTRAINT supervisor_alerts_kind_check
  CHECK (kind IN ('aa_disabled', 'sos_call'));

DROP POLICY IF EXISTS "Softphones can report supervisor alerts" ON public.supervisor_alerts;

CREATE POLICY "Softphones can report supervisor alerts"
  ON public.supervisor_alerts
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    char_length(ext) >= 1
    AND char_length(ext) <= 32
    AND kind IN ('aa_disabled', 'sos_call')
    AND char_length(details) <= 160
  );

COMMENT ON TABLE public.parked_calls IS 'DEPRECATED: call parking removed from softphone UI';