REVOKE ALL ON public.resident_contacts FROM anon, authenticated;
GRANT SELECT ON public.resident_contacts TO authenticated;
GRANT ALL ON public.resident_contacts TO service_role;