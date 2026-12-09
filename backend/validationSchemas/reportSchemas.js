// backend/validationSchemas/reportSchemas.js
const { z } = require('zod');

const optionalYearField = z.preprocess(
  (val) => (val === '' || val === null || val === undefined ? undefined : val),
  z.coerce
    .number({ message: 'Years must be valid numeric integers' })
    .int('Years must be valid numeric integers')
    .min(1990, 'Year must be 1990 or later')
    .max(2100, 'Year must be 2100 or earlier')
    .optional()
);

const comprehensiveReportQuerySchema = z
  .object({
    startYear: optionalYearField,
    endYear: optionalYearField,
  })
  .superRefine((data, ctx) => {
    if (data.startYear !== undefined && data.endYear !== undefined && data.startYear > data.endYear) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['startYear'],
        message: 'startYear cannot be greater than endYear',
      });
    }
  });

const taxSummaryQuerySchema = z.object({
  year: optionalYearField,
});

module.exports = {
  comprehensiveReportQuerySchema,
  taxSummaryQuerySchema,
};
