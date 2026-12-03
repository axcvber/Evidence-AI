-- Usage limits are deploy configuration now (MONTHLY_USAGE_LIMIT_USD and
-- MEMBER_MONTHLY_USAGE_LIMIT_USD), the same for every workspace: no per-workspace value.
ALTER TABLE "tenants" DROP COLUMN "monthly_cost_limit_usd";