// backend/validationSchemas/dashboardSchemas.js
const { z } = require('zod');

const netWorthHistoryQuerySchema = z
  .object({
    range: z
      .enum(['30d', '90d', '1y', 'all'], {
        message: 'range must be one of: 30d, 90d, 1y, all',
      })
      .default('90d'),
  })
  .strip();

const cashFlowRunwayQuerySchema = z
  .object({
    days: z.coerce
      .number({ message: 'days must be 30 or 90' })
      .int('days must be an integer')
      .refine((v) => v === 30 || v === 90, 'days must be 30 or 90')
      .default(30),
  })
  .strip();

module.exports = {
  netWorthHistoryQuerySchema,
  cashFlowRunwayQuerySchema,
};
