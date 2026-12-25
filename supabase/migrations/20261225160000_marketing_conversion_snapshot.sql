CREATE TABLE IF NOT EXISTS public.marketing_conversion_snapshots (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  data jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.marketing_conversion_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketing_conversion_snapshots FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.marketing_conversion_snapshots TO service_role;

CREATE OR REPLACE FUNCTION public.publish_marketing_email_conversion(p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE previous jsonb; r jsonb;
BEGIN
  IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR
    NOT(p_data ?& ARRAY['schemaVersion','policy','checkedAt','from','through','enrollmentThrough','rows']) OR
    EXISTS(SELECT 1 FROM jsonb_each(p_data) e WHERE e.value='null'::jsonb) OR
    p_data->>'policy'<>'email-application-started-plan-v1' OR p_data->>'schemaVersion'<>'1' OR
    jsonb_typeof(p_data->'rows')<>'array' OR jsonb_array_length(p_data->'rows')=0 OR
    EXISTS(SELECT 1 FROM jsonb_object_keys(p_data) k WHERE k NOT IN ('schemaVersion','policy','checkedAt','from','through','enrollmentThrough','rows')) OR
    (p_data->>'from')::date>(p_data->>'through')::date OR (p_data->>'through')::date>(now() AT TIME ZONE 'Asia/Tokyo')::date OR
    (p_data->>'enrollmentThrough')::date>(now() AT TIME ZONE 'Asia/Tokyo')::date OR
    (p_data->>'checkedAt')::timestamptz>now()+interval '5 minutes' THEN RAISE EXCEPTION 'Invalid anonymous conversion snapshot'; END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(p_data->'rows') LOOP
    IF jsonb_typeof(r) IS DISTINCT FROM 'object' OR
      NOT(r ?& ARRAY['date','store','source','status','count']) OR
      EXISTS(SELECT 1 FROM jsonb_each(r) e WHERE e.value='null'::jsonb) OR
      EXISTS(SELECT 1 FROM jsonb_object_keys(r) k WHERE k NOT IN ('date','store','source','status','count')) OR
      r->>'store' NOT IN ('sekimae','musashisakai','unknown') OR
      r->>'source' NOT IN ('ads','maps','search','googleOrganic','direct','referral','other','unknown') OR
      r->>'status' NOT IN ('enrolled','scheduled','not_found') OR jsonb_typeof(r->'count')<>'number' OR
      (r->>'count')::integer<1 OR (r->>'date')::date>(p_data->>'through')::date OR (r->>'date')::date<(p_data->>'from')::date THEN
      RAISE EXCEPTION 'Only anonymous count rows are accepted'; END IF;
  END LOOP;
  PERFORM pg_advisory_xact_lock(hashtext('marketing_conversion_snapshot'));
  SELECT data INTO previous FROM public.marketing_conversion_snapshots WHERE singleton FOR UPDATE;
  IF previous IS NOT NULL AND ((previous->>'checkedAt')::timestamptz>(p_data->>'checkedAt')::timestamptz OR previous->>'through'>p_data->>'through') THEN
    RAISE EXCEPTION 'Stale conversion snapshot';
  END IF;
  INSERT INTO public.marketing_conversion_snapshots(singleton,data) VALUES(true,p_data)
    ON CONFLICT(singleton) DO UPDATE SET data=excluded.data,published_at=now();
  RETURN jsonb_build_object('published',true,'applicants',(SELECT sum((value->>'count')::integer) FROM jsonb_array_elements(p_data->'rows')));
END $$;

CREATE OR REPLACE FUNCTION public.marketing_email_conversion()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT data FROM public.marketing_conversion_snapshots WHERE singleton $$;
REVOKE ALL ON FUNCTION public.publish_marketing_email_conversion(jsonb),public.marketing_email_conversion() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.publish_marketing_email_conversion(jsonb),public.marketing_email_conversion() TO service_role;
