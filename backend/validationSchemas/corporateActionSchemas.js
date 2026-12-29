// backend/validationSchemas/corporateActionSchemas.js
const { z } = require('zod');
const { paramsIdSchema, paginationQuerySchema, dateStringSchema, sanitizeQueryParam } = require('./commonSchemas');

const ALLOWED_TYPES = ['split', 'bonus', 'rights_issue'];

const createCorporateActionSchema = z.object({
  stockCode: z
    .string({ message: 'Stock code must be a string' })
    .trim()
    .min(1, 'Stock code cannot be empty')
    .toUpperCase(),
  broker: z
    .string({ message: 'Broker must be a string' })
    .trim()
    .min(1, 'Broker cannot be empty')
    .max(50, 'Broker cannot exceed 50 characters'),
  type: z.enum(ALLOWED_TYPES, {
    message: `Type must be one of: ${ALLOWED_TYPES.join(', ')}`,
  }),
  ratio: z.coerce.number({ message: 'Ratio must be a valid number' }).positive('Ratio must be greater than 0'),
  effectiveDate: dateStringSchema,
  notes: z.preprocess(
    (val) => (val === '' || val === null || val === undefined ? undefined : val),
    z.string().trim().max(500, 'Notes cannot exceed 500 characters').optional()
  ),
  logTrade: z.preprocess(
    (val) => (val === undefined || val === null ? true : val === true || val === 'true'),
    z.boolean().optional().default(true)
  ),
}).strict();

const wizardCorporateActionSchema = createCorporateActionSchema;

const queryCorporateActionSchema = paginationQuerySchema.extend({
  broker: sanitizeQueryParam(z.string().trim().optional()),
  stockCode: sanitizeQueryParam(z.string().trim().toUpperCase().optional()),
  type: sanitizeQueryParam(z.enum(ALLOWED_TYPES).optional()),
});

const optionalNotes = z.preprocess(
  (val) => (val === '' || val === null || val === undefined ? undefined : val),
  z.string().trim().max(500, 'Notes cannot exceed 500 characters').optional()
);

const brokerField = z
  .string({ message: 'Broker must be a string' })
  .trim()
  .min(1, 'Broker cannot be empty')
  .max(50, 'Broker cannot exceed 50 characters');

const tickerField = (label) =>
  z
    .string({ message: `${label} must be a string` })
    .trim()
    .min(1, `${label} cannot be empty`)
    .max(20, `${label} cannot exceed 20 characters`)
    .toUpperCase();

const rightsGrantSchema = z
  .object({
    date: dateStringSchema,
    broker: brokerField,
    underlyingStockCode: tickerField('Underlying stock code'),
    rightsTicker: tickerField('Rights ticker'),
    rightsUnits: z.coerce.number().positive('Rights units must be greater than 0'),
    ratio: z.coerce.number().positive('Ratio must be greater than 0').optional().default(1),
    subscriptionPrice: z.coerce.number().min(0, 'Subscription price cannot be negative').optional().default(0),
    subscriptionFees: z.coerce.number().min(0, 'Subscription fees cannot be negative').optional().default(0),
    expiryDate: z.preprocess(
      (val) => (val === '' || val === null || val === undefined ? undefined : val),
      dateStringSchema.optional()
    ),
    notes: optionalNotes,
  })
  .strict();

const rightsBuySchema = z
  .object({
    date: dateStringSchema,
    broker: brokerField,
    underlyingStockCode: tickerField('Underlying stock code'),
    rightsTicker: tickerField('Rights ticker'),
    rightsUnits: z.coerce.number().positive('Rights units must be greater than 0'),
    price: z.coerce.number().positive('Price per right must be greater than 0'),
    fees: z.coerce.number().min(0, 'Fees cannot be negative').optional().default(0),
    notes: optionalNotes,
  })
  .strict();

const rightsSellSchema = z
  .object({
    date: dateStringSchema,
    broker: brokerField,
    underlyingStockCode: tickerField('Underlying stock code'),
    rightsTicker: tickerField('Rights ticker'),
    rightsUnits: z.coerce.number().positive('Rights units must be greater than 0'),
    price: z.coerce.number().positive('Sale price per right must be greater than 0'),
    fees: z.coerce.number().min(0, 'Fees cannot be negative').optional().default(0),
    rightsSource: z.enum(['granted', 'purchased']).optional(),
    notes: optionalNotes,
  })
  .strict();

const rightsExerciseSchema = z
  .object({
    date: dateStringSchema,
    broker: brokerField,
    underlyingStockCode: tickerField('Underlying stock code'),
    rightsTicker: tickerField('Rights ticker'),
    rightsUnits: z.coerce.number().positive('Rights units must be greater than 0'),
    newShares: z.coerce.number().positive('New shares must be greater than 0').optional(),
    subscriptionPrice: z.coerce.number().min(0, 'Subscription price cannot be negative'),
    fees: z.coerce.number().min(0, 'Fees cannot be negative').optional().default(0),
    notes: optionalNotes,
  })
  .strict();

const rightsExpireSchema = z
  .object({
    date: dateStringSchema,
    broker: brokerField,
    underlyingStockCode: tickerField('Underlying stock code'),
    rightsTicker: tickerField('Rights ticker'),
    rightsUnits: z.coerce.number().positive('Rights units must be greater than 0'),
    notes: optionalNotes,
  })
  .strict();

const rightsPositionsQuerySchema = z
  .object({
    broker: sanitizeQueryParam(z.string().trim().optional()),
    underlyingStockCode: sanitizeQueryParam(z.string().trim().toUpperCase().optional()),
  })
  .strict();

module.exports = {
  createCorporateActionSchema,
  wizardCorporateActionSchema,
  queryCorporateActionSchema,
  rightsGrantSchema,
  rightsBuySchema,
  rightsSellSchema,
  rightsExerciseSchema,
  rightsExpireSchema,
  rightsPositionsQuerySchema,
  paramsSchema: paramsIdSchema,
};
