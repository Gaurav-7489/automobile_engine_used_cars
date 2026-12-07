BEGIN;

-- Additive. Vehicle-linked investments (PRD 14.2, 14.3): each investor row keeps the investments it made in specific vehicles,
-- with the profit-sharing terms the dealership agreed with that investor and, once the vehicle is sold, the settlement that
-- was calculated from those terms and paid. Row-level security and grants on intelligence_investors already cover the column.
-- Each element: {id, vehicleId, amount, on, arrangement, sharePercent, fixedReturn, bearsLoss, allocationPercent, note,
--                status, createdBy, createdAt, settlement?}

ALTER TABLE intelligence_investors ADD COLUMN IF NOT EXISTS investments jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE intelligence_investors ADD CONSTRAINT intelligence_investors_investments_array CHECK (jsonb_typeof(investments) = 'array');

COMMIT;
