CREATE TABLE public.shift_recovery (token uuid PRIMARY KEY, ext text NOT NULL CHECK(length(ext) BETWEEN 1 AND 32), operator_name text NOT NULL CHECK(length(operator_name) BETWEEN 1 AND 64), calls_answered integer NOT NULL CHECK(calls_answered BETWEEN 0 AND 10000), saved_at timestamptz NOT NULL DEFAULT now(), ended boolean NOT NULL DEFAULT false);
GRANT ALL ON public.shift_recovery TO service_role;
ALTER TABLE public.shift_recovery ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.save_shift_recovery(p_token uuid, p_ext text, p_name text, p_count integer, p_end boolean DEFAULT false) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
IF length(trim(p_ext)) NOT BETWEEN 1 AND 32 OR length(trim(p_name)) NOT BETWEEN 1 AND 64 OR p_count NOT BETWEEN 0 AND 10000 OR p_end IS NULL THEN RETURN false; END IF;
INSERT INTO public.shift_recovery(token,ext,operator_name,calls_answered,ended) VALUES(p_token,trim(p_ext),trim(p_name),p_count,p_end)
ON CONFLICT(token) DO UPDATE SET calls_answered=greatest(shift_recovery.calls_answered,EXCLUDED.calls_answered), saved_at=now(), ended=EXCLUDED.ended
WHERE shift_recovery.ended=false AND shift_recovery.ext=EXCLUDED.ext AND lower(shift_recovery.operator_name)=lower(EXCLUDED.operator_name);
RETURN FOUND;
END $$;
CREATE FUNCTION public.recover_shift_count(p_token uuid, p_ext text, p_name text) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT calls_answered FROM public.shift_recovery WHERE token=p_token AND ext=trim(p_ext) AND lower(operator_name)=lower(trim(p_name)) AND ended=false AND saved_at >= now()-interval '1 hour' $$;
REVOKE ALL ON FUNCTION public.save_shift_recovery(uuid,text,text,integer,boolean),public.recover_shift_count(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_shift_recovery(uuid,text,text,integer,boolean),public.recover_shift_count(uuid,text,text) TO anon,authenticated;