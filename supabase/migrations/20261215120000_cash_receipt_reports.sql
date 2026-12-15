-- «Касс, харилцахын тайлан» — мөнгөн урсгалын эх (эзэмшигчийн шийдвэр 2026-12-15): ERP-ээс Мягмар бүр гаргадаг кассын
-- орлогын тайлан (Огноо · Харилцагч · Харилцагчийн регистр · Гүйлгээний утга · Төгрөгөөр). Файл бүр нэг хугацааны
-- (period_from–period_to) snapshot: тайлан тухайн өдрийг хамарсан хамгийн сүүлд оруулсан файлын мөрөөр уншина, хоёр
-- файл давхцахад нэмэхгүй. Гэрээний төлсөн дүн, санхүүгийн дэвтэрт юу ч бичихгүй. Мөр бүр хэрэглэгчийн шалгасан
-- гэрээтэй (эсвэл гэрээгүй) хадгалагдана — блок, менежерийг уншихдаа гэрээнээс авна.
-- Additive and idempotent; changes no existing row.

CREATE TABLE IF NOT EXISTS public.cash_receipt_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Оруулсан дараалал: нэг өдрийг хэд хэдэн файл хамарвал хамгийн их нь давамгайлна.
    sequence bigint GENERATED ALWAYS AS IDENTITY,
    shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    period_from date NOT NULL,
    period_to date NOT NULL,
    file_name text CHECK (file_name IS NULL OR char_length(file_name) <= 255),
    content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
    row_count integer NOT NULL CHECK (row_count >= 0),
    total_amount numeric(18, 2) NOT NULL CHECK (total_amount >= 0),
    -- [{row, date, customer, registration, description, amount, contractId, match}] — РД агуулна: зөвхөн service_role.
    rows jsonb NOT NULL CHECK (jsonb_typeof(rows) = 'array'),
    created_by uuid NOT NULL,
    created_by_name text CHECK (created_by_name IS NULL OR char_length(created_by_name) <= 255),
    created_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz,
    deleted_by uuid,
    CONSTRAINT cash_receipt_reports_period CHECK (period_from <= period_to AND period_to - period_from <= 366),
    CONSTRAINT cash_receipt_reports_request_key UNIQUE (shop_id, request_id)
);

CREATE INDEX IF NOT EXISTS idx_cash_receipt_reports_shop_live
    ON public.cash_receipt_reports (shop_id, period_to DESC, sequence DESC) WHERE deleted_at IS NULL;

COMMENT ON TABLE public.cash_receipt_reports IS
    '«Касс, харилцахын тайлан» (ERP) — мөнгөн урсгалын эх: файл бүр period_from–period_to хугацааны орлогын мөрүүд, тулгасан гэрээтэй. Өдөр бүрт хамгийн сүүлд оруулсан файл давамгайлна. Зөвхөн save_cash_receipt_report / delete_cash_receipt_report бичнэ.';

ALTER TABLE public.cash_receipt_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.cash_receipt_reports FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.cash_receipt_reports TO service_role;
GRANT UPDATE (deleted_at, deleted_by) ON TABLE public.cash_receipt_reports TO service_role;

-- p_rows: [{row:int, date:'YYYY-MM-DD', customer, registration, description, amount:number > 0, contractId:uuid|null, match:text|null}]
-- Бүх мөрийн огноо хугацаанд, дүн > 0, нийлбэр = p_total, гэрээ энэ shop-ийнх байх ёстой (эс бөгөөс 22023, юу ч бичихгүй).
-- Ижил request_id-тай давталт хадгалсныг буцаана (replayed).
CREATE OR REPLACE FUNCTION public.save_cash_receipt_report(
    p_shop_id uuid,
    p_request_id uuid,
    p_period_from date,
    p_period_to date,
    p_file_name text,
    p_content_hash text,
    p_rows jsonb,
    p_total numeric,
    p_actor uuid,
    p_actor_name text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    v_today date := (now() AT TIME ZONE 'Asia/Ulaanbaatar')::date;
    v_existing public.cash_receipt_reports%ROWTYPE;
    v_id uuid;
    v_count integer;
    v_total numeric;
BEGIN
    IF p_shop_id IS NULL OR p_request_id IS NULL OR p_actor IS NULL THEN
        RAISE EXCEPTION 'cash report: shop, request and actor are required' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_existing FROM public.cash_receipt_reports WHERE shop_id = p_shop_id AND request_id = p_request_id;
    IF FOUND THEN
        RETURN jsonb_build_object('ok', true, 'replayed', true, 'id', v_existing.id);
    END IF;
    IF p_period_from IS NULL OR p_period_to IS NULL OR p_period_from > p_period_to
        OR p_period_to > v_today OR p_period_to - p_period_from > 366 THEN
        RAISE EXCEPTION 'cash report: invalid period % – %', p_period_from, p_period_to USING ERRCODE = '22023';
    END IF;
    IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 OR jsonb_array_length(p_rows) > 5000 THEN
        RAISE EXCEPTION 'cash report: rows must be a non-empty array' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_rows) AS r
        WHERE jsonb_typeof(r) <> 'object'
           OR coalesce(r->>'date', '') !~ '^\d{4}-\d{2}-\d{2}$'
           OR jsonb_typeof(r->'amount') <> 'number'
           OR (r->>'amount')::numeric <= 0
           OR (r->>'date')::date NOT BETWEEN p_period_from AND p_period_to
    ) THEN
        RAISE EXCEPTION 'cash report: every row needs a date inside the period and a positive amount' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_rows) AS r
        WHERE r ? 'contractId' AND jsonb_typeof(r->'contractId') <> 'null'
          AND NOT EXISTS (
              SELECT 1 FROM public.property_contracts c
              WHERE c.id::text = r->>'contractId' AND c.shop_id = p_shop_id AND c.deleted_at IS NULL)
    ) THEN
        RAISE EXCEPTION 'cash report: a matched contract is not in this project' USING ERRCODE = '22023';
    END IF;
    SELECT count(*), sum((r->>'amount')::numeric) INTO v_count, v_total FROM jsonb_array_elements(p_rows) AS r;
    IF p_total IS NULL OR round(v_total, 2) <> round(p_total, 2) THEN
        RAISE EXCEPTION 'cash report: total % does not equal the rows (%)', p_total, v_total USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.cash_receipt_reports (shop_id, request_id, period_from, period_to, file_name, content_hash,
        row_count, total_amount, rows, created_by, created_by_name)
    VALUES (p_shop_id, p_request_id, p_period_from, p_period_to, nullif(btrim(p_file_name), ''), p_content_hash,
        v_count, round(v_total, 2), p_rows, p_actor, nullif(btrim(p_actor_name), ''))
    RETURNING id INTO v_id;
    -- admin_audit_log-д shop_id багана байхгүй (20260608250000) — meta-д. Мөрийн РД, нэрийг аудитад хуулахгүй.
    INSERT INTO public.admin_audit_log (actor_id, action, target_id, meta)
    VALUES (p_actor, 'finance.cash_report_import', v_id::text, jsonb_build_object(
        'shop_id', p_shop_id, 'period_from', p_period_from, 'period_to', p_period_to, 'file_name', p_file_name,
        'request_id', p_request_id, 'rows', v_count, 'total', round(v_total, 2),
        'matched', (SELECT count(*) FROM jsonb_array_elements(p_rows) AS r WHERE jsonb_typeof(r->'contractId') = 'string')));

    RETURN jsonb_build_object('ok', true, 'replayed', false, 'id', v_id, 'rows', v_count, 'total', round(v_total, 2));
END;
$$;

REVOKE ALL ON FUNCTION public.save_cash_receipt_report(uuid, uuid, date, date, text, text, jsonb, numeric, uuid, text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_cash_receipt_report(uuid, uuid, date, date, text, text, jsonb, numeric, uuid, text)
    TO service_role;
COMMENT ON FUNCTION public.save_cash_receipt_report(uuid, uuid, date, date, text, text, jsonb, numeric, uuid, text)
    IS '«Касс, харилцахын тайлан»-г хадгална (шалгаад, аудиттай нэг гүйлгээнд). Гэрээний төлсөн дүн, дэвтэрт бичихгүй. Зөвхөн service-role API.';

-- Буруу оруулсан файлыг буцаах: устгахгүй, deleted_at — тайлан түүнийг уншихаа больж, өмнөх файл (байвал) дахин давамгайлна.
CREATE OR REPLACE FUNCTION public.delete_cash_receipt_report(p_shop_id uuid, p_id uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    v_row public.cash_receipt_reports%ROWTYPE;
BEGIN
    IF p_actor IS NULL THEN
        RAISE EXCEPTION 'cash report: actor is required' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_row FROM public.cash_receipt_reports WHERE id = p_id AND shop_id = p_shop_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'code', 'not_found');
    END IF;
    IF v_row.deleted_at IS NOT NULL THEN
        RETURN jsonb_build_object('ok', true, 'replayed', true, 'id', v_row.id);
    END IF;
    UPDATE public.cash_receipt_reports SET deleted_at = now(), deleted_by = p_actor WHERE id = v_row.id;
    INSERT INTO public.admin_audit_log (actor_id, action, target_id, meta)
    VALUES (p_actor, 'finance.cash_report_delete', v_row.id::text, jsonb_build_object(
        'shop_id', p_shop_id, 'period_from', v_row.period_from, 'period_to', v_row.period_to,
        'file_name', v_row.file_name, 'rows', v_row.row_count, 'total', v_row.total_amount));
    RETURN jsonb_build_object('ok', true, 'replayed', false, 'id', v_row.id);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_cash_receipt_report(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_cash_receipt_report(uuid, uuid, uuid) TO service_role;
COMMENT ON FUNCTION public.delete_cash_receipt_report(uuid, uuid, uuid)
    IS '«Касс, харилцахын тайлан»-гийн нэг файлыг буцаана (deleted_at, аудит). Зөвхөн service-role API.';
