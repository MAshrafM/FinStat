// backend/validationSchemas/exportSchemas.js
const { z } = require('zod');

const ISO_DATE_PREFIX_REGEX = /^\d{4}-\d{2}-\d{2}(?:T.*)?$/;

const isValidIsoDateString = (val) => {
  if (!ISO_DATE_PREFIX_REGEX.test(val)) return false;
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) return false;
  // Reject calendar rollovers on YYYY-MM-DD inputs (e.g. 2025-02-31 -> 2025-03-03)
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    return parsed.toISOString().startsWith(val);
  }
  return true;
};

const isoDateQueryField = z
  .string()
  .trim()
  .refine(isValidIsoDateString, { message: 'Invalid ISO date format' });

const validateDateRange = (data, ctx) => {
  if (data.startDate && data.endDate && Date.parse(data.startDate) > Date.parse(data.endDate)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['startDate'],
      message: 'startDate must be on or before endDate',
    });
  }
};

const exportExpendituresQuerySchema = z
  .object({
    format: z.enum(['json', 'csv']).optional().default('json'),
    startDate: isoDateQueryField.optional(),
    endDate: isoDateQueryField.optional(),
    category: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .superRefine(validateDateRange);

const exportTradesQuerySchema = z
  .object({
    format: z.enum(['json', 'csv']).optional().default('json'),
    startDate: isoDateQueryField.optional(),
    endDate: isoDateQueryField.optional(),
    ticker: z.string().trim().min(1).max(32).optional(),
    stockCode: z.string().trim().min(1).max(32).optional(),
  })
  .strict()
  .superRefine(validateDateRange);

const exportFinancialLedgerQuerySchema = z
  .object({
    format: z.enum(['csv']).optional().default('csv'),
    year: z.coerce.number().int().min(1970).max(2100).optional(),
    startYear: z.coerce.number().int().min(1970).max(2100).optional(),
    endYear: z.coerce.number().int().min(1970).max(2100).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.startYear !== undefined &&
      data.endYear !== undefined &&
      data.startYear > data.endYear
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['startYear'],
        message: 'startYear must be less than or equal to endYear',
      });
    }
  });

module.exports = {
  exportExpendituresQuerySchema,
  exportTradesQuerySchema,
  exportFinancialLedgerQuerySchema,
  isValidIsoDateString,
};
