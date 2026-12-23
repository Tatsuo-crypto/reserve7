-- Optional discount facts belong to the contract period, not a single payment.
-- Existing fees and histories are left untouched; no rate is inferred.
BEGIN;
SET LOCAL search_path = public, extensions;

ALTER TABLE public.membership_history
  ADD COLUMN IF NOT EXISTS base_monthly_fee integer,
  ADD COLUMN IF NOT EXISTS discount_percent numeric;
ALTER TABLE public.membership_history ADD CONSTRAINT membership_discount_valid CHECK (
  (base_monthly_fee IS NULL AND discount_percent IS NULL)
  OR (base_monthly_fee IS NOT NULL AND discount_percent IS NOT NULL
    AND status = 'active' AND base_monthly_fee > 0
    AND discount_percent > 0 AND discount_percent <= 100
    AND discount_percent = round(discount_percent, 2)
    AND monthly_fee IS NOT NULL
    AND monthly_fee = floor(base_monthly_fee::numeric * (100 - discount_percent) / 100))
);
COMMENT ON COLUMN public.membership_history.base_monthly_fee IS 'Explicit monthly fee before discount; NULL for legacy/custom fees without a recorded discount';
COMMENT ON COLUMN public.membership_history.discount_percent IS 'Explicit discount percentage, up to two decimals; final yen amount is rounded down';

-- Replace rather than overload, so nine-argument and named legacy calls keep
-- resolving through the new optional argument. This DDL is atomic.
DROP FUNCTION public.save_member_contract(uuid,date,date,text,text,integer,uuid,text,jsonb);

CREATE OR REPLACE FUNCTION public.save_member_contract(
  p_user_id uuid, p_start_date date, p_end_date date, p_status text, p_plan text,
  p_monthly_fee integer, p_store_id uuid DEFAULT NULL, p_actor text DEFAULT 'admin',
  p_payment jsonb DEFAULT NULL, p_pricing jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  member public.users%ROWTYPE;
  original public.membership_history%ROWTYPE;
  boundary date;
  finish date := p_end_date;
  target_store uuid;
  current_contract public.membership_history%ROWTYPE;
  payment public.sales%ROWTYPE;
  paid_date date;
  target_month date;
  base_fee integer;
  discount_rate numeric;
BEGIN
  SELECT * INTO member FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR member.role = 'ADMIN' THEN RAISE EXCEPTION 'Member not found'; END IF;
  IF p_start_date IS NULL OR p_status IS NULL OR p_status NOT IN ('active', 'suspended', 'withdrawn')
    OR p_monthly_fee IS NULL OR p_monthly_fee < 0
    OR (p_status <> 'active' AND p_monthly_fee <> 0)
    OR (p_status = 'active' AND coalesce(p_plan, '') IN ('休会', '退会'))
    OR (p_end_date IS NOT NULL AND p_end_date < p_start_date)
  THEN RAISE EXCEPTION 'Invalid contract'; END IF;

  PERFORM set_config('app.membership_actor', p_actor, true);
  SELECT * INTO current_contract FROM public.membership_history
  WHERE user_id = p_user_id AND start_date <= p_start_date
  ORDER BY start_date DESC, created_at DESC, id DESC LIMIT 1;
  target_store := coalesce(p_store_id, current_contract.store_id, member.store_id);

  -- Old callers (including store transfers) retain known pricing only for the
  -- same effective contract. An explicit empty object clears the discount.
  IF p_pricing IS NULL THEN
    IF current_contract.start_date <= p_start_date
      AND (current_contract.end_date IS NULL OR current_contract.end_date >= p_start_date)
      AND (p_status, p_plan, p_monthly_fee) IS NOT DISTINCT FROM
          (current_contract.status, current_contract.plan, current_contract.monthly_fee)
    THEN
      base_fee := current_contract.base_monthly_fee;
      discount_rate := current_contract.discount_percent;
    END IF;
  ELSIF p_pricing <> '{}'::jsonb THEN
    IF jsonb_typeof(p_pricing) <> 'object'
      OR jsonb_typeof(p_pricing->'baseMonthlyFee') IS DISTINCT FROM 'number'
      OR jsonb_typeof(p_pricing->'discountPercent') IS DISTINCT FROM 'number'
      OR (p_pricing->>'baseMonthlyFee')::numeric <> trunc((p_pricing->>'baseMonthlyFee')::numeric)
    THEN RAISE EXCEPTION 'Invalid discount pricing'; END IF;
    base_fee := (p_pricing->>'baseMonthlyFee')::integer;
    discount_rate := (p_pricing->>'discountPercent')::numeric;
  END IF;
  IF (base_fee IS NULL) <> (discount_rate IS NULL)
    OR (base_fee IS NOT NULL AND (p_status <> 'active' OR base_fee <= 0
      OR discount_rate <= 0 OR discount_rate > 100 OR discount_rate <> round(discount_rate, 2)
      OR p_monthly_fee <> floor(base_fee::numeric * (100 - discount_rate) / 100)))
  THEN RAISE EXCEPTION 'Invalid discount pricing'; END IF;


  IF finish IS NULL THEN
    -- An existing scheduled change is preserved, including a scheduled return.
    SELECT min(start_date) INTO boundary FROM public.membership_history
    WHERE user_id = p_user_id AND start_date > p_start_date
      AND (status, plan, monthly_fee, store_id, base_monthly_fee, discount_percent) IS DISTINCT FROM
          (current_contract.status, current_contract.plan, current_contract.monthly_fee, current_contract.store_id, current_contract.base_monthly_fee, current_contract.discount_percent);
    IF boundary IS NOT NULL THEN finish := boundary - 1; END IF;
  END IF;

  FOR original IN SELECT * FROM public.membership_history
    WHERE user_id = p_user_id AND (end_date IS NULL OR end_date >= p_start_date)
      AND (finish IS NULL OR start_date <= finish) ORDER BY start_date FOR UPDATE
  LOOP
    DELETE FROM public.membership_history WHERE id = original.id;
    IF original.start_date < p_start_date THEN
      INSERT INTO public.membership_history(user_id, store_id, status, start_date, end_date, plan, monthly_fee, notes, base_monthly_fee, discount_percent)
      VALUES (p_user_id, original.store_id, original.status, original.start_date, p_start_date - 1, original.plan, original.monthly_fee, original.notes, original.base_monthly_fee, original.discount_percent);
    END IF;
    IF finish IS NOT NULL AND (original.end_date IS NULL OR original.end_date > finish) THEN
      INSERT INTO public.membership_history(user_id, store_id, status, start_date, end_date, plan, monthly_fee, notes, base_monthly_fee, discount_percent)
      VALUES (p_user_id, original.store_id, original.status, finish + 1, original.end_date, original.plan, original.monthly_fee, original.notes, original.base_monthly_fee, original.discount_percent);
    END IF;
  END LOOP;
  INSERT INTO public.membership_history(user_id, store_id, status, start_date, end_date, plan, monthly_fee, base_monthly_fee, discount_percent)
  VALUES (p_user_id, target_store, p_status, p_start_date, finish, p_plan, p_monthly_fee, base_fee, discount_rate);

  IF p_payment IS NOT NULL THEN
    target_month := (p_payment->>'target_date')::date;
    paid_date := nullif(p_payment->>'payment_date', '')::date;
    IF target_month IS NULL OR target_month <> date_trunc('month', p_start_date)::date THEN
      RAISE EXCEPTION 'Invalid payment month';
    END IF;
    SELECT * INTO payment FROM public.sales
    WHERE user_id = p_user_id AND target_date = target_month AND type = 'monthly_fee' FOR UPDATE;
    IF FOUND THEN
      -- A plan correction does not rewrite an already received amount.
      UPDATE public.sales SET
        amount = CASE WHEN payment.status = 'paid' AND paid_date IS NOT NULL THEN payment.amount ELSE p_monthly_fee END,
        status = CASE WHEN paid_date IS NULL THEN 'unpaid' ELSE 'paid' END,
        payment_date = paid_date, memo = p_payment->>'memo', updated_at = now()
      WHERE id = payment.id;
    ELSIF paid_date IS NOT NULL OR nullif(p_payment->>'memo', '') IS NOT NULL THEN
      INSERT INTO public.sales(user_id, store_id, type, target_date, amount, status, payment_date, memo)
      VALUES (p_user_id, target_store, 'monthly_fee', target_month, p_monthly_fee,
        CASE WHEN paid_date IS NULL THEN 'unpaid' ELSE 'paid' END, paid_date, p_payment->>'memo');
    END IF;
  END IF;
  PERFORM public.sync_member_contract_snapshot(p_user_id);
  RETURN jsonb_build_object('startDate', p_start_date, 'endDate', finish);
END;
$$;

REVOKE ALL ON FUNCTION public.save_member_contract(uuid,date,date,text,text,integer,uuid,text,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_member_contract(uuid,date,date,text,text,integer,uuid,text,jsonb,jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
