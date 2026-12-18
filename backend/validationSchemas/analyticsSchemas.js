// backend/validationSchemas/analyticsSchemas.js
const { z } = require('zod');

const rangeQuerySchema = z
  .object({
    range: z.enum(['30d', '90d', '1y', 'all']).optional(),
  })
  .strict();

const comparisonsQuerySchema = z
  .object({
    period: z.enum(['mom', 'yoy']).optional(),
  })
  .strict();

const monthsQuerySchema = z
  .object({
    months: z.coerce.number().int().min(1).max(36).optional(),
  })
  .strict();

const fireSimulateBodySchema = z
  .object({
    investableNetAssets: z.number().min(0).optional(),
    annualLivingSpending: z.number().min(0).optional(),
    projectedNetRentalIncome: z.number().min(0).optional(),
    monthlySavings: z.number().optional(),
    nominalReturnPct: z.number().min(-20).max(100).optional(),
    inflationPct: z.number().min(0).max(100).optional(),
    swrPct: z.number().min(0.5).max(20).optional(),
    liquidityHaircutPct: z.number().min(0).max(50).optional(),
    primaryResidenceMortgageEgp: z.number().min(0).optional(),
    horizonYears: z.number().int().min(1).max(50).optional(),
  })
  .strict();

module.exports = {
  rangeQuerySchema,
  comparisonsQuerySchema,
  monthsQuerySchema,
  fireSimulateBodySchema,
};
