-- Owner request 2026-12-07: a buyer's CRM profile is keyed by the registration number (РД), which never repeats.
-- `customers.registration_number` holds it normalised (upper case, no spaces or dashes — `buyerRegistrationKey`), so a
-- CRM customer and the contracts' `customer_registration` are the same person by equality. One live customer per
-- project and number. It changes no existing row (NULL = not recorded). Additive and idempotent.

ALTER TABLE public.customers
    ADD COLUMN IF NOT EXISTS registration_number text;

COMMENT ON COLUMN public.customers.registration_number IS
    'Registration number (РД), normalised: upper case, no spaces/dashes. Links the customer to contracts with the same customer_registration.';

CREATE UNIQUE INDEX IF NOT EXISTS customers_shop_registration_number_unique
    ON public.customers (shop_id, registration_number)
    WHERE registration_number IS NOT NULL AND deleted_at IS NULL;

-- VERIFY
SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'registration_number'
) AND EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'customers_shop_registration_number_unique'
) AS ok;
