CREATE OR REPLACE FUNCTION public.correct_first_monthly_plan_start(
  p_user_id uuid, p_expected_start date, p_target_month date, p_actor text
) RETURNS date
LANGUAGE plpgsql
SET search_path TO public
AS $$
DECLARE
  member public.users%ROWTYPE;
  first_plan public.membership_history%ROWTYPE;
  period public.membership_history%ROWTYPE;
  corrected_start date;
  next_day date;
  affected_month date;
BEGIN
  SELECT * INTO member FROM public.users WHERE id = p_user_id AND role <> 'ADMIN' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = '会員が見つかりません。';
  END IF;

  SELECT * INTO first_plan FROM public.membership_history
  WHERE user_id = p_user_id AND status = 'active'
    AND nullif(plan, '') IS NOT NULL AND plan NOT IN ('未契約', '都度', '体験')
    AND monthly_fee IS NOT NULL
  ORDER BY start_date LIMIT 1 FOR UPDATE;

  IF first_plan.start_date IS DISTINCT FROM p_expected_start OR first_plan.id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = '契約が変更されています。履歴を開き直してください。';
  END IF;
  IF p_target_month IS NULL OR p_target_month <> date_trunc('month', p_target_month)::date
     OR p_target_month < date_trunc('month', member.created_at AT TIME ZONE 'Asia/Tokyo')::date THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = '会員登録月以降を選んでください。';
  END IF;
  IF p_target_month = date_trunc('month', first_plan.start_date)::date THEN
    RETURN first_plan.start_date;
  END IF;

  corrected_start := greatest(p_target_month, (member.created_at AT TIME ZONE 'Asia/Tokyo')::date);
  affected_month := date_trunc('month', least(corrected_start, first_plan.start_date))::date;
  IF EXISTS (
    SELECT 1 FROM public.sales WHERE user_id = p_user_id AND type = 'monthly_fee'
      AND coalesce(target_date, payment_date) >= affected_month
      AND coalesce(target_date, payment_date) < date_trunc('month', greatest(corrected_start, first_plan.start_date))::date
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = '対象月に入金・請求の記録があります。月別履歴を確認してください。';
  END IF;

  PERFORM set_config('app.membership_actor', p_actor, true);
  IF corrected_start < first_plan.start_date THEN
    IF EXISTS (
      SELECT 1 FROM public.membership_history
      WHERE user_id = p_user_id AND start_date < first_plan.start_date
        AND (end_date IS NULL OR end_date >= corrected_start)
        AND (plan IS DISTINCT FROM '未契約' OR status <> 'active')
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = '対象月に別の契約履歴があります。';
    END IF;
    PERFORM public.save_member_contract(
      p_user_id, corrected_start, first_plan.start_date - 1, 'active', first_plan.plan,
      first_plan.monthly_fee, first_plan.store_id, p_actor, NULL,
      CASE WHEN first_plan.base_monthly_fee IS NULL THEN '{}'::jsonb
           ELSE jsonb_build_object('baseMonthlyFee', first_plan.base_monthly_fee, 'discountPercent', first_plan.discount_percent) END
    );
  ELSE
    next_day := first_plan.start_date;
    FOR period IN SELECT * FROM public.membership_history
      WHERE user_id = p_user_id AND start_date >= first_plan.start_date AND start_date <= corrected_start
      ORDER BY start_date FOR UPDATE
    LOOP
      IF period.start_date <> next_day
        OR (period.status, period.plan, period.monthly_fee, period.store_id, period.base_monthly_fee, period.discount_percent)
          IS DISTINCT FROM (first_plan.status, first_plan.plan, first_plan.monthly_fee, first_plan.store_id, first_plan.base_monthly_fee, first_plan.discount_percent)
      THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = '対象月に別の契約履歴があります。';
      END IF;
      IF period.start_date = corrected_start THEN
        next_day := NULL;
        EXIT;
      END IF;

      UPDATE public.membership_history
      SET plan = '未契約', monthly_fee = 0, base_monthly_fee = NULL, discount_percent = NULL,
          end_date = least(period.end_date, corrected_start - 1)
      WHERE id = period.id;

      IF period.end_date IS NULL OR period.end_date >= corrected_start THEN
        INSERT INTO public.membership_history
          (user_id, store_id, status, start_date, end_date, plan, monthly_fee, notes, base_monthly_fee, discount_percent)
        VALUES
          (p_user_id, period.store_id, period.status, corrected_start, period.end_date, period.plan,
           period.monthly_fee, period.notes, period.base_monthly_fee, period.discount_percent);
        next_day := NULL;
        EXIT;
      END IF;
      next_day := period.end_date + 1;
    END LOOP;
    IF next_day IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = '変更先に継続できる契約がありません。';
    END IF;
  END IF;

  UPDATE public.users SET billing_start_month = p_target_month WHERE id = p_user_id;
  PERFORM public.sync_member_contract_snapshot(p_user_id);
  RETURN corrected_start;
END;
$$;

REVOKE ALL ON FUNCTION public.correct_first_monthly_plan_start(uuid,date,date,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_first_monthly_plan_start(uuid,date,date,text) TO service_role;
NOTIFY pgrst, 'reload schema';
