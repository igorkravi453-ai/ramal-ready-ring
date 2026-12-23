CREATE TABLE public.shift_transfers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source_token uuid NOT NULL, code text NOT NULL, operator_name text NOT NULL, calls_answered integer NOT NULL CHECK(calls_answered BETWEEN 0 AND 10000), expires_at timestamptz NOT NULL DEFAULT now()+interval '1 hour', claimed_at timestamptz);
GRANT ALL ON public.shift_transfers TO service_role;
ALTER TABLE public.shift_transfers ENABLE ROW LEVEL SECURITY;
CREATE INDEX shift_transfers_code_idx ON public.shift_transfers(code, expires_at);
CREATE INDEX shift_transfers_source_idx ON public.shift_transfers(source_token);
CREATE TABLE public.shift_transfer_attempts (ext text PRIMARY KEY, attempts integer NOT NULL DEFAULT 0, since timestamptz NOT NULL DEFAULT now());
GRANT ALL ON public.shift_transfer_attempts TO service_role;
ALTER TABLE public.shift_transfer_attempts ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.notice_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source_token uuid NOT NULL, operator_ext text NOT NULL, operator_name text NOT NULL, condo_id text NOT NULL DEFAULT '', message text NOT NULL CHECK(length(message) BETWEEN 1 AND 240), status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')), created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz);
GRANT ALL ON public.notice_requests TO service_role;
ALTER TABLE public.notice_requests ENABLE ROW LEVEL SECURITY;
CREATE INDEX notice_requests_status_idx ON public.notice_requests(status, created_at);
CREATE INDEX notice_requests_source_idx ON public.notice_requests(source_token, created_at);
CREATE OR REPLACE FUNCTION public.create_shift_transfer(p_token uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.shift_recovery; c text; attempt integer;
BEGIN
SELECT * INTO s FROM public.shift_recovery WHERE token=p_token AND ended=false AND saved_at>now()-interval '1 hour' FOR UPDATE;
IF NOT FOUND THEN RETURN NULL; END IF;
SELECT code INTO c FROM public.shift_transfers WHERE source_token=p_token AND claimed_at IS NULL AND expires_at>now() LIMIT 1;
IF FOUND THEN RETURN c; END IF;
FOR attempt IN 1..40 LOOP
c:=lpad((floor(random()*9000)+1000)::integer::text,4,'0');
PERFORM pg_advisory_xact_lock(9182);
IF NOT EXISTS(SELECT 1 FROM public.shift_transfers WHERE code=c AND claimed_at IS NULL AND expires_at>now()) THEN
INSERT INTO public.shift_transfers(source_token,code,operator_name,calls_answered) VALUES(p_token,c,s.operator_name,s.calls_answered); RETURN c;
END IF;
END LOOP;
RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION public.claim_shift_transfer(p_code text,p_name text,p_ext text,p_token uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t public.shift_transfers; a public.shift_transfer_attempts;
BEGIN
IF p_code !~ '^[0-9]{4}$' OR length(trim(p_name)) NOT BETWEEN 1 AND 64 OR length(trim(p_ext)) NOT BETWEEN 1 AND 32 OR p_token IS NULL THEN RETURN NULL; END IF;
INSERT INTO public.shift_transfer_attempts(ext,attempts) VALUES(trim(p_ext),1) ON CONFLICT(ext) DO UPDATE SET attempts=CASE WHEN shift_transfer_attempts.since<now()-interval '1 hour' THEN 1 ELSE shift_transfer_attempts.attempts+1 END,since=CASE WHEN shift_transfer_attempts.since<now()-interval '1 hour' THEN now() ELSE shift_transfer_attempts.since END RETURNING * INTO a;
IF a.attempts>5 THEN RETURN NULL; END IF;
SELECT * INTO t FROM public.shift_transfers WHERE code=p_code AND lower(operator_name)=lower(trim(p_name)) AND claimed_at IS NULL AND expires_at>now() FOR UPDATE;
IF NOT FOUND OR EXISTS(SELECT 1 FROM public.shift_recovery WHERE token=p_token) THEN RETURN NULL; END IF;
INSERT INTO public.shift_recovery(token,ext,operator_name,calls_answered,ended) VALUES(p_token,trim(p_ext),trim(p_name),t.calls_answered,false);
UPDATE public.shift_transfers SET claimed_at=now() WHERE id=t.id;
UPDATE public.shift_recovery SET ended=true WHERE token=t.source_token;
UPDATE public.shift_transfer_attempts SET attempts=0 WHERE ext=trim(p_ext);
RETURN t.calls_answered;
END $$;
CREATE OR REPLACE FUNCTION public.submit_notice_request(p_token uuid,p_condo text,p_message text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.shift_recovery;
BEGIN
SELECT * INTO s FROM public.shift_recovery WHERE token=p_token AND ended=false AND saved_at>now()-interval '1 hour';
IF NOT FOUND OR length(trim(p_message)) NOT BETWEEN 1 AND 240 OR length(p_condo)>16 OR p_condo !~ '^[0-9]*$' THEN RETURN false; END IF;
IF (SELECT count(*) FROM public.notice_requests WHERE source_token=p_token AND created_at>now()-interval '1 hour')>=10 THEN RETURN false; END IF;
INSERT INTO public.notice_requests(source_token,operator_ext,operator_name,condo_id,message) VALUES(p_token,s.ext,s.operator_name,p_condo,trim(p_message)); RETURN true;
END $$;
CREATE OR REPLACE FUNCTION public.list_notice_requests(p_pin text DEFAULT '',p_token uuid DEFAULT NULL) RETURNS TABLE(id uuid,operator_ext text,operator_name text,condo_id text,message text,status text,created_at timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT r.id,r.operator_ext,r.operator_name,r.condo_id,r.message,r.status,r.created_at FROM public.notice_requests r WHERE r.created_at>now()-interval '7 days' AND (public.verify_team_pin(p_pin) OR r.source_token=p_token) ORDER BY r.created_at DESC LIMIT 50 $$;
CREATE OR REPLACE FUNCTION public.review_notice_request(p_id uuid,p_pin text,p_approve boolean,p_hours integer DEFAULT 8) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.notice_requests;
BEGIN
IF NOT public.verify_team_pin(p_pin) OR p_hours NOT BETWEEN 1 AND 168 OR p_approve IS NULL THEN RETURN false; END IF;
SELECT * INTO r FROM public.notice_requests WHERE id=p_id AND status='pending' FOR UPDATE;
IF NOT FOUND THEN RETURN false; END IF;
IF p_approve THEN INSERT INTO public.team_notices(condo_id,message,author_name,active,expires_at) VALUES(r.condo_id,r.message,r.operator_name,true,now()+make_interval(hours=>p_hours)); END IF;
UPDATE public.notice_requests SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,reviewed_at=now() WHERE id=p_id;
RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.create_shift_transfer(uuid),public.claim_shift_transfer(text,text,text,uuid),public.submit_notice_request(uuid,text,text),public.list_notice_requests(text,uuid),public.review_notice_request(uuid,text,boolean,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_shift_transfer(uuid),public.claim_shift_transfer(text,text,text,uuid),public.submit_notice_request(uuid,text,text),public.list_notice_requests(text,uuid),public.review_notice_request(uuid,text,boolean,integer) TO anon,authenticated,service_role;