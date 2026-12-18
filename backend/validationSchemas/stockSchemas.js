// backend/validationSchemas/stockSchemas.js
const { z } = require('zod');

const tickerParamsSchema = z
  .object({
    ticker: z.string({ message: 'Ticker is required' }).trim().min(1).max(30),
  })
  .strict();

const watchlistAddBodySchema = z
  .object({
    ticker: z.string({ message: 'Ticker is required' }).trim().min(1).max(30),
    notes: z.preprocess(
      (val) => (val === null || val === undefined ? '' : val),
      z.string().trim().max(250, 'Notes cannot exceed 250 characters').optional().default('')
    ),
  })
  .strict();

module.exports = {
  tickerParamsSchema,
  watchlistAddBodySchema,
};
