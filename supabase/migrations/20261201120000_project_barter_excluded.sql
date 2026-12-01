-- Owner decision 2026-12-01 (Elysium only): a contract marked «Бартер» (sales_channel) is not the sales team's sale
-- there, so the Wednesday report and the plan figures leave it out. A per-project switch: other projects (Mandala
-- Garden, Tower) keep counting every live contract (default false). It changes no stored contract.
-- Additive and idempotent.

ALTER TABLE public.projects
    ADD COLUMN IF NOT EXISTS barter_excluded_from_sales boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.projects.barter_excluded_from_sales IS
    'Reports only: contracts whose sales_channel says «Бартер» are left out of the weekly sales report and plan performance.';
